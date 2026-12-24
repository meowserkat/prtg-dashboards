package main

import "encoding/base64"

// Secrets (the PRTG API key and private keys) are only ever written to disk
// through seal, and are never returned by the web API.

func seal(b []byte) (string, error) {
	if len(b) == 0 {
		return "", nil
	}
	out, err := protect(b)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(out), nil
}

func unseal(s string) ([]byte, error) {
	if s == "" {
		return nil, nil
	}
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	return unprotect(b)
}
