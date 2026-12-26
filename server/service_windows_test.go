package main

import (
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

// Windows' own TrustedInstaller service has a well-known SID to compare with.
func TestServiceSID(t *testing.T) {
	want(t, "SID", serviceSID("TrustedInstaller"), "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464")
}

func TestAdminAddressHasThePort(t *testing.T) {
	dir := t.TempDir()
	want(t, "no port noted", adminAddress(dir), "https://localhost:443/admin")
	os.WriteFile(portFile(dir), []byte("8443"), 0o600)
	want(t, "chosen port", adminAddress(dir), "https://localhost:8443/admin")
	// As for a user who isn't an administrator: the folder can't be checked, only port.txt read.
	gone := filepath.Join(dir, "x")
	os.Mkdir(gone, 0o700)
	os.WriteFile(portFile(gone), []byte("9443"), 0o600)
	if err := protectPath(gone, "D:PAI(A;;0x100020;;;WD)"); err != nil {
		t.Fatal(err)
	}
	if err := protectPath(portFile(gone), "D:PAI(A;;FR;;;WD)"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { protectPath(gone, "D:PAI(A;OICI;FA;;;WD)"); protectPath(portFile(gone), "D:PAI(A;;FA;;;WD)") })
	t.Logf("folder check: %v", trustedFolder(gone))
	want(t, "port without folder access", adminAddress(gone), "https://localhost:9443/admin")
}

func TestClaimFolder(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "s")
	want(t, "no folder yet", trustedFolder(dir) == nil, true)
	for range 2 { // new, then existing
		if err := claimFolder(dir); err != nil {
			t.Fatal(err)
		}
		os.WriteFile(filepath.Join(dir, "settings.json"), []byte("{}"), 0o600)
	}
	users, _ := windows.CreateWellKnownSid(windows.WinBuiltinUsersSid)
	want(t, "a user's folder", madeByUs(users, true), false)
	ls, _ := windows.CreateWellKnownSid(windows.WinLocalServiceSid)
	want(t, "a folder by another service", madeByUs(ls, true), false)
	want(t, "a file by this service", madeByUs(ls, false), true)
	// A second name for a file means someone else may hold on to it.
	if os.Link(filepath.Join(dir, "settings.json"), filepath.Join(dir, "other")) == nil {
		want(t, "hard link refused", claimFolder(dir) != nil, true)
	}
}
