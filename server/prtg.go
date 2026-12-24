package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// PRTGConn is how to reach the PRTG server. Pin is the SHA-256 of a certificate
// the admin chose to trust, for servers whose certificate Windows doesn't.
type PRTGConn struct {
	Host  string `json:"host"`
	Port  int    `json:"port"`
	HTTPS bool   `json:"https"`
	Pin   string `json:"pin,omitempty"`
}

func (c PRTGConn) base() string {
	s := "http"
	if c.HTTPS {
		s = "https"
	}
	return s + "://" + net.JoinHostPort(c.Host, strconv.Itoa(c.Port))
}

// untrustedCert is returned when PRTG's certificate can't be verified. The key
// has not been sent at that point.
type untrustedCert struct {
	Fingerprint, Subject string
	Expires              time.Time
}

func (e *untrustedCert) Error() string {
	return "This computer doesn’t trust the PRTG server’s certificate (" + e.Subject + ")."
}

type PRTG struct {
	conn    PRTGConn
	key     string
	http    *http.Client
	inQuery atomic.Bool // older PRTG versions take the key only in the address
}

func newPRTG(c PRTGConn, key string) *PRTG {
	t := &http.Transport{
		TLSHandshakeTimeout: 15 * time.Second,
		DialContext:         (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
		MaxIdleConnsPerHost: 2,
		IdleConnTimeout:     90 * time.Second,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
			// Checked in VerifyConnection instead, which allows one pinned certificate.
			InsecureSkipVerify: true,
			VerifyConnection: func(s tls.ConnectionState) error {
				leaf := s.PeerCertificates[0]
				sum := sha256.Sum256(leaf.Raw)
				fp := hex.EncodeToString(sum[:])
				if c.Pin != "" && fp == c.Pin {
					return nil
				}
				mid := x509.NewCertPool()
				for _, x := range s.PeerCertificates[1:] {
					mid.AddCert(x)
				}
				if _, err := leaf.Verify(x509.VerifyOptions{DNSName: c.Host, Intermediates: mid}); err != nil {
					return &untrustedCert{fp, leaf.Subject.String(), leaf.NotAfter}
				}
				return nil
			},
		},
	}
	return &PRTG{conn: c, key: key, http: &http.Client{
		Transport: t, Timeout: 60 * time.Second,
		// Never follow a redirect: it could carry the key to another server.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

const maxReply = 64 << 20

func (p *PRTG) get(ctx context.Context, path string, q url.Values) ([]byte, error) {
	b, code, err := p.try(ctx, path, q, p.inQuery.Load())
	if err == nil && code == http.StatusUnauthorized && !p.inQuery.Load() {
		if b, code, err = p.try(ctx, path, q, true); err == nil && code == http.StatusOK {
			p.inQuery.Store(true)
		}
	}
	if err != nil {
		return nil, err
	}
	switch {
	case code == http.StatusOK:
		return b, nil
	case code == http.StatusUnauthorized || code == http.StatusForbidden:
		return nil, errors.New("PRTG refused the API key.")
	case code >= 300 && code < 400:
		return nil, errors.New("PRTG sent a redirect instead of data. Check the port and whether PRTG uses HTTPS.")
	}
	return nil, fmt.Errorf("PRTG answered with error %d.", code)
}

func (p *PRTG) try(ctx context.Context, path string, q url.Values, inQuery bool) ([]byte, int, error) {
	v := url.Values{}
	for k, x := range q {
		v[k] = x
	}
	if inQuery {
		v.Set("apitoken", p.key)
	}
	req, err := http.NewRequestWithContext(ctx, "GET", p.conn.base()+path+"?"+v.Encode(), nil)
	if err != nil {
		return nil, 0, errors.New("The PRTG address isn’t valid.")
	}
	if !inQuery {
		req.Header.Set("Authorization", "Bearer "+p.key)
	}
	req.Header.Set("Accept", "application/json")
	res, err := p.http.Do(req)
	if err != nil {
		return nil, 0, p.explain(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, maxReply+1))
	if err != nil {
		return nil, 0, p.explain(err)
	}
	if len(b) > maxReply {
		return nil, 0, errors.New("PRTG’s answer was too large.")
	}
	return b, res.StatusCode, nil
}

// explain turns a network error into plain words. It never includes the
// original text, because Go puts the full address, and so maybe the key, in it.
func (p *PRTG) explain(err error) error {
	var u *untrustedCert
	var dns *net.DNSError
	var ne net.Error
	var rec tls.RecordHeaderError
	switch {
	case errors.As(err, &u):
		return u
	case errors.As(err, &dns):
		return fmt.Errorf("The name %s wasn’t found on the network.", p.conn.Host)
	case errors.As(err, &rec), strings.Contains(err.Error(), "server gave HTTP response"):
		return fmt.Errorf("Port %d on the PRTG server doesn’t use HTTPS.", p.conn.Port)
	case errors.As(err, &ne) && ne.Timeout():
		return errors.New("The PRTG server didn’t answer in time.")
	case strings.Contains(err.Error(), "refused"):
		return fmt.Errorf("Nothing is answering on port %d of the PRTG server.", p.conn.Port)
	}
	return errors.New("The connection to the PRTG server failed.")
}

// repair makes PRTG's almost-JSON valid: bare INF and NaN become null, and
// control characters inside text become spaces.
func repair(b []byte) []byte {
	out := make([]byte, 0, len(b))
	inText := false
	for i := 0; i < len(b); i++ {
		c := b[i]
		if inText {
			switch {
			case c == '\\' && i+1 < len(b):
				i++
				if n := b[i]; strings.IndexByte(`"\/bfnrtu`, n) >= 0 {
					out = append(out, c, n)
				} else { // a lone backslash, as in a Windows path
					out = append(out, '\\', '\\')
					i--
				}
			case c < 0x20:
				out = append(out, ' ')
			default:
				inText = c != '"'
				out = append(out, c)
			}
			continue
		}
		if c == '"' {
			inText = true
		} else if c == '-' || c == 'I' || c == 'N' || c == 'i' {
			if m := bareWord.Find(b[i:]); m != nil {
				out = append(out, "null"...)
				i += len(m) - 1
				continue
			}
		}
		out = append(out, c)
	}
	return out
}

var bareWord = regexp.MustCompile(`^-?(?i:infinity|inf|nan)\b`)

func decode(b []byte, v any) error {
	if json.Unmarshal(b, v) == nil {
		return nil
	}
	if json.Unmarshal(repair(b), v) != nil {
		return errors.New("PRTG’s answer couldn’t be read. Is this the address of a PRTG server?")
	}
	return nil
}

// num accepts numbers, numbers in quotes, and anything else as "none".
type num struct {
	V  float64
	OK bool
}

func (n *num) UnmarshalJSON(b []byte) error {
	f, err := strconv.ParseFloat(strings.TrimSpace(strings.Trim(string(b), `"`)), 64)
	*n = num{}
	if err == nil && !math.IsInf(f, 0) && !math.IsNaN(f) {
		*n = num{f, true}
	}
	return nil
}

// text accepts text, numbers and null.
type text string

func (t *text) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) != nil {
		if s = string(b); s == "null" {
			s = ""
		}
	}
	*t = text(s)
	return nil
}

var tags = regexp.MustCompile(`<[^>]*>`)

func plain(t text) string {
	return strings.Join(strings.Fields(html.UnescapeString(tags.ReplaceAllString(string(t), " "))), " ")
}

type Status string

const (
	Up      Status = "up"
	Down    Status = "down"
	Warn    Status = "warn"
	Ack     Status = "ack"
	Unusual Status = "unusual"
	Pause   Status = "pause"
)

// Numbers from the PRTG manual, "Multiple Object Property or Status".
func statusOf(n int) Status {
	switch n {
	case 3:
		return Up
	case 4:
		return Warn
	case 5, 14: // down, and down on some nodes of a cluster
		return Down
	case 6: // the probe is disconnected, so nobody is watching this sensor
		return Warn
	case 10:
		return Unusual
	case 13:
		return Ack
	}
	return Pause // unknown, scanning, paused, not licensed
}

type Reading struct {
	ID      int    `json:"id"`
	Status  Status `json:"status"`
	Value   string `json:"value"`
	Message string `json:"message"`
	Name    string `json:"name"`
	Device  string `json:"device"`
	Type    string `json:"type"`
	Since   int64  `json:"since,omitempty"` // when it entered this status, Unix seconds; 0 if unknown
	downFor float64
}

type row struct {
	ID      num  `json:"objid"`
	Sensor  text `json:"sensor"`
	Device  text `json:"device"`
	Type    text `json:"type"`
	StatusN num  `json:"status_raw"`
	Value   text `json:"lastvalue"`
	Message text `json:"message"`
	MsgRaw  text `json:"message_raw"`
	DownFor num  `json:"downtimesince_raw"`
}

const page = 5000

// Sensors reads every sensor the API key can see.
func (p *PRTG) Sensors(ctx context.Context) (map[int]*Reading, error) {
	out := map[int]*Reading{}
	for start := 0; ; start += page {
		b, err := p.get(ctx, "/api/table.json", url.Values{
			"content": {"sensors"}, "output": {"json"}, "sortby": {"objid"},
			"columns": {"objid,sensor,device,type,status,lastvalue,message,downtimesince"},
			"count":   {strconv.Itoa(page)}, "start": {strconv.Itoa(start)},
		})
		if err != nil {
			return nil, err
		}
		var t struct {
			Sensors *[]row `json:"sensors"`
			Size    num    `json:"treesize"`
		}
		if err := decode(b, &t); err != nil {
			return nil, err
		}
		if t.Sensors == nil {
			return nil, errors.New("The answer had no sensor list. Is this the address of a PRTG server?")
		}
		before := len(out)
		for _, r := range *t.Sensors {
			if !r.ID.OK || !r.StatusN.OK {
				continue
			}
			n := int(r.StatusN.V)
			m := plain(r.MsgRaw)
			if m == "" {
				m = plain(r.Message)
			}
			if n == 6 {
				m = "PRTG probe not connected"
			}
			id := int(r.ID.V)
			out[id] = &Reading{ID: id, Status: statusOf(n), Value: plain(r.Value), Message: m, Name: plain(r.Sensor), Device: plain(r.Device), Type: plain(r.Type), downFor: r.DownFor.V}
		}
		if len(*t.Sensors) < page || len(out) == before || (t.Size.OK && start+page >= int(t.Size.V)) {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("PRTG answered, but this API key can’t see any sensors.")
	}
	return out, nil
}

func (p *PRTG) Version(ctx context.Context) string {
	b, err := p.get(ctx, "/api/status.json", url.Values{"id": {"0"}})
	var v struct{ Version text }
	if err != nil || decode(b, &v) != nil {
		return ""
	}
	return plain(v.Version)
}

type Channel struct {
	Name   string       `json:"name"`
	Points [][2]float64 `json:"points"` // Unix seconds, value
}

// History reads averages for the last 24 hours. PRTG allows five of these
// requests a minute, so callers go through historyCache.
func (p *PRTG) History(ctx context.Context, id int, now time.Time) ([]Channel, error) {
	const step = 30 * time.Minute
	const layout = "2006-01-02-15-04-05"
	from := now.Truncate(step).Add(-24 * time.Hour)
	b, err := p.get(ctx, "/api/historicdata.json", url.Values{
		"id": {strconv.Itoa(id)}, "avg": {strconv.Itoa(int(step.Seconds()))}, "usecaption": {"1"},
		"sdate": {from.Local().Format(layout)}, "edate": {now.Local().Format(layout)},
	})
	if err != nil {
		return nil, err
	}
	var h struct {
		Rows []pairs `json:"histdata"`
	}
	if err := decode(b, &h); err != nil {
		return nil, err
	}
	by := map[string][][2]float64{}
	for k, r := range h.Rows {
		at := float64(from.Add(time.Duration(k) * step).Unix())
		for _, x := range r {
			if x.name == "datetime_raw" && x.val.OK {
				at = math.Round((x.val.V - 25569) * 86400) // days since 1899-12-30, in UTC
			}
		}
		seen := map[string]int{}
		for _, x := range r {
			if strings.HasPrefix(x.name, "datetime") || strings.HasPrefix(x.name, "coverage") || strings.HasSuffix(x.name, "_raw") {
				continue
			}
			name := x.name
			if seen[x.name]++; seen[x.name] > 1 { // PRTG repeats a name when channels share it
				name = fmt.Sprintf("%s (%d)", x.name, seen[x.name])
			}
			if x.val.OK {
				by[name] = append(by[name], [2]float64{at, x.val.V})
			}
		}
	}
	out := []Channel{}
	for n, pts := range by {
		out = append(out, Channel{n, pts})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// pairs is a JSON object that keeps its order and repeated names.
type pairs []struct {
	name string
	val  num
}

func (p *pairs) UnmarshalJSON(b []byte) error {
	d := json.NewDecoder(bytes.NewReader(b))
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return errors.New("expected an object")
	}
	*p = nil
	for d.More() {
		t, err := d.Token()
		if err != nil {
			return err
		}
		var raw json.RawMessage
		if err := d.Decode(&raw); err != nil {
			return err
		}
		var v num
		v.UnmarshalJSON(raw)
		*p = append(*p, struct {
			name string
			val  num
		}{t.(string), v})
	}
	return nil
}

// Property reads one setting of a sensor, or "" if PRTG won't say.
func (p *PRTG) Property(ctx context.Context, id int, name string) string {
	b, err := p.get(ctx, "/api/getobjectproperty.htm", url.Values{"id": {strconv.Itoa(id)}, "name": {name}, "show": {"nohtmlencode"}})
	if err != nil {
		return ""
	}
	var x struct {
		Result string `xml:"result"`
	}
	if xml.Unmarshal(b, &x) != nil || strings.Contains(x.Result, "not found") {
		return ""
	}
	return strings.TrimSpace(x.Result)
}
