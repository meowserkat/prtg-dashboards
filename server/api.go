package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

var version = "dev" // set by build.sh from package.json

type App struct {
	store *Store
	live  *Live
	certs *CertKeeper
	web   *Web

	mu       sync.Mutex
	sessions map[[32]byte]time.Time // by hash of the cookie
	fails    map[string]*failures
}
type failures struct {
	n     int
	until time.Time
}

const (
	sessionLife = 12 * time.Hour
	cookieName  = "__Host-prtgdash"
)

// problem is an error whose text is written for the person reading it.
type problem struct {
	code int
	text string
	more map[string]any
}

func (p problem) Error() string { return p.text }
func bad(t string) error        { return problem{code: 400, text: t} }

type handler func(w http.ResponseWriter, r *http.Request) (any, error)

func (a *App) json(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		v, err := h(w, r)
		if err != nil {
			p := problem{code: 400, text: err.Error()}
			errors.As(err, &p)
			m := map[string]any{"error": p.text}
			for k, x := range p.more {
				m[k] = x
			}
			w.WriteHeader(p.code)
			json.NewEncoder(w).Encode(m)
			return
		}
		if v == nil {
			v = map[string]bool{"ok": true}
		}
		json.NewEncoder(w).Encode(v)
	}
}

func (a *App) admin(h handler) http.HandlerFunc {
	return a.json(func(w http.ResponseWriter, r *http.Request) (any, error) {
		if !a.signedIn(r) {
			return nil, problem{code: 401, text: "Sign in first."}
		}
		return h(w, r)
	})
}

func read(r *http.Request, w http.ResponseWriter, v any) error {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20))
	if d.Decode(v) != nil {
		return bad("The request couldn’t be read.")
	}
	return nil
}

func (a *App) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /api/board", a.json(a.board))
	m.HandleFunc("GET /api/open", a.open)
	m.HandleFunc("GET /api/history", a.json(a.history))
	m.HandleFunc("GET /api/session", a.json(a.session))
	m.HandleFunc("POST /api/setup", a.json(a.setup))
	m.HandleFunc("POST /api/login", a.json(a.login))
	m.HandleFunc("POST /api/logout", a.json(a.logout))
	m.HandleFunc("GET /api/admin/state", a.admin(a.state))
	m.HandleFunc("PUT /api/admin/dashboards", a.admin(a.putDashboards))
	m.HandleFunc("POST /api/admin/prtg/test", a.admin(a.testPRTG))
	m.HandleFunc("PUT /api/admin/prtg", a.admin(a.putPRTG))
	m.HandleFunc("PUT /api/admin/port", a.admin(a.putPort))
	m.HandleFunc("PUT /api/admin/password", a.admin(a.putPassword))
	m.HandleFunc("POST /api/admin/cert", a.admin(a.putCert))
	m.HandleFunc("DELETE /api/admin/cert", a.admin(func(http.ResponseWriter, *http.Request) (any, error) { return nil, a.certs.SelfSigned(time.Now()) }))
	m.HandleFunc("GET /api/root.crt", func(w http.ResponseWriter, r *http.Request) { // public: it holds no secret
		w.Header().Set("Content-Type", "application/x-x509-ca-cert")
		w.Header().Set("Content-Disposition", `attachment; filename="prtg-dashboards-root.crt"`)
		io.WriteString(w, a.store.Get().Certs.RootPEM)
	})
	m.HandleFunc("/api/", a.json(func(http.ResponseWriter, *http.Request) (any, error) {
		return nil, problem{code: 404, text: "Not found."}
	}))
	m.HandleFunc("/", a.pages())
	guard := http.NewCrossOriginProtection() // other websites can't make a signed-in browser change things
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		h.Set("Referrer-Policy", "no-referrer")
		guard.Handler(m).ServeHTTP(w, r)
	})
}

/* Dashboards: open to everyone on the network. */

func (a *App) find(name string) (Dashboard, error) {
	l := a.store.Get().Dashboards
	if name == "" {
		return l[0], nil
	}
	i := slices.IndexFunc(l, func(d Dashboard) bool { return d.Page == name })
	if i < 0 {
		return Dashboard{}, problem{code: 404, text: "There is no dashboard at this address."}
	}
	return l[i], nil
}

func (a *App) board(w http.ResponseWriter, r *http.Request) (any, error) {
	d, err := a.find(r.URL.Query().Get("page"))
	if err != nil {
		return nil, err
	}
	if r.URL.Query().Get("fresh") != "" {
		a.live.Nudge(r.Context())
	}
	return struct {
		Dashboard Dashboard `json:"dashboard"`
		Board
		Now     int64  `json:"now"`
		NextIn  int    `json:"nextIn"` // seconds until PRTG is asked again
		Version string `json:"version"`
		CanOpen bool   `json:"canOpen"` // sensors in PRTG itself
	}{d, a.live.Board(d.Items), time.Now().Unix(), a.live.NextIn(), version, a.signedIn(r)}, nil
}

// open sends the browser to a sensor's own page in PRTG.
func (a *App) open(w http.ResponseWriter, r *http.Request) {
	if !a.signedIn(r) { // the address would show anyone where PRTG is
		http.Error(w, "Sign in on the admin page first.", http.StatusForbidden)
		return
	}
	d, err := a.find(r.URL.Query().Get("page"))
	id, _ := strconv.Atoi(r.URL.Query().Get("id"))
	c := a.store.Get().PRTG
	if err != nil || c.Host == "" || !slices.ContainsFunc(d.Items, func(i Item) bool { return i.ID == id }) {
		http.NotFound(w, r)
		return
	}
	http.Redirect(w, r, c.base()+"/sensor.htm?id="+strconv.Itoa(id), http.StatusFound)
}

func (a *App) history(w http.ResponseWriter, r *http.Request) (any, error) {
	d, err := a.find(r.URL.Query().Get("page"))
	if err != nil {
		return nil, err
	}
	id, _ := strconv.Atoi(r.URL.Query().Get("id"))
	if !slices.ContainsFunc(d.Items, func(i Item) bool { return i.ID == id }) {
		return nil, problem{code: 404, text: "This sensor isn’t on the dashboard."}
	}
	ch, err := a.live.hist.Get(r.Context(), id)
	if err != nil {
		if errors.Is(err, errBusy) {
			return nil, problem{code: 503, text: err.Error()}
		}
		return nil, problem{code: 502, text: "PRTG has no history to show right now."}
	}
	return map[string]any{"channels": ch}, nil
}

/* Signing in. */

func address(r *http.Request) string {
	h, _, _ := net.SplitHostPort(r.RemoteAddr)
	return h
}

func (a *App) signedIn(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	end, ok := a.sessions[sha256.Sum256([]byte(c.Value))]
	return ok && time.Now().Before(end)
}

func (a *App) start(w http.ResponseWriter) {
	b := make([]byte, 32)
	rand.Read(b)
	v := hex.EncodeToString(b)
	now := time.Now()
	a.mu.Lock()
	for k, end := range a.sessions {
		if now.After(end) {
			delete(a.sessions, k)
		}
	}
	a.sessions[sha256.Sum256([]byte(v))] = now.Add(sessionLife)
	a.mu.Unlock()
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: v, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionLife.Seconds())})
}

func isLocal(r *http.Request) bool {
	ip := net.ParseIP(address(r))
	return ip != nil && ip.IsLoopback()
}

func (a *App) session(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]bool{"signedIn": a.signedIn(r), "needsSetup": a.store.Get().Password == "", "canSetup": isLocal(r)}, nil
}

func hash(pw string) (string, error) {
	if len([]rune(pw)) < 10 {
		return "", bad("Use at least 10 characters.")
	}
	if len(pw) > 72 {
		return "", bad("Use at most 72 characters.")
	}
	b, err := bcrypt.GenerateFromPassword([]byte(pw), 12)
	return string(b), err
}

// setup creates the admin password. Only from this computer, so nobody else on
// the network can claim a fresh installation first.
func (a *App) setup(w http.ResponseWriter, r *http.Request) (any, error) {
	if !isLocal(r) {
		return nil, problem{code: 403, text: "Create the admin password on the computer where the app is installed."}
	}
	var in struct{ Password string }
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	h, err := hash(in.Password)
	if err != nil {
		return nil, err
	}
	err = a.store.Change(func(c *Config) error {
		if c.Password != "" {
			return problem{code: 409, text: "There is an admin password already."}
		}
		c.Password = h
		return nil
	})
	if err != nil {
		return nil, err
	}
	a.start(w)
	return nil, nil
}

// attempt slows down guessing: after five wrong passwords an address waits.
func (a *App) attempt(r *http.Request, pw string) error {
	who, now := address(r), time.Now()
	wait := problem{code: 429, text: "Too many wrong passwords. Wait a minute and try again."}
	a.mu.Lock()
	for k, f := range a.fails {
		if now.Sub(f.until) > 15*time.Minute {
			delete(a.fails, k)
		}
	}
	f := a.fails[who]
	if f == nil {
		f = &failures{until: now}
		a.fails[who] = f
	}
	if f.n >= 5 && now.Before(f.until) {
		a.mu.Unlock()
		return wait
	}
	f.n++ // counted before checking, so parallel guesses don't slip through
	f.until = now.Add(time.Minute)
	a.mu.Unlock()
	h := a.store.Get().Password
	if h == "" || bcrypt.CompareHashAndPassword([]byte(h), []byte(pw)) != nil {
		return problem{code: 403, text: "That password isn’t right."}
	}
	a.mu.Lock()
	delete(a.fails, who)
	a.mu.Unlock()
	return nil
}

func (a *App) login(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Password string }
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	if err := a.attempt(r, in.Password); err != nil {
		return nil, err
	}
	a.start(w)
	return nil, nil
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) (any, error) {
	if c, err := r.Cookie(cookieName); err == nil {
		a.mu.Lock()
		delete(a.sessions, sha256.Sum256([]byte(c.Value)))
		a.mu.Unlock()
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	return nil, nil
}

func (a *App) putPassword(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Current, Password string }
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	if err := a.attempt(r, in.Current); err != nil {
		return nil, err
	}
	h, err := hash(in.Password)
	if err != nil {
		return nil, err
	}
	if err := a.store.Change(func(c *Config) error { c.Password = h; return nil }); err != nil {
		return nil, err
	}
	a.mu.Lock()
	clear(a.sessions) // sign everyone else out
	a.mu.Unlock()
	a.start(w)
	return nil, nil
}

/* Admin settings. */

func (a *App) state(w http.ResponseWriter, r *http.Request) (any, error) {
	c := a.store.Get()
	ok, text, checked, readings := a.live.State()
	at := int64(0)
	if !checked.IsZero() {
		at = checked.Unix()
	}
	return map[string]any{
		"version": version, "rev": c.Rev, "port": c.Port, "cert": a.certs.Info(time.Now()), "dashboards": c.Dashboards,
		"prtg":   map[string]any{"host": c.PRTG.Host, "port": c.PRTG.Port, "https": c.PRTG.HTTPS, "inUrl": c.PRTG.InURL, "pinned": c.PRTG.Pin != "", "hasKey": c.Key != ""},
		"status": map[string]any{"connected": ok, "problem": text, "checked": at, "sensors": len(readings)},
		"found":  readings, // so the sensor list can show names and spot IDs PRTG doesn't have
	}, nil
}

func (a *App) putDashboards(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Rev        int
		Dashboards []Dashboard
	}
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	if err := checkDashboards(in.Dashboards); err != nil {
		return nil, err
	}
	rev := 0
	err := a.store.Change(func(c *Config) error {
		if c.Rev != in.Rev {
			return problem{code: 409, text: "Someone else changed the dashboards. Their changes are shown now, so make yours again."}
		}
		c.Rev++
		rev, c.Dashboards = c.Rev, in.Dashboards
		return nil
	})
	return map[string]int{"rev": rev}, err
}

type prtgInput struct {
	Host  string
	Port  int
	HTTPS bool
	InURL bool
	Key   string // empty keeps the saved one
	Trust string // fingerprint of a certificate the admin chose to trust
}

func (a *App) prtgFrom(w http.ResponseWriter, r *http.Request) (c PRTGConn, key string, err error) {
	var in prtgInput
	if err = read(r, w, &in); err != nil {
		return
	}
	in.Host = strings.TrimSpace(in.Host)
	if in.Host == "" || len(in.Host) > 253 || strings.ContainsAny(in.Host, "/\\@?#% \t") || (strings.Contains(in.Host, ":") && net.ParseIP(in.Host) == nil) {
		return c, "", bad("Enter only the server’s name or IP address, without https:// or a port.")
	}
	if in.Port < 1 || in.Port > 65535 {
		return c, "", bad("The port must be from 1 to 65535.")
	}
	old := a.store.Get()
	c = PRTGConn{Host: in.Host, Port: in.Port, HTTPS: in.HTTPS, InURL: in.InURL}
	same := strings.EqualFold(c.Host, old.PRTG.Host) && c.Port == old.PRTG.Port && c.HTTPS == old.PRTG.HTTPS
	if c.Pin = strings.ToLower(in.Trust); c.Pin == "" && same {
		c.Pin = old.PRTG.Pin
	} else if b, e := hex.DecodeString(c.Pin); c.Pin != "" && (e != nil || len(b) != 32) {
		return c, "", bad("The certificate fingerprint isn’t valid.")
	}
	if key = strings.TrimSpace(in.Key); key != "" {
		if len(key) > 500 || strings.ContainsFunc(key, func(r rune) bool { return r <= ' ' || r > '~' }) {
			return c, "", bad("The API key has characters that don’t belong in one.")
		}
		return c, key, nil
	}
	// The saved key only ever goes to the server it was entered for.
	if old.Key == "" || !same || (in.Trust != "" && c.Pin != old.PRTG.Pin) {
		return c, "", bad("Enter the API key.")
	}
	b, err := unseal(old.Key)
	if err != nil {
		return c, "", bad("The saved API key can’t be read on this computer. Enter it again.")
	}
	return c, string(b), nil
}

func (a *App) try(ctx context.Context, c PRTGConn, key string) (any, error) {
	ctx, stop := context.WithTimeout(ctx, 45*time.Second)
	defer stop()
	p := newPRTG(c, key)
	defer p.http.CloseIdleConnections()
	t0 := time.Now()
	got, err := p.Sensors(ctx)
	if err != nil {
		var u *untrustedCert
		if errors.As(err, &u) {
			return nil, problem{code: 400, text: u.Error(), more: map[string]any{"untrusted": map[string]any{"fingerprint": u.Fingerprint, "subject": u.Subject, "expires": u.Expires.Unix()}}}
		}
		return nil, problem{code: 400, text: err.Error(), more: map[string]any{"refused": errors.Is(err, errRefused)}}
	}
	return map[string]any{"sensors": len(got), "ms": time.Since(t0).Milliseconds(), "version": p.Version(ctx)}, nil
}

func (a *App) testPRTG(w http.ResponseWriter, r *http.Request) (any, error) {
	c, key, err := a.prtgFrom(w, r)
	if err != nil {
		return nil, err
	}
	return a.try(r.Context(), c, key)
}

func (a *App) putPRTG(w http.ResponseWriter, r *http.Request) (any, error) {
	c, key, err := a.prtgFrom(w, r)
	if err != nil {
		return nil, err
	}
	sealed, err := seal([]byte(key))
	if err != nil {
		return nil, errors.New("The API key couldn’t be encrypted, so nothing was saved.")
	}
	if err := a.store.Change(func(x *Config) error { x.PRTG, x.Key = c, sealed; return nil }); err != nil {
		return nil, err
	}
	a.live.Reconnect()
	return nil, nil
}

func (a *App) putPort(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Port int }
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	if in.Port < 1 || in.Port > 65535 {
		return nil, bad("The port must be from 1 to 65535.")
	}
	err := a.web.Move(in.Port, func() error {
		return a.store.Change(func(c *Config) error { c.Port = in.Port; return nil })
	})
	if err == nil {
		notePort(filepath.Dir(a.store.path), in.Port)
	}
	return nil, err
}

func (a *App) putCert(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Kind, File, Password string
		Cert, Key            []byte // base64
	}
	if err := read(r, w, &in); err != nil {
		return nil, err
	}
	return nil, a.certs.Upload(in.Kind, in.File, in.Cert, in.Key, in.Password, time.Now())
}
