package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var entropy = []byte("PRTG Dashboards v1")

// Windows encrypts with a key held by this computer, so a copied settings file
// is useless elsewhere. Machine scope is needed because the service and the
// installer run as different accounts; the data folder's permissions keep other
// accounts on this computer away from the file.
func blob(b []byte) *windows.DataBlob {
	if len(b) == 0 {
		return &windows.DataBlob{}
	}
	return &windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}

func take(o *windows.DataBlob) []byte {
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(o.Data)))
	return append([]byte(nil), unsafe.Slice(o.Data, o.Size)...)
}

func protect(b []byte) ([]byte, error) {
	var out windows.DataBlob
	err := windows.CryptProtectData(blob(b), nil, blob(entropy), 0, nil, windows.CRYPTPROTECT_LOCAL_MACHINE|windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	if err != nil {
		return nil, err
	}
	return take(&out), nil
}

func unprotect(b []byte) ([]byte, error) {
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(blob(b), nil, blob(entropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	return take(&out), nil
}

func setSecretDir(string) {}
