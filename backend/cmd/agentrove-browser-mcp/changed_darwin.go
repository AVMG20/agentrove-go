package main

import (
	"io/fs"
	"syscall"
	"time"
)

// Like changed_linux.go; the box is Linux, but the tests run on a Mac too.
func changed(info fs.FileInfo) time.Time {
	t := info.ModTime()
	if st, ok := info.Sys().(*syscall.Stat_t); ok {
		if c := time.Unix(st.Ctimespec.Unix()); c.After(t) {
			t = c
		}
	}
	return t
}
