package main

import (
	"context"
	"crypto/sha1"
	"crypto/tls"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const (
	serviceName = "PRTGDashboards"
	displayName = "PRTG Dashboards"
	// A built-in account with few rights and no password. Unlike an account of
	// the service's own (NT SERVICE\...), it may always start services, so a
	// domain policy for "Log on as a service" can't stop it. The settings folder
	// is open to the service's own identity only, not to all of LocalService.
	serviceAccount = `NT AUTHORITY\LocalService`
)

/* Running as the service. */

type service struct{}

func asService() bool {
	if len(os.Args) != 2 || os.Args[1] != "service" { // how setup registers it
		return false
	}
	if err := svc.Run(serviceName, service{}); err != nil {
		fmt.Println("Only Windows can start the service. Use “run” to start the app in this window.")
	}
	return true
}

func (service) Execute(_ []string, requests <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending, WaitHint: 30000}
	dir := dataDir()
	if f, err := openLog(dir); err == nil {
		log.SetOutput(f)
		defer f.Close()
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	up, done := make(chan struct{}), make(chan error, 1)
	go func() { done <- serve(ctx, dir, 443, func() { close(up) }) }()
	for {
		select {
		case <-up:
			up = nil
			status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
		case err := <-done:
			log.Printf("stopped: %v", err)
			return true, 1
		case r := <-requests:
			switch r.Cmd {
			case svc.Interrogate:
				status <- r.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending, WaitHint: 10000}
				stop()
				select {
				case <-done:
				case <-time.After(8 * time.Second):
				}
				return false, 0
			}
		}
	}
}

// openLog keeps the log and one older one, so it can't fill the disk.
func openLog(dir string) (*os.File, error) {
	p := filepath.Join(dir, "app.log")
	if i, err := os.Stat(p); err == nil && i.Size() > 5<<20 {
		os.Rename(p, p+".old")
	}
	return os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
}

/* Commands for the installer and the Start menu. */

func manage(cmd, dir string, port int) error {
	switch cmd {
	case "suggest-port":
		fmt.Print(suggestPort(dir))
		return nil
	case "check-port":
		return errors.Join(trustedFolder(dir), portFree(dir, port))
	case "open":
		return openAdmin(dir)
	case "setup":
		return setup(dir, port)
	case "stop":
		return stopService()
	case "remove":
		return remove(dir)
	case "restore-certificate", "reset-password":
		return recoverAccess(cmd, dir)
	}
	return errors.New("Use “check” to test the connection to PRTG, or “run” to start the server without the service.")
}

func portFile(dir string) string { return filepath.Join(dir, "port.txt") }

// notePort keeps the port where the Start menu shortcut can read it. The
// settings themselves are only readable by administrators.
func notePort(dir string, port int) {
	if f, err := os.OpenFile(portFile(dir), os.O_WRONLY|os.O_TRUNC, 0); err == nil {
		fmt.Fprint(f, port)
		f.Close()
	}
}

// notedPort is the port the service last used, or 0. Everyone may read it: the
// Start menu shortcut runs without administrator rights, so it can't open
// anything else in the folder, not even to check who made it.
func notedPort(dir string) int {
	b, _ := os.ReadFile(portFile(dir))
	n, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	if n < 1 || n > 65535 {
		return 0
	}
	return n
}

func savedPort(dir string) int {
	if trustedFolder(dir) != nil {
		return 0
	}
	n := notedPort(dir)
	if n == 0 { // from trying the app before installing it
		if _, err := os.Stat(filepath.Join(dir, "settings.json")); err == nil {
			if s, err := openStore(dir, 443); err == nil {
				n = s.Get().Port
			}
		}
	}
	return n
}

func canListen(port int) bool {
	l, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		return false
	}
	l.Close()
	// Windows can let two programs share a port, so also see if anyone answers.
	c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 500*time.Millisecond)
	if err == nil {
		c.Close()
	}
	return err != nil
}

func suggestPort(dir string) int {
	if n := savedPort(dir); n > 0 {
		return n
	}
	for _, n := range []int{443, 8443, 9443, 10443} {
		if canListen(n) {
			return n
		}
	}
	return 443
}

func portFree(dir string, port int) error {
	if port < 1 || port > 65535 {
		return errors.New("The port must be from 1 to 65535.")
	}
	if port == savedPort(dir) && running() {
		return nil // it is this app
	}
	if !canListen(port) {
		return fmt.Errorf("Port %d is used by another program on this computer. Choose a different one.", port)
	}
	return nil
}

func adminAddress(dir string) string {
	n := notedPort(dir)
	if n == 0 {
		n = 443
	}
	return fmt.Sprintf("https://localhost:%d/admin", n)
}

func openAdmin(dir string) error {
	u, _ := windows.UTF16PtrFromString(adminAddress(dir))
	verb, _ := windows.UTF16PtrFromString("open")
	return windows.ShellExecute(0, verb, u, nil, nil, windows.SW_SHOWNORMAL)
}

func withService(f func(*mgr.Mgr, *mgr.Service) error) error {
	m, err := mgr.Connect()
	if err != nil {
		return errors.New("This needs administrator rights.")
	}
	defer m.Disconnect()
	s, err := m.OpenService(serviceName)
	if err != nil {
		if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
			return f(m, nil)
		}
		return err
	}
	defer s.Close()
	return f(m, s)
}

func running() (yes bool) {
	// Asks only to look, which doesn't need administrator rights.
	m, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		return false
	}
	defer windows.CloseServiceHandle(m)
	n, _ := windows.UTF16PtrFromString(serviceName)
	h, err := windows.OpenService(m, n, windows.SERVICE_QUERY_STATUS)
	if err != nil {
		return false
	}
	defer windows.CloseServiceHandle(h)
	var st windows.SERVICE_STATUS
	return windows.QueryServiceStatus(h, &st) == nil && st.CurrentState == windows.SERVICE_RUNNING
}

func halt(s *mgr.Service) error {
	st, err := s.Query()
	if err != nil || st.State == svc.Stopped {
		return err
	}
	if _, err := s.Control(svc.Stop); err != nil && !errors.Is(err, windows.ERROR_SERVICE_NOT_ACTIVE) {
		return err
	}
	for range 150 {
		if st, err = s.Query(); err != nil || st.State == svc.Stopped {
			return err
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("The service didn’t stop.")
}

func stopService() error {
	return withService(func(_ *mgr.Mgr, s *mgr.Service) error {
		if s == nil {
			return nil
		}
		return halt(s)
	})
}

// startAndWait returns once a page really opens, or says why it doesn't.
func startAndWait(s *mgr.Service, dir string, port int) error {
	began := time.Now()
	if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return whyNot(err)
	}
	c := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}} // only asks this computer if the page is up
	for range 60 {
		if r, err := c.Get(fmt.Sprintf("https://localhost:%d/api/session", port)); err == nil {
			r.Body.Close()
			if r.StatusCode == http.StatusOK {
				return nil
			}
		}
		if st, err := s.Query(); err == nil && st.State == svc.Stopped {
			return fmt.Errorf("The service started but stopped again. %s", lastWords(dir, began, st.Win32ExitCode))
		}
		time.Sleep(500 * time.Millisecond)
	}
	return fmt.Errorf("The service started but its page doesn’t open. The log is %s.", filepath.Join(dir, "app.log"))
}

// whyNot says in plain words why Windows didn't start the service.
func whyNot(err error) error {
	switch {
	case errors.Is(err, windows.ERROR_SERVICE_LOGON_FAILED):
		return fmt.Errorf("Windows didn’t let the service sign in as %s. A security policy on this computer probably lists it under “Deny log on as a service”. The reason is in Event Viewer, under Windows Logs > System, from Service Control Manager.", serviceAccount)
	case errors.Is(err, windows.ERROR_ACCESS_DENIED), errors.Is(err, windows.ERROR_VIRUS_INFECTED), errors.Is(err, windows.ERROR_ACCESS_DISABLED_BY_POLICY):
		exe, _ := os.Executable()
		return fmt.Errorf("Windows or security software on this computer blocked the service (%w). If you use antivirus or EDR software, allow %s in it.", err, exe)
	}
	return fmt.Errorf("The service couldn’t start: %w", err)
}

// lastWords is the end of the log, if this start wrote any.
func lastWords(dir string, since time.Time, code uint32) string {
	p := filepath.Join(dir, "app.log")
	if i, err := os.Stat(p); err == nil && !i.ModTime().Before(since.Add(-time.Second)) {
		if b, err := os.ReadFile(p); err == nil {
			l := strings.Split(strings.TrimSpace(string(b)), "\n")
			return "The last line of " + p + " is: " + l[len(l)-1]
		}
	}
	return fmt.Sprintf("It wrote nothing to its log, so security software may have stopped it. Windows error %d.", code)
}

// serviceSID is how Windows derives the identity of a service account.
func serviceSID(name string) string {
	h := sha1.New()
	for _, u := range utf16.Encode([]rune(strings.ToUpper(name))) {
		binary.Write(h, binary.LittleEndian, u)
	}
	b, s := h.Sum(nil), "S-1-5-80"
	for i := 0; i < 20; i += 4 {
		s += fmt.Sprintf("-%d", binary.LittleEndian.Uint32(b[i:]))
	}
	return s
}

func protectPath(p, sddl string) error {
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return err
	}
	acl, _, err := sd.DACL()
	if err != nil {
		return err
	}
	return windows.SetNamedSecurityInfo(p, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, acl, nil)
}

func tool(name string, args ...string) error {
	c := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", name), args...)
	if out, err := c.CombinedOutput(); err != nil {
		return fmt.Errorf("%s: %w: %s", name, err, strings.TrimSpace(string(out)))
	}
	return nil
}

const firewallRule = "PRTG Dashboards"

// setup installs or upgrades the service. The installer has copied the files.
func setup(dir string, port int) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return withService(func(m *mgr.Mgr, s *mgr.Service) error {
		if s != nil {
			if err := halt(s); err != nil {
				return err
			}
		}
		if port == 0 {
			port = suggestPort(dir)
		}
		if err := portFree(dir, port); err != nil {
			return err
		}
		if err := claimFolder(dir); err != nil {
			return err
		}
		setSecretDir(dir)
		st, err := openStore(dir, port)
		if err != nil {
			return err
		}
		if st.Get().Port != port {
			if err := st.Change(func(c *Config) error { c.Port = port; return nil }); err != nil {
				return err
			}
		}
		// Windows will trust this root certificate, so it must be one the app made.
		if c := st.Get().Certs; c.RootPEM != "" && (!ownRoot(c) || !covers(c, mainIP())) {
			forgetRoot(c.RootPEM)
			fmt.Println("Note: the certificate didn't fit this computer's name or address, so a new one was made. Other computers have to trust the new root certificate.")
			if err := st.Change(func(c *Config) error {
				c.Certs.RootPEM, c.Certs.RootKey, c.Certs.LeafPEM, c.Certs.LeafKey = "", "", "", ""
				return nil
			}); err != nil {
				return err
			}
		}
		if _, err := newCertKeeper(st); err != nil { // so there is a root certificate to trust
			return fmt.Errorf("certificate: %w", err)
		}
		if err := os.WriteFile(portFile(dir), []byte(strconv.Itoa(port)), 0o600); err != nil {
			return err
		}
		// Users may pass through the folder to port.txt, but not list or open anything else.
		if err := protectPath(dir, folderACL()+"(A;;0x100020;;;BU)"); err != nil {
			return fmt.Errorf("The settings folder couldn’t be protected: %w", err)
		}
		if err := protectPath(portFile(dir), strings.ReplaceAll(folderACL(), "OICI", "")+"(A;;FR;;;BU)"); err != nil {
			return err
		}
		conf := mgr.Config{
			ServiceType: windows.SERVICE_WIN32_OWN_PROCESS, StartType: mgr.StartAutomatic, ErrorControl: mgr.ErrorNormal,
			DisplayName: displayName, Description: "Shows PRTG sensors on web dashboards.",
			ServiceStartName: serviceAccount, BinaryPathName: `"` + exe + `" service`,
		}
		if s == nil {
			if s, err = m.CreateService(serviceName, exe, conf, "service"); err != nil {
				return fmt.Errorf("The service couldn’t be created: %w", err)
			}
			defer s.Close()
		} else if err := reconfigure(s, conf); err != nil {
			return fmt.Errorf("The service couldn’t be updated: %w", err)
		}
		// Gives the service its own identity inside LocalService, for the folder.
		sid := uint32(windows.SERVICE_SID_TYPE_UNRESTRICTED)
		if err := windows.ChangeServiceConfig2(s.Handle, windows.SERVICE_CONFIG_SERVICE_SID_INFO, (*byte)(unsafe.Pointer(&sid))); err != nil {
			fmt.Println("Note: the service has no identity of its own, so it may not be able to open its settings:", err)
		}
		again := mgr.RecoveryAction{Type: mgr.ServiceRestart, Delay: 10 * time.Second}
		if err := errors.Join(s.SetRecoveryActions([]mgr.RecoveryAction{again, again, {Type: mgr.ServiceRestart, Delay: time.Minute}}, 86400), s.SetRecoveryActionsOnNonCrashFailures(true)); err != nil {
			fmt.Println("Note: restarting after a failure isn't set up:", err)
		}
		// The rule is for the program, so changing the port later needs no new rule.
		tool("netsh.exe", "advfirewall", "firewall", "delete", "rule", "name="+firewallRule)
		if err := tool("netsh.exe", "advfirewall", "firewall", "add", "rule", "name="+firewallRule, "dir=in", "action=allow", "protocol=TCP", "program="+exe, "profile=domain,private"); err != nil {
			fmt.Println("Note: the Windows Firewall rule wasn't added:", err)
		}
		if err := trustRoot(dir, st.Get().Certs.RootPEM); err != nil {
			fmt.Println("Note: browsers on this computer will show a certificate warning:", err)
		}
		if err := startAndWait(s, dir, port); err != nil {
			return err
		}
		fmt.Printf("Running on https://localhost:%d\n", port)
		return nil
	})
}

// reconfigure also moves a service from version 0.0.13 to the new account. The
// empty password is needed: leaving it out means "keep the old one".
func reconfigure(s *mgr.Service, c mgr.Config) error {
	path, err := windows.UTF16PtrFromString(c.BinaryPathName)
	if err != nil {
		return err
	}
	user, _ := windows.UTF16PtrFromString(c.ServiceStartName)
	name, _ := windows.UTF16PtrFromString(c.DisplayName)
	none, _ := windows.UTF16PtrFromString("")
	return windows.ChangeServiceConfig(s.Handle, c.ServiceType, c.StartType, c.ErrorControl, path, nil, nil, nil, user, none, name)
}

// forgetRoot makes Windows stop trusting a root certificate.
func forgetRoot(pemText string) {
	if root, err := parse(pemText); err == nil {
		tool("certutil.exe", "-delstore", "Root", fmt.Sprintf("%x", sha1.Sum(root.Raw)))
	}
}

func trustRoot(dir, pemText string) error {
	f, err := os.CreateTemp(dir, "root-*.crt") // in the protected folder, so nobody can swap it
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = io.WriteString(f, pemText)
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return tool("certutil.exe", "-f", "-addstore", "Root", f.Name())
}

func remove(dir string) error {
	return withService(func(_ *mgr.Mgr, s *mgr.Service) error {
		if s != nil {
			if err := halt(s); err != nil {
				return err
			}
			if err := s.Delete(); err != nil {
				return err
			}
		}
		tool("netsh.exe", "advfirewall", "firewall", "delete", "rule", "name="+firewallRule)
		if _, err := os.Stat(filepath.Join(dir, "settings.json")); err == nil && trustedFolder(dir) == nil {
			if st, err := openStore(dir, 443); err == nil && strings.HasPrefix(rootName(st.Get().Certs), rootPrefix) {
				forgetRoot(st.Get().Certs.RootPEM)
			}
		}
		return nil
	})
}

/* Getting back in: from the Start menu, on this computer, by an administrator. */

func recoverAccess(cmd, dir string) error {
	if !windows.GetCurrentProcessToken().IsElevated() {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		verb, _ := windows.UTF16PtrFromString("runas")
		file, _ := windows.UTF16PtrFromString(exe)
		args, _ := windows.UTF16PtrFromString(cmd)
		if windows.ShellExecute(0, verb, file, args, nil, windows.SW_SHOWNORMAL) != nil {
			return errors.New("This needs an administrator.")
		}
		return nil
	}
	what, ask := "The self-signed certificate is in use again.", "Stop using the uploaded certificate and go back to the self-signed one?"
	if cmd == "reset-password" {
		what, ask = "The admin password is cleared. Create a new one on the page that opens.", "Clear the admin password, so a new one can be created on this computer?"
	}
	fmt.Print(ask + " Dashboards and settings stay as they are. (y/n): ")
	var yes string
	if fmt.Scanln(&yes); !strings.HasPrefix(strings.ToLower(yes), "y") {
		return nil
	}
	err := repairSettings(cmd, dir)
	if err == nil {
		fmt.Println(what)
		openAdmin(dir)
	} else {
		fmt.Println(err)
	}
	fmt.Print("Press Enter to close.")
	fmt.Scanln()
	return nil
}

func repairSettings(cmd, dir string) error {
	return withService(func(_ *mgr.Mgr, s *mgr.Service) error {
		if s == nil {
			return errors.New("The PRTG Dashboards service isn’t installed.")
		}
		if err := trustedFolder(dir); err != nil {
			return err
		}
		if err := halt(s); err != nil { // the running service would overwrite the change
			return err
		}
		st, err := openStore(dir, 443)
		if err == nil {
			err = st.Change(func(c *Config) error {
				if cmd == "reset-password" {
					c.Password = ""
				} else {
					c.Certs.OwnPEM, c.Certs.OwnKey, c.Certs.OwnFile = "", "", ""
				}
				return nil
			})
		}
		port := 443
		if st != nil {
			port = st.Get().Port
		}
		return errors.Join(err, startAndWait(s, dir, port)) // start again whatever happened
	})
}
