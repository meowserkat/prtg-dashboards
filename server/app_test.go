package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"software.sslmate.com/src/go-pkcs12"
)

const testKey = "TESTKEY-not-real-0123456789"

// fakePRTG behaves like PRTG, bad JSON included.
type fakePRTG struct {
	status    map[int]int // by sensor ID; 3 (up) unless listed
	missing   int
	queryOnly bool
	broken    atomic.Bool
	hist      atomic.Int32
	keyInURL  atomic.Int32
	tables    atomic.Int32
}

func (f *fakePRTG) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("apitoken") != "" {
		f.keyInURL.Add(1)
	}
	if ok := q.Get("apitoken") == testKey || (!f.queryOnly && r.Header.Get("Authorization") == "Bearer "+testKey); !ok {
		http.Error(w, "<error>Unauthorized</error>", 401)
		return
	}
	if f.broken.Load() {
		http.Error(w, "down", 500)
		return
	}
	switch r.URL.Path {
	case "/api/status.json":
		io.WriteString(w, `{"Version":"26.4.1.1+"}`)
	case "/api/table.json":
		f.tables.Add(1)
		d, _ := starting()
		ids := map[int]bool{}
		for _, i := range d.Items {
			if i.ID != f.missing {
				ids[i.ID] = true
			}
		}
		for n := 20001; len(ids) < 6200; n++ { // more than one page
			ids[n] = true
		}
		all := []int{}
		for id := range ids {
			all = append(all, id)
		}
		slices.Sort(all)
		start, _ := strconv.Atoi(q.Get("start"))
		count, _ := strconv.Atoi(q.Get("count"))
		part := all[min(start, len(all)):min(start+count, len(all))]
		fmt.Fprintf(w, `{"prtg-version":"26","treesize":%d,"sensors":[`, len(all))
		for k, id := range part {
			if k > 0 {
				io.WriteString(w, ",")
			}
			st := f.status[id]
			if st == 0 {
				st = 3
			}
			raw := "12.0000"
			if k%50 == 0 {
				raw = []string{"INF", "-INF", "NaN"}[k/50%3]
			}
			fmt.Fprintf(w, `{"objid":%d,"objid_raw":%d,"sensor":"S%d INF, NaN","device":"C:\Dev","type":"Ping","status":"x","status_raw":%d,"lastvalue":"12 msec","lastvalue_raw":%s,"message":"<div class=\"status\">OK<\/div>","message_raw":"Line one%cline &amp; two","downtimesince":"","downtimesince_raw":%s}`,
				id, id, id, st, raw, 0x0b, map[bool]string{true: "840.0000", false: `""`}[st == 5])
		}
		io.WriteString(w, `]}`)
	case "/api/historicdata.json":
		f.hist.Add(1)
		io.WriteString(w, `{"histdata":[`)
		start := time.Now().Truncate(30 * time.Minute).Add(-24 * time.Hour)
		for k := range 48 {
			if k > 0 {
				io.WriteString(w, ",")
			}
			at := float64(start.Add(time.Duration(k)*30*time.Minute).Unix())/86400 + 25569
			fmt.Fprintf(w, `{"datetime":"x","datetime_raw":%.10f,"Traffic Total":%d.5,"Traffic Total":%d,"Downtime":"","coverage":"100 %%","coverage_raw":10000}`, at, k, k*2)
		}
		io.WriteString(w, `]}`)
	default:
		http.NotFound(w, r)
	}
}

func fake(t *testing.T, f *fakePRTG) (*httptest.Server, PRTGConn) {
	t.Helper()
	s := httptest.NewUnstartedServer(f)
	s.Config.ErrorLog = logNothing()
	s.StartTLS()
	t.Cleanup(s.Close)
	u, _ := url.Parse(s.URL)
	port, _ := strconv.Atoi(u.Port())
	return s, PRTGConn{Host: "127.0.0.1", Port: port, HTTPS: true}
}

type client struct {
	t    *testing.T
	base string
	http *http.Client
}

func (c client) call(method, path string, body any) (int, map[string]any) {
	c.t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, c.base+path, bytes.NewReader(b))
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if bytes.Contains(raw, []byte(testKey)) {
		c.t.Fatalf("%s %s gave away the API key", method, path)
	}
	var m map[string]any
	json.Unmarshal(raw, &m)
	return res.StatusCode, m
}

func freePort() int {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func startApp(t *testing.T) (*App, client, string) {
	t.Helper()
	dir := t.TempDir()
	setSecretDir(dir)
	a, err := newApp(dir, freePort())
	if err != nil {
		t.Fatal(err)
	}
	port := a.store.Get().Port
	if err := a.web.Start(port); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	a.live.Reconnect()
	go a.live.Run(ctx)
	t.Cleanup(func() { stop(); a.web.Stop() })
	pool := x509.NewCertPool() // a real check of our own certificate, name limits included
	pool.AppendCertsFromPEM([]byte(a.store.Get().Certs.RootPEM))
	jar, _ := cookiejar.New(nil)
	return a, client{t, fmt.Sprintf("https://localhost:%d", port), &http.Client{Jar: jar, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}}}, dir
}

func want(t *testing.T, what string, got, exp any) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(exp) {
		t.Fatalf("%s: got %v, want %v", what, got, exp)
	}
}

func waitFor(t *testing.T, what string, f func() bool) {
	t.Helper()
	for range 100 {
		if f() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("timed out: " + what)
}

func TestWholeFlow(t *testing.T) {
	f := &fakePRTG{status: map[int]int{50015: 5, 50032: 4, 50024: 13, 50036: 10, 50033: 7, 50027: 14, 50001: 6}, missing: 50004}
	_, conn := fake(t, f)
	a, c, dir := startApp(t)

	code, m := c.call("GET", "/api/board?page=dashboard1", nil)
	want(t, "board before setup", code, 200)
	want(t, "not connected", m["connected"], false)
	code, _ = c.call("GET", "/api/admin/state", nil)
	want(t, "admin needs sign-in", code, 401)
	code, _ = c.call("POST", "/api/setup", map[string]string{"password": "short"})
	want(t, "short password", code, 400)
	code, _ = c.call("POST", "/api/setup", map[string]string{"password": "a good long one"})
	want(t, "setup", code, 200)
	code, _ = c.call("POST", "/api/setup", map[string]string{"password": "another long one"})
	want(t, "second setup", code, 409)

	in := map[string]any{"host": conn.Host, "port": conn.Port, "https": true, "key": testKey}
	code, m = c.call("POST", "/api/admin/prtg/test", in)
	want(t, "untrusted certificate", code, 400)
	want(t, "key not sent before trust", f.keyInURL.Load()+f.tables.Load(), 0)
	in["trust"] = m["untrusted"].(map[string]any)["fingerprint"]
	in["key"] = "WRONG"
	code, m = c.call("POST", "/api/admin/prtg/test", in)
	want(t, "wrong key", m["error"], "PRTG refused the API key.")
	in["key"] = testKey
	code, m = c.call("POST", "/api/admin/prtg/test", in)
	want(t, "test", code, 200)
	want(t, "sensors over two pages", m["sensors"], 6200)
	f.keyInURL.Store(0)
	code, _ = c.call("PUT", "/api/admin/prtg", in)
	want(t, "save", code, 200)
	waitFor(t, "first reading", func() bool { _, m = c.call("GET", "/api/board?page=dashboard1", nil); return m["connected"] == true })
	want(t, "key stays out of addresses", f.keyInURL.Load(), 0)

	r := m["readings"].(map[string]any)
	for id, s := range map[string]string{"50015": "down", "50032": "warn", "50024": "ack", "50036": "unusual", "50033": "pause", "50027": "down", "50001": "warn", "50004": "warn", "50002": "up"} {
		want(t, "status of "+id, r[id].(map[string]any)["status"], s)
	}
	want(t, "message cleaned", r["50002"].(map[string]any)["message"], "Line one line & two")
	want(t, "missing sensor explained", r["50004"].(map[string]any)["message"], "PRTG has no sensor with this ID")
	if ago := time.Now().Unix() - int64(r["50015"].(map[string]any)["since"].(float64)); ago < 838 || ago > 850 {
		t.Fatalf("down for %d s, want about 840", ago)
	}
	want(t, "all sensors", m["all"].(map[string]any)["down"], 2)
	if _, ok := r["20001"]; ok {
		t.Fatal("a sensor that isn't on the dashboard was shown")
	}
	raw, _ := json.Marshal(m)
	if strings.Contains(string(raw), conn.Host) {
		t.Fatal("the public page shows the PRTG address")
	}

	// The key at rest, and after a restart.
	file, _ := os.ReadFile(filepath.Join(dir, "settings.json"))
	if bytes.Contains(file, []byte(testKey)) || bytes.Contains(file, []byte("PRIVATE KEY")) {
		t.Fatal("a secret is in the settings file unencrypted")
	}
	again, err := openStore(dir, 1)
	if err != nil {
		t.Fatal(err)
	}
	k, _ := unseal(again.Get().Key)
	want(t, "key after restart", string(k), testKey)

	// The saved key never goes to a different server.
	other := map[string]any{"host": "localhost", "port": conn.Port, "https": true}
	_, m = c.call("POST", "/api/admin/prtg/test", other)
	want(t, "changed host needs the key", m["error"], "Enter the API key.")
	delete(in, "key")
	delete(in, "trust")
	code, _ = c.call("POST", "/api/admin/prtg/test", in)
	want(t, "same host uses the saved key and trust", code, 200)

	// Losing PRTG keeps the last readings and says so.
	f.broken.Store(true)
	a.live.check(context.Background())
	_, m = c.call("GET", "/api/board?page=dashboard1", nil)
	want(t, "problem shown", m["connected"], false)
	want(t, "readings kept", len(m["readings"].(map[string]any)) > 30, true)
	f.broken.Store(false)

	// A status change is timed from when it was seen.
	f.status[50032] = 10
	a.live.check(context.Background())
	_, m = c.call("GET", "/api/board?page=dashboard1", nil)
	if s, _ := m["readings"].(map[string]any)["50032"].(map[string]any)["since"].(float64); time.Now().Unix()-int64(s) > 5 {
		t.Fatal("change not timed")
	}

	// History: shared, limited to five a minute, only for listed sensors.
	var ids []int
	for _, i := range a.store.Get().Dashboards[0].Items {
		if !slices.Contains(ids, i.ID) {
			ids = append(ids, i.ID)
		}
	}
	for range 3 {
		code, m = c.call("GET", fmt.Sprintf("/api/history?page=dashboard1&id=%d", ids[0]), nil)
		want(t, "history", code, 200)
	}
	ch := m["channels"].([]any)
	want(t, "both same-named channels kept", len(ch), 2)
	want(t, "points", len(ch[0].(map[string]any)["points"].([]any)), 48)
	last := 0
	for _, id := range ids[1:8] {
		last, _ = c.call("GET", fmt.Sprintf("/api/history?page=dashboard1&id=%d", id), nil)
	}
	want(t, "over the limit", last, 503)
	want(t, "requests to PRTG", f.hist.Load(), 5)
	code, _ = c.call("GET", "/api/history?page=dashboard1&id=20001", nil)
	want(t, "unlisted sensor", code, 404)

	// Dashboards.
	_, m = c.call("GET", "/api/admin/state", nil)
	l := m["dashboards"].([]any)
	d := l[0].(map[string]any)
	d["title"] = "Renamed"
	code, _ = c.call("PUT", "/api/admin/dashboards", map[string]any{"rev": 0, "dashboards": l})
	want(t, "save dashboards", code, 200)
	code, _ = c.call("PUT", "/api/admin/dashboards", map[string]any{"rev": 0, "dashboards": l})
	want(t, "stale save refused", code, 409)
	d["page"] = "admin"
	code, _ = c.call("PUT", "/api/admin/dashboards", map[string]any{"rev": 1, "dashboards": l})
	want(t, "reserved page", code, 400)
	code, _ = c.call("PUT", "/api/admin/dashboards", map[string]any{"rev": 1, "dashboards": []any{}})
	want(t, "no dashboards", code, 400)

	// Port: a busy one changes nothing, a free one moves.
	busy, _ := net.Listen("tcp", ":0")
	defer busy.Close()
	code, _ = c.call("PUT", "/api/admin/port", map[string]int{"port": busy.Addr().(*net.TCPAddr).Port})
	want(t, "busy port", code, 400)
	p := freePort()
	code, _ = c.call("PUT", "/api/admin/port", map[string]int{"port": p})
	want(t, "move port", code, 200)
	old := c.base
	c.base = fmt.Sprintf("https://localhost:%d", p)
	code, _ = c.call("GET", "/api/admin/state", nil)
	want(t, "still signed in at the new port", code, 200)
	waitFor(t, "old port closed", func() bool {
		x, err := net.Dial("tcp", strings.TrimPrefix(old, "https://"))
		if err == nil {
			x.Close()
		}
		return err != nil
	})

	// Another website can't use the signed-in browser.
	req, _ := http.NewRequest("PUT", c.base+"/api/admin/port", strings.NewReader(`{"port":1}`))
	req.Header.Set("Origin", "https://evil.example")
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	want(t, "cross-site request", res.StatusCode, 403)

	c.call("POST", "/api/logout", nil)
	code, _ = c.call("GET", "/api/admin/state", nil)
	want(t, "signed out", code, 401)
	for range 5 {
		code, _ = c.call("POST", "/api/login", map[string]string{"password": "nope"})
		want(t, "wrong password", code, 403)
	}
	code, _ = c.call("POST", "/api/login", map[string]string{"password": "a good long one"})
	want(t, "locked out after five", code, 429)
}

func TestSetupOnlyFromThisComputer(t *testing.T) {
	a, _, _ := startApp(t)
	r := httptest.NewRequest("POST", "/api/setup", strings.NewReader(`{"password":"a good long one"}`))
	r.RemoteAddr = "10.1.2.3:5555"
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, r)
	want(t, "remote setup", w.Code, 403)
}

func TestOldPRTGWithKeyInAddress(t *testing.T) {
	f := &fakePRTG{queryOnly: true}
	s, conn := fake(t, f)
	conn.Pin = pinOf(s)
	_, err := newPRTG(conn, testKey).Sensors(context.Background())
	want(t, "refused", errors.Is(err, errRefused), true)
	want(t, "key not put in the address unasked", f.keyInURL.Load(), 0)
	conn.InURL = true
	if _, err := newPRTG(conn, testKey).Sensors(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestRedirectIsNotFollowed(t *testing.T) {
	var got atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { got.Add(1) }))
	defer other.Close()
	s := httptest.NewServer(http.RedirectHandler(other.URL, 302))
	defer s.Close()
	u, _ := url.Parse(s.URL)
	port, _ := strconv.Atoi(u.Port())
	_, err := newPRTG(PRTGConn{Host: "127.0.0.1", Port: port}, testKey).Sensors(context.Background())
	if err == nil || !strings.Contains(err.Error(), "redirect") || got.Load() != 0 {
		t.Fatal(err, got.Load())
	}
	_, err = newPRTG(PRTGConn{Host: "127.0.0.1", Port: port, HTTPS: true}, testKey).Sensors(context.Background())
	if err == nil || !strings.Contains(err.Error(), "doesn’t use HTTPS") {
		t.Fatal(err)
	}
}

func TestDamagedSettingsAreNotReplaced(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "settings.json")
	os.WriteFile(p, []byte("{half"), 0o600)
	if _, err := openStore(dir, 443); err == nil {
		t.Fatal("opened")
	}
	b, _ := os.ReadFile(p)
	want(t, "file untouched", string(b), "{half")
}

func TestCertificateRenewsOnDay40(t *testing.T) {
	a, _, _ := startApp(t)
	now := time.Now()
	first := a.certs.cur.Load().Leaf
	root := a.store.Get().Certs.RootPEM
	want(t, "47 days", first.NotAfter.Sub(first.NotBefore), leafLife)
	a.certs.Refresh(now.Add(39 * day))
	want(t, "same on day 39", a.certs.cur.Load().Leaf.Equal(first), true)
	a.certs.Refresh(now.Add(40 * day))
	want(t, "new on day 40", a.certs.cur.Load().Leaf.Equal(first), false)
	want(t, "root stays", a.store.Get().Certs.RootPEM == root, true)
	// The root can't vouch for other names.
	c, _ := parse(root)
	signer, _ := pair(root, a.store.Get().Certs.RootKey)
	k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	der, _ := x509.CreateCertificate(rand.Reader, &x509.Certificate{SerialNumber: serial(), DNSNames: []string{"bank.example"}, NotBefore: now.Add(-time.Hour), NotAfter: now.Add(day)}, c, k.Public(), signer.PrivateKey)
	evil, _ := x509.ParseCertificate(der)
	pool := x509.NewCertPool()
	pool.AddCert(c)
	if _, err := evil.Verify(x509.VerifyOptions{Roots: pool, DNSName: "bank.example"}); err == nil {
		t.Fatal("root vouched for another site")
	}
}

func TestUpload(t *testing.T) {
	a, _, _ := startApp(t)
	now := time.Now()
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	make := func(end time.Time) *x509.Certificate {
		der, _ := x509.CreateCertificate(rand.Reader, &x509.Certificate{SerialNumber: serial(), Subject: pkix.Name{CommonName: "noc"}, DNSNames: []string{"noc.example"}, NotBefore: now.Add(-2 * day), NotAfter: end},
			&x509.Certificate{Subject: pkix.Name{CommonName: "CA"}}, key.Public(), key)
		c, _ := x509.ParseCertificate(der)
		return c
	}
	good := make(now.Add(20 * day))
	pfx, _ := pkcs12.Modern.Encode(key, good, nil, "pw")
	legacy, _ := pkcs12.LegacyRC2.Encode(key, good, nil, "pw")
	before := a.certs.cur.Load()
	for name, err := range map[string]error{
		"bad password": a.certs.Upload("pfx", "a.pfx", pfx, nil, "no", now),
		"not a file":   a.certs.Upload("pfx", "a.pfx", []byte("hello"), nil, "", now),
		"expired":      a.certs.Upload("pem", "a.pem", []byte(pemCert(make(now.Add(-day)).Raw)), pemKey(key), "", now),
		"other key":    a.certs.Upload("pem", "a.pem", []byte(pemCert(good.Raw)), pemKey(mustEC()), "", now),
	} {
		if err == nil {
			t.Fatal(name + " was accepted")
		}
	}
	want(t, "certificate kept", a.certs.cur.Load() == before, true)
	for _, b := range [][]byte{pfx, legacy} {
		if err := a.certs.Upload("pfx", "a.pfx", b, nil, "pw", now); err != nil {
			t.Fatal(err)
		}
		i := a.certs.Info(now)
		want(t, "own in use", i.Own, true)
		want(t, "warns", i.Warning != "", true)
	}
	if err := a.certs.Upload("pem", "a.pem", []byte(pemCert(good.Raw)), pemKey(key), "", now); err != nil {
		t.Fatal(err)
	}
	a.certs.Refresh(now.Add(21 * day))
	want(t, "falls back after expiry", a.certs.Info(now).Own, false)
	a.certs.Refresh(now)
	a.certs.SelfSigned(now)
	want(t, "back to self-signed", a.certs.Info(now).Own, false)
}

func TestInspect(t *testing.T) {
	f := &fakePRTG{}
	_, conn := fake(t, f)
	var out bytes.Buffer
	if err := inspect(context.Background(), conn, testKey, &out, func(*untrustedCert) bool { return true }); err != nil {
		t.Fatal(err)
	}
	s := out.String()
	for _, x := range []string{"6200 sensors", "Up "} {
		if !strings.Contains(s, x) {
			t.Fatalf("no %q in:\n%s", x, s)
		}
	}
	if strings.Contains(s, testKey) {
		t.Fatal("key in report")
	}
	// The report once checked the made-up sample list as if it were the user's.
	d, _ := starting()
	want(t, "nothing about the sample", strings.Contains(s, "sensor lists") || strings.Contains(s, strconv.Itoa(d.Items[0].ID)), false)
	if testing.Verbose() {
		t.Log("\n" + s)
	}
}

func pinOf(s *httptest.Server) string {
	sum := sha256.Sum256(s.Certificate().Raw)
	return hex.EncodeToString(sum[:])
}

func mustEC() any { k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader); return k }
func pemKey(k any) []byte {
	der, _ := x509.MarshalPKCS8PrivateKey(k)
	return pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
}
func logNothing() *log.Logger { return log.New(io.Discard, "", 0) }

// The bare address must not lead to a dashboard, or say what runs here.
func TestBareAddressTellsNothing(t *testing.T) {
	st, err := openStore(t.TempDir(), 443)
	if err != nil {
		t.Fatal(err)
	}
	a := &App{store: st}
	h := a.Handler()
	get := func(p string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		return w
	}
	w := get("/")
	want(t, "bare address", w.Code, 200)
	d := st.Get().Dashboards[0]
	for _, s := range []string{"PRTG", d.Title, d.Page, "admin", "<script", "href=\"/"} {
		if strings.Contains(w.Body.String(), s) {
			t.Fatalf("the bare address shows %q", s)
		}
	}
	for _, p := range []string{"/api/board", "/api/board?page=", "/api/history?id=" + strconv.Itoa(d.Items[0].ID), "/.html", "/index.html"} {
		want(t, p, get(p).Code, 404)
	}
	want(t, "a dashboard's own address", get("/"+d.Page+".html").Code, 200)
}

func TestOpenInPRTGNeedsSignIn(t *testing.T) {
	a, c, _ := startApp(t)
	a.store.Change(func(x *Config) error { x.PRTG.Host = "prtg.test"; return nil })
	d := a.store.Get().Dashboards[0]
	ask := func(k *http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", fmt.Sprintf("/api/open?page=%s&id=%d", d.Page, d.Items[0].ID), nil)
		if k != nil {
			r.AddCookie(k)
		}
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, r)
		return w
	}
	w := ask(nil)
	want(t, "viewer", w.Code, 403)
	want(t, "address kept from viewer", strings.Contains(fmt.Sprint(w.Header(), w.Body), "prtg.test"), false)
	_, m := c.call("GET", "/api/board?page=dashboard1", nil)
	want(t, "no button for viewers", m["canOpen"], false)
	s := httptest.NewRecorder()
	a.start(s)
	w = ask(s.Result().Cookies()[0])
	want(t, "admin", w.Code, 302)
	want(t, "goes to PRTG", strings.Contains(w.Header().Get("Location"), "prtg.test"), true)
}

func TestOnlyOwnRootIsTrusted(t *testing.T) {
	a, _, _ := startApp(t)
	good := a.store.Get().Certs
	want(t, "own", ownRoot(good), true)
	bad := func(what string, f func(*x509.Certificate)) {
		r, _ := parse(good.RootPEM)
		k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		r.PublicKey = k.Public()
		f(r)
		der, err := x509.CreateCertificate(rand.Reader, r, r, k.Public(), k)
		if err != nil {
			t.Fatal(err)
		}
		sealed, _ := sealKey(k)
		want(t, what, ownRoot(Certs{RootPEM: pemCert(der), RootKey: sealed}), what == "same limits")
	}
	bad("same limits", func(*x509.Certificate) {})
	bad("other names", func(r *x509.Certificate) { r.PermittedDNSDomains = append(r.PermittedDNSDomains, "bank.example") })
	bad("a whole domain", func(r *x509.Certificate) { r.PermittedDNSDomains = []string{"com"} })
	bad("no name limit", func(r *x509.Certificate) { r.PermittedDNSDomains = nil })
	bad("no address limit", func(r *x509.Certificate) { r.PermittedIPRanges = nil })
	bad("a whole network", func(r *x509.Certificate) {
		_, n, _ := net.ParseCIDR("0.0.0.0/0")
		r.PermittedIPRanges = []*net.IPNet{n}
	})
	other := good
	other.RootKey = good.LeafKey
	want(t, "key of another certificate", ownRoot(other), false)
}

func TestRootCoversOnlyItsAddresses(t *testing.T) {
	a, _, _ := startApp(t)
	c := a.store.Get().Certs
	want(t, "this computer now", covers(c, mainIP()), true)
	want(t, "no network", covers(c, nil), true)
	want(t, "an address from after it was made", covers(c, net.IPv4(203, 0, 113, 9)), false)
}

func TestReportGoesWhereItCan(t *testing.T) {
	d := t.TempDir()
	want(t, "second folder", saveReport([]string{filepath.Join(d, "missing"), d}, "r.txt", "x"), filepath.Join(d, "r.txt"))
	want(t, "nowhere", saveReport([]string{filepath.Join(d, "missing")}, "r.txt", "x"), "")
}

func TestTiles(t *testing.T) {
	try := func(key string, at [4]int) error {
		d, err := starting()
		if err != nil {
			t.Fatal(err)
		}
		d.Tiles = map[string][4]int{key: at}
		return checkDashboards([]Dashboard{d})
	}
	if err := try("wan", [4]int{0, 35, 12, 30}); err != nil {
		t.Error(err)
	}
	for name, err := range map[string]error{
		"a tile past the right edge": try("wan", [4]int{40, 0, 12, 30}),
		"a tile above the top":       try("wan", [4]int{0, -1, 12, 30}),
		"a tile without a width":     try("wan", [4]int{0, 0, 0, 30}),
		"a name with a space":        try("w n", [4]int{0, 0, 12, 30}),
	} {
		if err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestServerNames(t *testing.T) {
	for section, fine := range map[string]bool{"device": true, "wan": false, "dc": false, "mw": false} {
		d, err := starting()
		if err != nil {
			t.Fatal(err)
		}
		d.Items = []Item{{UID: "a", Section: section, Place: "Place", Server: " App Server ", Label: "Name", ID: 1}}
		if err := checkDashboards([]Dashboard{d}); (err == nil) != fine {
			t.Errorf("%s: %v", section, err)
		}
		if fine {
			want(t, "tidied", d.Items[0].Server, "App Server")
		}
	}
}

func TestOwnSections(t *testing.T) {
	try := func(section string, own ...Section) error {
		d, err := starting()
		if err != nil {
			t.Fatal(err)
		}
		d.Sections = own
		d.Items = []Item{{UID: "a", Section: section, Place: "Place", Label: "Name", ID: 1}}
		return checkDashboards([]Dashboard{d})
	}
	cams := Section{Key: "xcams", Label: "Cameras", Layout: "list"}
	if err := try("xcams", cams); err != nil {
		t.Error(err)
	}
	for name, err := range map[string]error{
		"a sensor in no section": try("xcams"),
		"the same section twice": try("ups", cams, cams),
		"no name":                try("ups", Section{Key: "x1", Label: " "}),
		"an unknown highlight":   try("ups", Section{Key: "x1", Label: "A", Quiet: []string{"ack"}}),
		"an unknown layout":      try("ups", Section{Key: "x1", Label: "A", Layout: "pie"}),
	} {
		if err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}
