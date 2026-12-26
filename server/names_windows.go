package main

import (
	"os"

	"golang.org/x/sys/windows"
)

func fullNames() []string {
	n := uint32(256)
	b := make([]uint16, n)
	if windows.GetComputerNameEx(windows.ComputerNameDnsFullyQualified, &b[0], &n) != nil {
		return nil
	}
	return []string{windows.UTF16ToString(b[:n])}
}

// reportDirs lists where a connection report can go, easiest to find first.
func reportDirs() (l []string) {
	for _, id := range []*windows.KNOWNFOLDERID{windows.FOLDERID_Desktop, windows.FOLDERID_Documents} {
		if p, err := windows.KnownFolderPath(id, 0); err == nil {
			l = append(l, p)
		}
	}
	return append(l, ".", os.TempDir())
}
