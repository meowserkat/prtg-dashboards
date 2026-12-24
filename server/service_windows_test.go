package main

import "testing"

// Windows' own TrustedInstaller service has a well-known SID to compare with.
func TestServiceSID(t *testing.T) {
	want(t, "SID", serviceSID("TrustedInstaller"), "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464")
}
