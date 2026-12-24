//go:build !windows

package main

import "errors"

func asService() bool { return false }
func manage(string, string, int) error {
	return errors.New("Use “check” to test the connection to PRTG, or “run” to start the server.")
}
func notePort(string, int) {}
