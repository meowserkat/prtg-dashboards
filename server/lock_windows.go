package main

import "golang.org/x/sys/windows"

// lockDown lets only Windows itself, administrators and the account running
// the app open the settings folder. By default every user could read it.
func lockDown(dir string) error {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	return protectPath(dir, "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+u.User.Sid.String()+")")
}
