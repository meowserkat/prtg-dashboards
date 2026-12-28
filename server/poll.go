package main

import (
	"context"
	"errors"
	"maps"
	"strconv"
	"sync"
	"time"
)

// Live reads PRTG once for all dashboards and all screens.
type Live struct {
	store *Store

	mu       sync.RWMutex
	client   *PRTG
	readings map[int]*Reading
	checked  time.Time // last good answer
	problem  string    // why the latest check failed, or ""
	since    map[int]mark

	next  time.Time     // when PRTG is asked again
	asked time.Time     // when it was last asked
	round chan struct{} // closed when the running or next check ends

	poke chan struct{}
	hist historyCache
}
type mark struct {
	s  Status
	at int64
}

func newLive(s *Store) *Live {
	l := &Live{store: s, since: map[int]mark{}, poke: make(chan struct{}, 1), round: make(chan struct{})}
	l.hist.live = l
	l.hist.entries = map[int]*histEntry{}
	return l
}

var errNotSetUp = errors.New("The PRTG server isn’t set up yet.")

// Reconnect drops the current connection and data after the settings change.
func (l *Live) Reconnect() {
	c := l.store.Get()
	var p *PRTG
	problem := errNotSetUp.Error()
	if c.PRTG.Host != "" && c.Key != "" {
		if key, err := unseal(c.Key); err != nil {
			problem = "The saved API key can’t be read on this computer. Enter it again."
		} else {
			p, problem = newPRTG(c.PRTG, string(key)), "Connecting to PRTG."
		}
	}
	l.mu.Lock()
	l.client, l.readings, l.checked, l.problem, l.since = p, nil, time.Time{}, problem, map[int]mark{}
	l.mu.Unlock()
	l.hist.clear()
	select {
	case l.poke <- struct{}{}:
	default:
	}
}

func (l *Live) every() time.Duration {
	best := 300
	for _, d := range l.store.Get().Dashboards {
		if n, err := strconv.Atoi(d.Refresh); err == nil && n < best {
			best = n
		}
	}
	return time.Duration(max(best, 30)) * time.Second
}

func (l *Live) Run(ctx context.Context) {
	for {
		l.check(ctx)
		wait := l.every()
		l.mu.Lock()
		if l.client != nil && l.problem != "" {
			wait = 15 * time.Second // notice sooner when PRTG is back
		}
		l.next = time.Now().Add(wait)
		close(l.round)
		l.round = make(chan struct{})
		l.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-l.poke:
		case <-time.After(wait):
		}
	}
}

func (l *Live) check(ctx context.Context) {
	l.mu.Lock()
	p := l.client
	l.asked = time.Now()
	l.mu.Unlock()
	if p == nil {
		return
	}
	got, err := p.Sensors(ctx)
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.client != p { // the settings changed meanwhile
		return
	}
	if err != nil {
		l.problem = err.Error() // keep the last readings; the page shows how old they are
		return
	}
	first := l.readings == nil
	since := make(map[int]mark, len(got))
	for id, r := range got {
		m, known := l.since[id]
		if !known || m.s != r.Status {
			m = mark{s: r.Status}
			if !first {
				m.at = now.Unix()
			}
		}
		if r.Status == Down && r.downFor > 0 { // PRTG knows this one exactly
			m.at = now.Unix() - int64(r.downFor)
		}
		since[id], r.Since = m, m.at
	}
	l.readings, l.checked, l.problem, l.since = got, now, "", since
}

func (l *Live) NextIn() int {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return max(0, int(time.Until(l.next).Seconds()))
}

// Nudge asks PRTG again now, for someone pressing refresh, and waits for the
// answer. Anyone can press it, so it does nothing if PRTG was just asked.
func (l *Live) Nudge(ctx context.Context) {
	l.mu.Lock()
	if l.client == nil || time.Since(l.asked) < 10*time.Second {
		l.mu.Unlock()
		return
	}
	done := l.round
	l.mu.Unlock()
	select {
	case l.poke <- struct{}{}:
	default:
	}
	select {
	case <-done:
	case <-ctx.Done():
	case <-time.After(20 * time.Second):
	}
}

type Totals map[Status]int

type Board struct {
	Connected bool               `json:"connected"`
	Problem   string             `json:"problem,omitempty"`
	Checked   int64              `json:"checked"` // Unix seconds, 0 if never
	Readings  map[string]Reading `json:"readings"`
	All       Totals             `json:"all"`
}

// Board gives a dashboard its own sensors and the server-wide counts, nothing more.
func (l *Live) Board(items []Item) Board {
	l.mu.RLock()
	defer l.mu.RUnlock()
	b := Board{Connected: l.problem == "", Readings: map[string]Reading{}, All: Totals{Up: 0, Down: 0, Warn: 0, Ack: 0, Unusual: 0, Pause: 0}}
	if !b.Connected {
		b.Problem = "No connection to PRTG" // the details are for admins
	}
	if !l.checked.IsZero() {
		b.Checked = l.checked.Unix()
	}
	for _, r := range l.readings {
		b.All[r.Status]++
	}
	if l.readings == nil {
		return b
	}
	for _, it := range items {
		r, ok := l.readings[it.ID]
		if !ok {
			r = &Reading{ID: it.ID, Status: Warn, Message: "PRTG has no sensor with this ID"}
		}
		shown := *r
		shown.Parent = 0 // dashboards are open to everyone
		b.Readings[strconv.Itoa(it.ID)] = shown
	}
	return b
}

func (l *Live) State() (connected bool, problem string, checked time.Time, readings map[int]*Reading) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.problem == "", l.problem, l.checked, maps.Clone(l.readings)
}

// historyCache keeps within PRTG's limit of five history requests a minute,
// however many screens are open.
type historyCache struct {
	live    *Live
	mu      sync.Mutex
	entries map[int]*histEntry
	starts  []time.Time
}
type histEntry struct {
	at       time.Time
	channels []Channel
	err      error
	done     chan struct{}
}

const (
	histFresh = 30 * time.Minute
	histLimit = 5
)

var errBusy = errors.New("PRTG limits how often history can be read. It will appear in a minute.")

func (h *historyCache) clear() {
	h.mu.Lock()
	h.entries = map[int]*histEntry{}
	h.mu.Unlock()
}

func (h *historyCache) Get(ctx context.Context, id int) ([]Channel, error) {
	h.mu.Lock()
	e := h.entries[id]
	now := time.Now()
	life := histFresh
	if e != nil && e.err != nil {
		life = time.Minute
	}
	if e == nil || now.Sub(e.at) > life {
		recent := h.starts[:0]
		for _, t := range h.starts {
			if now.Sub(t) < 61*time.Second {
				recent = append(recent, t)
			}
		}
		h.starts = recent
		if len(recent) >= histLimit {
			h.mu.Unlock()
			if e != nil && e.err == nil {
				select {
				case <-e.done:
					return e.channels, nil // a little old beats nothing
				default:
				}
			}
			return nil, errBusy
		}
		h.live.mu.RLock()
		p := h.live.client
		h.live.mu.RUnlock()
		if p == nil {
			h.mu.Unlock()
			return nil, errNotSetUp
		}
		h.starts = append(h.starts, now)
		e = &histEntry{at: now, done: make(chan struct{})}
		h.entries[id] = e
		go func(e *histEntry) {
			ch, err := p.History(context.Background(), id, now)
			h.mu.Lock()
			e.channels, e.err = ch, err
			h.mu.Unlock()
			close(e.done)
		}(e)
	}
	h.mu.Unlock()
	select {
	case <-e.done:
		return e.channels, e.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
