//go:build windows

package sysinfo

import (
	"fmt"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func osVersion() string {
	v := windows.RtlGetVersion()
	name := "Windows 10"
	if v.BuildNumber >= 22000 {
		name = "Windows 11"
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion`, registry.QUERY_VALUE); err == nil {
		defer k.Close()
		if dv, _, err := k.GetStringValue("DisplayVersion"); err == nil {
			return fmt.Sprintf("%s %s (%d)", name, dv, v.BuildNumber)
		}
	}
	return fmt.Sprintf("%s (%d)", name, v.BuildNumber)
}

func model() string { return "" }
