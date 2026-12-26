package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/term"
)

// check asks for the PRTG address and key, tries everything the dashboards
// need, and writes a report. Nothing is saved except the report, which has no
// key and no server address in it.
func check() {
	in := bufio.NewReader(os.Stdin)
	ask := func(q, def string) string {
		if def != "" {
			q += " [" + def + "]"
		}
		fmt.Print(q + ": ")
		s, err := in.ReadString('\n')
		if s = strings.TrimSpace(s); s == "" {
			if err != nil {
				os.Exit(1)
			}
			return def
		}
		return s
	}
	fmt.Printf("PRTG Dashboards %s: connection check\n", version)
	fmt.Println("Only reads from PRTG. Your API key is not saved, shown or put in the report.")
	fmt.Println()
	c := PRTGConn{}
	for c.Host == "" {
		c.Host = ask("PRTG server name or IP address", "")
		if strings.ContainsAny(c.Host, "/:@ ") {
			fmt.Println("Only the name or address, without https:// or a port.")
			c.Host = ""
		}
	}
	c.HTTPS = !strings.HasPrefix(strings.ToLower(ask("Does PRTG use HTTPS? (y/n)", "y")), "n")
	def := "443"
	if !c.HTTPS {
		def = "80"
	}
	for c.Port < 1 || c.Port > 65535 {
		c.Port, _ = strconv.Atoi(ask("Port", def))
	}
	key := ""
	for key == "" {
		fmt.Print("API key (nothing shows while you type or paste): ")
		if term.IsTerminal(int(os.Stdin.Fd())) {
			b, err := term.ReadPassword(int(os.Stdin.Fd()))
			fmt.Println()
			if err != nil {
				os.Exit(1)
			}
			key = strings.TrimSpace(string(b))
		} else {
			key = ask("", "")
		}
	}
	if !c.HTTPS {
		fmt.Println("Note: without HTTPS the key crosses the network unencrypted.")
	}
	var report strings.Builder
	out := io.MultiWriter(os.Stdout, &report)
	fmt.Fprintf(out, "\nPRTG Dashboards %s connection check, %s\n\n", version, time.Now().Format("2006-01-02 15:04 MST"))
	pin := ""
	trust := func(u *untrustedCert) bool {
		if u.Fingerprint == pin {
			return true
		}
		fmt.Printf("\n%s\nIt expires %s. SHA-256 fingerprint:\n  %s\nThis is normal if PRTG uses its own built-in certificate. The key has not been sent yet.\n", u.Error(), u.Expires.Format(time.DateOnly), u.Fingerprint)
		yes := strings.HasPrefix(strings.ToLower(ask("Trust this certificate? (y/n)", "n")), "y")
		if yes {
			pin = u.Fingerprint
		}
		return yes
	}
	err := inspect(context.Background(), c, key, out, trust)
	if errors.Is(err, errRefused) {
		fmt.Println("\nPRTG refused the API key. Some older PRTG versions only take it in the web address, where PRTG may write it to its logs.")
		if strings.HasPrefix(strings.ToLower(ask("Try it that way? (y/n)", "n")), "y") {
			c.InURL = true
			err = inspect(context.Background(), c, key, out, trust)
		}
	}
	if err != nil {
		fmt.Fprintln(out, "\nFAILED: "+err.Error())
	}
	// Belt and braces: neither may appear even if PRTG echoed them.
	text := strings.NewReplacer(key, "(key)", c.Host, "(server)").Replace(report.String())
	name := "prtg-check-report.txt"
	if p := saveReport(reportDirs(), name, strings.ReplaceAll(text, "\n", "\r\n")); p != "" {
		fmt.Println("\nThe report is saved here: " + p)
	} else {
		fmt.Println("\nThe report couldn’t be saved. Copy the text above instead.")
	}
	ask("Press Enter to close", " ")
}

// saveReport uses the first folder it may write to.
func saveReport(dirs []string, name, text string) string {
	for _, d := range dirs {
		p := filepath.Join(d, name)
		if os.WriteFile(p, []byte(text), 0o600) == nil {
			return p
		}
	}
	return ""
}

func inspect(ctx context.Context, c PRTGConn, key string, out io.Writer, trust func(*untrustedCert) bool) error {
	p := newPRTG(c, key)
	t0 := time.Now()
	got, err := p.Sensors(ctx)
	var u *untrustedCert
	if errors.As(err, &u) {
		if !trust(u) {
			return errors.New("The certificate was not trusted, so the check stopped.")
		}
		c.Pin = u.Fingerprint
		p = newPRTG(c, key)
		t0 = time.Now()
		got, err = p.Sensors(ctx)
	}
	if err != nil {
		return err
	}
	how := "in the request header"
	if c.InURL {
		how = "in the address (as you chose)"
	}
	fmt.Fprintf(out, "Connected. %d sensors in %d ms. PRTG version %s.\nHTTPS: %v, certificate pinned: %v, key sent %s.\n", len(got), time.Since(t0).Milliseconds(), p.Version(ctx), c.HTTPS, c.Pin != "", how)
	n := Totals{}
	for _, r := range got {
		n[r.Status]++
	}
	fmt.Fprintf(out, "Up %d, down %d, warning %d, unusual %d, acknowledged %d, paused %d.\n", n[Up], n[Down], n[Warn], n[Unusual], n[Ack], n[Pause])

	d, err := starting()
	if err != nil {
		return err
	}
	missing := 0
	fmt.Fprintf(out, "\nYour sensor lists: %d entries. IDs that PRTG doesn’t have, or this key can’t see:\n", len(d.Items))
	for _, i := range d.Items {
		if got[i.ID] == nil {
			missing++
			fmt.Fprintf(out, "  %d  %s, %s (%s)\n", i.ID, i.Label, i.Place, i.Section)
		}
	}
	if missing == 0 {
		fmt.Fprintln(out, "  none, all were found")
	}
	fmt.Fprintln(out, "\nIDs used more than once in one section, and what PRTG calls them:")
	type at struct {
		s  string
		id int
	}
	used := map[at][]string{}
	for _, i := range d.Items {
		if i.Section == "net" {
			continue // one sensor can watch several links of the Network Map
		}
		k := at{i.Section, i.ID}
		used[k] = append(used[k], i.Label+", "+i.Place)
	}
	for _, i := range d.Items {
		k := at{i.Section, i.ID}
		if l := used[k]; len(l) > 1 {
			delete(used, k)
			fmt.Fprintf(out, "  %d  %s\n      PRTG: %s\n", i.ID, strings.Join(l, " | "), call(got[i.ID]))
		}
	}
	fmt.Fprintln(out, "\nDNS sensors:")
	for _, i := range d.Items {
		if i.Type != "dns" {
			continue
		}
		fmt.Fprintf(out, "  %d  %s\n", i.ID, call(got[i.ID]))
		if r := got[i.ID]; r != nil {
			fmt.Fprintf(out, "      message: %s\n", r.Message)
		}
		for _, name := range []string{"domain", "dnsname", "domainname", "query", "host"} {
			if v := p.Property(ctx, i.ID, name); v != "" {
				fmt.Fprintf(out, "      setting “%s”: %s\n", name, v)
			}
		}
	}
	fmt.Fprintln(out, "\nHistory (one sensor of each kind, last 24 hours):")
	kinds := map[string]Item{}
	for _, i := range d.Items {
		k := i.Section
		if i.Type == "dns" {
			k = "dns"
		} else if i.Section == "wan" {
			k += "/" + i.Type
		}
		if _, ok := kinds[k]; !ok && got[i.ID] != nil && slices.Contains([]string{"wan/traffic", "wan/ping", "ups", "dns"}, k) {
			kinds[k] = i
		}
	}
	for _, k := range slices.Sorted(maps.Keys(kinds)) { // at most four: PRTG allows five a minute
		i := kinds[k]
		h, err := p.History(ctx, i.ID, time.Now())
		fmt.Fprintf(out, "  %s %d  %s\n", k, i.ID, call(got[i.ID]))
		if err != nil {
			fmt.Fprintf(out, "      %v\n", err)
			continue
		}
		if len(h) == 0 {
			fmt.Fprintln(out, "      no readings")
		}
		for _, ch := range h {
			l := ch.Points[len(ch.Points)-1]
			fmt.Fprintf(out, "      %s: %d readings, latest %g at %s\n", ch.Name, len(ch.Points), l[1], time.Unix(int64(l[0]), 0).Format("15:04"))
		}
	}
	return nil
}

func call(r *Reading) string {
	if r == nil {
		return "not found"
	}
	return fmt.Sprintf("%s on %s, type %s, %s, value %s", r.Name, r.Device, r.Type, r.Status, r.Value)
}
