package main

import (
	"io/fs"
	"syscall"
	"time"
)

// changed is the later of a file's modification and status-change times: a
// file moved or copied in with an old mtime still counts as new.
func changed(info fs.FileInfo) time.Time {
	t := info.ModTime()
	if st, ok := info.Sys().(*syscall.Stat_t); ok {
		if c := time.Unix(st.Ctim.Unix()); c.After(t) {
			t = c
		}
	}
	return t
}
