package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Any user can create folders in ProgramData. So before setup believes a
// settings folder, it checks that an administrator, Windows or this app made it
// and everything in it.

func folderACL() string {
	return "D:PAI" + fmt.Sprintf("(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;%s)", serviceSID(serviceName)) // full, full, and modify for the service
}

// openItself opens a file or folder, never what a link points to. While it is
// open, nobody can swap it for another one.
func openItself(p string, access uint32) (windows.Handle, error) {
	n, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return 0, err
	}
	return windows.CreateFile(n, access, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
}

func madeByUs(owner *windows.SID, folder bool) bool {
	ours := []windows.WELL_KNOWN_SID_TYPE{windows.WinLocalSystemSid, windows.WinBuiltinAdministratorsSid}
	if !folder { // only the app's own service can write in the folder once it is protected
		ours = append(ours, windows.WinLocalServiceSid)
	}
	for _, k := range ours {
		if owner.IsWellKnown(k) {
			return true
		}
	}
	if owner.String() == serviceSID(serviceName) {
		return true
	}
	// The administrator running this, who may have tried the app before installing it.
	me, err := windows.GetCurrentProcessToken().GetTokenUser()
	return err == nil && owner.Equals(me.User.Sid)
}

func checkOwner(h windows.Handle, p string, folder bool) error {
	dir := p
	if !folder {
		dir = filepath.Dir(p)
	}
	var i windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &i); err != nil {
		return err
	}
	sd, err := windows.GetSecurityInfo(h, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return err
	}
	owner, _, err := sd.Owner()
	if err != nil {
		return err
	}
	link := i.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
	if isDir := i.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY != 0; !link && isDir == folder && (folder || i.NumberOfLinks == 1) && madeByUs(owner, folder) {
		return nil
	}
	who := owner.String()
	if name, domain, _, err := owner.LookupAccount(""); err == nil {
		who = domain + `\` + name
	}
	what := "was made by " + who + ", not by an administrator"
	if link || !folder && i.NumberOfLinks != 1 {
		what = "is a link to somewhere else"
	}
	return fmt.Errorf("%s %s, so its settings can’t be trusted. Delete or rename the folder %s, then run the installer again.", p, what, dir)
}

// trustedFolder only looks. A folder that doesn't exist yet is fine.
func trustedFolder(dir string) error {
	h, err := openItself(dir, windows.READ_CONTROL|windows.FILE_READ_ATTRIBUTES)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return checkOwner(h, dir, true)
}

// claimFolder creates or checks the settings folder and closes it to everyone
// but Windows, administrators and the service. Nothing in it is read before.
func claimFolder(dir string) error {
	sd, err := windows.SecurityDescriptorFromString("O:BA" + folderACL())
	if err != nil {
		return err
	}
	n, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return err
	}
	sa := windows.SecurityAttributes{SecurityDescriptor: sd}
	sa.Length = uint32(unsafe.Sizeof(sa))
	err = windows.CreateDirectory(n, &sa) // protected from the first moment
	if err != nil && !errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return fmt.Errorf("The settings folder couldn’t be created: %w", err)
	}
	made := err == nil
	h, err := openItself(dir, windows.READ_CONTROL|windows.WRITE_DAC|windows.WRITE_OWNER|windows.FILE_READ_ATTRIBUTES)
	if err != nil {
		return fmt.Errorf("The settings folder couldn’t be opened: %w", err)
	}
	defer windows.CloseHandle(h)
	if !made {
		if err := checkOwner(h, dir, true); err != nil {
			return err
		}
	}
	if err := protectPath(dir, folderACL()); err != nil {
		return fmt.Errorf("The settings folder couldn’t be protected: %w", err)
	}
	if err := own(h); err != nil {
		return fmt.Errorf("The settings folder couldn’t be protected: %w", err)
	}
	// Nobody else can add files now, so what is there can be checked.
	l, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, e := range l {
		if e.IsDir() { // never used
			continue
		}
		if err := claimFile(filepath.Join(dir, e.Name())); err != nil {
			return err
		}
	}
	return nil
}

// own makes administrators the owner, because an owner can always undo the protection.
func own(h windows.Handle) error {
	admins, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return err
	}
	return windows.SetSecurityInfo(h, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION, admins, nil, nil, nil)
}

func claimFile(p string) error {
	h, err := openItself(p, windows.READ_CONTROL|windows.WRITE_OWNER|windows.FILE_READ_ATTRIBUTES)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	if err := checkOwner(h, p, false); err != nil {
		return err
	}
	return own(h)
}
