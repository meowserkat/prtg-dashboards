package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"
)

type Item struct {
	UID     string   `json:"uid"`
	Section string   `json:"section"`
	Place   string   `json:"place"`
	Server  string   `json:"server,omitempty"` // for sections whose place is a location
	ID      int      `json:"id"`
	Label   string   `json:"label"`
	Type    string   `json:"type"`
	End     string   `json:"end,omitempty"`
	Host    string   `json:"host,omitempty"`
	Sites   []string `json:"sites,omitempty"` // Network Map: the location of each end
}
type SensorType struct {
	Key   string `json:"key"`
	Label string `json:"label"`
}

// Section is one the admin made, or a built-in one that was renamed or removed.
type Section struct {
	Key    string   `json:"key"`
	Label  string   `json:"label"`
	Layout string   `json:"layout,omitempty"`
	Off    bool     `json:"off,omitempty"`
	Quiet  []string `json:"quiet,omitempty"` // states that don't highlight the tile
}
type Dashboard struct {
	ID          string                           `json:"id"`
	Page        string                           `json:"page"`
	Title       string                           `json:"title"`
	Subtitle    string                           `json:"subtitle"`
	Refresh     string                           `json:"refresh"`
	Banner      bool                             `json:"banner"`
	Sound       bool                             `json:"sound"`
	Warnings    bool                             `json:"warnings"`
	Hold        string                           `json:"hold"`
	ShowAll     bool                             `json:"showAll"`
	ShowSummary bool                             `json:"showSummary"`
	Sections    []Section                        `json:"sections,omitempty"`
	Spots       map[string]map[string][2]float64 `json:"spots,omitempty"` // where the admin put the points of each map
	Tiles       map[string][4]int                `json:"tiles,omitempty"` // where the admin put the tiles: x, y, width, height
	Items       []Item                           `json:"items"`
	Types       []SensorType                     `json:"types"`
}

// Certs holds the app's own root and server certificate, and optionally one
// the admin uploaded. Keys are sealed.
type Certs struct {
	RootPEM string `json:"root"`
	RootKey string `json:"rootKey"`
	LeafPEM string `json:"leaf"`
	LeafKey string `json:"leafKey"`
	OwnPEM  string `json:"own,omitempty"`
	OwnKey  string `json:"ownKey,omitempty"`
	OwnFile string `json:"ownFile,omitempty"`
}
type Config struct {
	Format     int         `json:"format"`
	Rev        int         `json:"rev"` // goes up when dashboards are saved, to catch two people editing at once
	Port       int         `json:"port"`
	Password   string      `json:"password"` // bcrypt hash
	PRTG       PRTGConn    `json:"prtg"`
	Key        string      `json:"key"` // sealed
	Certs      Certs       `json:"certs"`
	Dashboards []Dashboard `json:"dashboards"`
}

type Store struct {
	mu   sync.RWMutex
	path string
	cfg  Config
}

//go:embed seed.json
var seedJSON []byte

var sections = []string{"device", "mw", "net", "wan", "ap", "ups", "scada", "dc", "dns"}

// starting is the first dashboard, filled with made-up sample sensors.
func starting() (Dashboard, error) {
	d := Dashboard{ID: "d1", Page: "dashboard1", Title: "Network Dashboard", Subtitle: "Network operations", Refresh: "60", Hold: "0", Banner: true, ShowAll: true}
	err := json.Unmarshal(seedJSON, &d)
	for i := range d.Items {
		if strings.HasSuffix(d.Items[i].Host, "example.com") { // a mockup sample
			d.Items[i].Host = ""
		}
	}
	return d, err
}

func openStore(dir string, port int) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "settings.json")}
	b, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		if err := lockDown(dir); err != nil {
			return nil, fmt.Errorf("the settings folder %s couldn’t be protected: %w", dir, err)
		}
		d, err := starting()
		if err != nil {
			return nil, err
		}
		s.cfg = Config{Format: 1, Port: port, PRTG: PRTGConn{Port: 443, HTTPS: true}, Dashboards: []Dashboard{d}}
		return s, s.write(s.cfg)
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &s.cfg); err != nil {
		// Never start over from nothing: that would wipe every dashboard.
		return nil, fmt.Errorf("the settings file %s is damaged: %w", s.path, err)
	}
	if s.cfg.Format != 1 {
		return nil, fmt.Errorf("the settings file %s was made by a newer version", s.path)
	}
	return s, nil
}

// write replaces the file in one step, so a power cut leaves the old or the new
// settings but never half of them. The previous file is kept as a backup.
func (s *Store) write(c Config) error {
	b, err := json.MarshalIndent(c, "", " ")
	if err != nil {
		return err
	}
	f, err := os.OpenFile(s.path+".new", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	err = errors.Join(err, f.Sync(), f.Close())
	if err != nil {
		return err
	}
	if old, err := os.ReadFile(s.path); err == nil && !bytes.Equal(old, b) {
		if err := os.WriteFile(s.path+".bak", old, 0o600); err != nil {
			return err
		}
	}
	return os.Rename(s.path+".new", s.path)
}

func (s *Store) Get() Config {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c := s.cfg
	c.Dashboards = slices.Clone(c.Dashboards) // items are replaced whole, never edited
	return c
}

// Change saves first and only then switches over, so memory and disk agree.
func (s *Store) Change(f func(*Config) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := s.cfg
	c.Dashboards = slices.Clone(c.Dashboards)
	if err := f(&c); err != nil {
		return err
	}
	if err := s.write(c); err != nil {
		return fmt.Errorf("The settings couldn’t be saved: %w", err)
	}
	s.cfg = c
	return nil
}

var (
	pageRE   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	idRE     = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	reserved = []string{"admin", "api", "assets", "index", "login", "settings", "sidebar", "customize", "upgrade", "downloads"}
)

func tidy(s string, max int) (string, bool) {
	s = strings.TrimSpace(s)
	return s, utf8.RuneCountInString(s) <= max && !strings.ContainsFunc(s, func(r rune) bool { return r < 0x20 || r == 0x7f })
}

// checkDashboards validates everything an admin can save.
func checkDashboards(l []Dashboard) error {
	if len(l) == 0 || len(l) > 100 {
		return errors.New("There must be between 1 and 100 dashboards.")
	}
	pages, ids := map[string]bool{}, map[string]bool{}
	for i := range l {
		d := &l[i]
		var a, b bool
		d.Title, a = tidy(d.Title, 60)
		d.Subtitle, b = tidy(d.Subtitle, 80)
		switch {
		case !a || !b || d.Title == "":
			return errors.New("Each dashboard needs a title of up to 60 characters, and a subtitle of up to 80.")
		case !pageRE.MatchString(d.Page) || slices.Contains(reserved, d.Page) || strings.HasPrefix(d.Page, "admin-") || strings.HasPrefix(d.Page, "comment-"):
			return fmt.Errorf("“%s” can’t be used as a page name.", d.Page)
		case pages[d.Page]:
			return fmt.Errorf("Two dashboards use the page name “%s”.", d.Page)
		case !idRE.MatchString(d.ID) || ids[d.ID]:
			return errors.New("A dashboard has an invalid internal ID.")
		case !slices.Contains([]string{"30", "60", "120", "300"}, d.Refresh) || !slices.Contains([]string{"0", "2", "5"}, d.Hold):
			return errors.New("The refresh or alert time isn’t one of the choices.")
		case len(d.Items) > 5000 || len(d.Types) > 200:
			return errors.New("A dashboard can have up to 5,000 sensors and 200 types.")
		}
		pages[d.Page], ids[d.ID] = true, true
		if d.Items == nil {
			d.Items = []Item{}
		}
		if d.Types == nil {
			d.Types = []SensorType{}
		}
		known := slices.Clone(sections)
		if len(d.Sections) > 60 {
			return errors.New("A dashboard can have up to 60 sections.")
		}
		if len(d.Tiles) > 100 {
			return errors.New("The arrangement of the tiles isn’t valid.")
		}
		for key, s := range d.Tiles {
			if !idRE.MatchString(key) || s[0] < 0 || s[1] < 0 || s[1] > 20000 || s[2] < 1 || s[0]+s[2] > 48 || s[3] < 1 || s[3] > 1000 {
				return errors.New("The arrangement of the tiles isn’t valid.")
			}
		}
		for name, at := range d.Spots {
			if (name != "mw" && name != "net") || len(at) > 2000 {
				return errors.New("The arrangement of a map isn’t valid.")
			}
			for point, p := range at {
				if len(point) > 480 || p[0] < 0 || p[0] > 760 || p[1] < 0 || p[1] > 345 {
					return errors.New("The arrangement of a map isn’t valid.")
				}
			}
		}
		seen := map[string]bool{}
		for k := range d.Sections {
			s := &d.Sections[k]
			var ok bool
			if s.Label, ok = tidy(s.Label, 40); !ok || s.Label == "" || !idRE.MatchString(s.Key) || seen[s.Key] || !slices.Contains([]string{"", "grid", "list"}, s.Layout) {
				return errors.New("A section has an invalid name.")
			}
			for _, q := range s.Quiet {
				if len(s.Quiet) > 4 || !slices.Contains([]string{"down", "warn", "unusual", "pause"}, q) {
					return errors.New("A section has a highlight that isn’t one of the choices.")
				}
			}
			seen[s.Key] = true
			known = append(known, s.Key)
		}
		uids := map[string]bool{}
		for k := range d.Items {
			it := &d.Items[k]
			var p, n, h, v bool
			it.Place, p = tidy(it.Place, 120)
			it.Label, n = tidy(it.Label, 120)
			it.Host, h = tidy(it.Host, 253)
			it.Server, v = tidy(it.Server, 120)
			s := len(it.Sites) == 0 || len(it.Sites) == 2
			for n := range it.Sites {
				var ok bool
				it.Sites[n], ok = tidy(it.Sites[n], 120)
				s = s && ok
			}
			if !s || !p || !n || !h || !v || (it.Server != "" && slices.Contains([]string{"mw", "net", "wan", "dc", "dns"}, it.Section)) || (it.Place == "" && slices.Contains([]string{"mw", "net", "dc", "dns"}, it.Section)) || it.Label == "" || it.ID < 1 || !idRE.MatchString(it.UID) || uids[it.UID] || !slices.Contains(known, it.Section) || len(it.Type) > 60 || !slices.Contains([]string{"", "A", "B"}, it.End) {
				return fmt.Errorf("The sensor “%s” (ID %d) on %s isn’t valid.", it.Label, it.ID, d.Title)
			}
			uids[it.UID] = true
		}
		for k := range d.Types {
			t := &d.Types[k]
			var ok bool
			if t.Label, ok = tidy(t.Label, 60); !ok || t.Key == "" || len(t.Key) > 60 {
				return errors.New("A sensor type has an invalid name.")
			}
		}
	}
	return nil
}
