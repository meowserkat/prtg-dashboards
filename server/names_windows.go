package main

import "golang.org/x/sys/windows"

func fullNames() []string {
	n := uint32(256)
	b := make([]uint16, n)
	if windows.GetComputerNameEx(windows.ComputerNameDnsFullyQualified, &b[0], &n) != nil {
		return nil
	}
	return []string{windows.UTF16ToString(b[:n])}
}
