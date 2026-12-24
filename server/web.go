package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"
	"time"
)

// Web is the HTTPS listener. It can move to another port without a restart.
type Web struct {
	mu      sync.Mutex
	handler http.Handler
	tls     *tls.Config
	port    int
	srv     *http.Server
}

type quiet struct{}

// Browsers that don't trust the certificate yet make a log line per visit.
func (quiet) Write(b []byte) (int, error) { return len(b), nil }

func (w *Web) open(port int) (*http.Server, error) {
	l, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		return nil, fmt.Errorf("Port %d is in use by another program, or not allowed.", port)
	}
	s := &http.Server{
		Handler: w.handler, TLSConfig: w.tls.Clone(), ErrorLog: log.New(quiet{}, "", 0),
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 120 * time.Second, IdleTimeout: 2 * time.Minute,
	}
	go func() {
		if err := s.ServeTLS(l, "", ""); !errors.Is(err, http.ErrServerClosed) {
			log.Printf("web: %v", err)
		}
	}()
	return s, nil
}

func (w *Web) Start(port int) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	s, err := w.open(port)
	if err == nil {
		w.srv, w.port = s, port
	}
	return err
}

// Move opens the new port first. If that or saving fails, nothing changes.
func (w *Web) Move(port int, save func() error) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if port == w.port {
		return nil
	}
	s, err := w.open(port)
	if err != nil {
		return err
	}
	if err := save(); err != nil {
		s.Close()
		return err
	}
	old := w.srv
	w.srv, w.port = s, port
	go func() { // lets the answer to this very request get out
		ctx, stop := context.WithTimeout(context.Background(), 20*time.Second)
		defer stop()
		if old.Shutdown(ctx) != nil {
			old.Close()
		}
	}()
	return nil
}

func (w *Web) Stop() {
	w.mu.Lock()
	defer w.mu.Unlock()
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if w.srv != nil && w.srv.Shutdown(ctx) != nil {
		w.srv.Close()
	}
}
