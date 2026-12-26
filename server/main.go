// PRTG Dashboards: reads a PRTG server and shows its sensors on web dashboards.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"
)

func dataDir() string {
	if d := os.Getenv("ProgramData"); d != "" {
		return filepath.Join(d, "PRTG Dashboards")
	}
	return "data"
}

func newApp(dir string, port int) (*App, error) {
	st, err := openStore(dir, port)
	if err != nil {
		return nil, err
	}
	ck, err := newCertKeeper(st)
	if err != nil {
		return nil, fmt.Errorf("certificate: %w", err)
	}
	a := &App{store: st, live: newLive(st), certs: ck, sessions: map[[32]byte]time.Time{}, fails: map[string]*failures{}}
	a.web = &Web{handler: a.Handler(), tls: ck.TLS()}
	return a, nil
}

// serve runs the app until ctx ends. It calls ready once pages can be opened.
func serve(ctx context.Context, dir string, port int, ready func()) error {
	setSecretDir(dir)
	a, err := newApp(dir, port)
	if err != nil {
		return err
	}
	a.live.Reconnect()
	if err := a.web.Start(a.store.Get().Port); err != nil {
		return err
	}
	go a.live.Run(ctx)
	go a.certs.Run(ctx)
	log.Printf("PRTG Dashboards %s on https://localhost:%d", version, a.store.Get().Port)
	ready()
	<-ctx.Done()
	a.web.Stop()
	return nil
}

func main() {
	if asService() {
		return
	}
	if len(os.Args) < 2 || os.Args[1] == "check" { // also what double-clicking does
		check()
		return
	}
	f := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	dir := f.String("data", dataDir(), "folder for settings")
	port := f.Int("port", 0, "HTTPS port")
	f.Parse(os.Args[2:])
	var err error
	if os.Args[1] == "run" {
		if *port == 0 {
			*port = 443
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
		defer stop()
		err = serve(ctx, *dir, *port, func() {})
	} else {
		err = manage(os.Args[1], *dir, *port)
	}
	if err != nil {
		// The installer shows this text, and garbles curly quotes.
		fmt.Println(strings.NewReplacer("’", "'", "“", `"`, "”", `"`).Replace(err.Error()))
		os.Exit(1)
	}
}
