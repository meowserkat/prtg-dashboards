//go:build !windows

package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

// Development only: the product runs on Windows and uses its key store.
var (
	secretDir string
	keyOnce   sync.Once
	devKey    []byte
	devErr    error
)

func gcm() (cipher.AEAD, error) {
	keyOnce.Do(func() {
		p := filepath.Join(secretDir, "dev.key")
		if devKey, devErr = os.ReadFile(p); errors.Is(devErr, os.ErrNotExist) {
			devKey = make([]byte, 32)
			rand.Read(devKey)
			devErr = os.WriteFile(p, devKey, 0o600)
		}
	})
	if devErr != nil {
		return nil, devErr
	}
	c, err := aes.NewCipher(devKey)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(c)
}

func protect(b []byte) ([]byte, error) {
	g, err := gcm()
	if err != nil {
		return nil, err
	}
	n := make([]byte, g.NonceSize())
	rand.Read(n)
	return g.Seal(n, n, b, nil), nil
}

func unprotect(b []byte) ([]byte, error) {
	g, err := gcm()
	if err != nil {
		return nil, err
	}
	if len(b) < g.NonceSize() {
		return nil, errors.New("saved secret is damaged")
	}
	return g.Open(nil, b[:g.NonceSize()], b[g.NonceSize():], nil)
}

func setSecretDir(d string) { secretDir = d }
