package sandbox

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/docker/docker/pkg/stdcopy"
)

func TestCollectOutputCapsEachStream(t *testing.T) {
	defer func(n int) { maxExecOutput = n }(maxExecOutput)
	maxExecOutput = 1 << 20

	run := func(write func(stdout, stderr io.Writer) error) (ExecResult, error) {
		r, w := io.Pipe()
		defer r.Close()
		go func() {
			err := write(stdcopy.NewStdWriter(w, stdcopy.Stdout), stdcopy.NewStdWriter(w, stdcopy.Stderr))
			w.CloseWithError(err)
		}()
		return collectOutput(context.Background(), r, func() { r.Close() })
	}
	res, err := run(func(stdout, stderr io.Writer) error {
		_, _ = io.WriteString(stdout, "out")
		_, _ = io.WriteString(stderr, "err")
		return nil
	})
	if err != nil || res.Stdout != "out" || res.Stderr != "err" {
		t.Fatalf("res = %+v, err = %v", res, err)
	}
	chunk := strings.Repeat("x", 64<<10)
	written := 0
	if _, err := run(func(stdout, _ io.Writer) error {
		for ; written < 64<<20; written += len(chunk) {
			if _, err := io.WriteString(stdout, chunk); err != nil {
				return err
			}
		}
		return nil
	}); !errors.Is(err, ErrOutputTooLarge) {
		t.Fatalf("err = %v, want ErrOutputTooLarge", err)
	}
}

// A timed-out command may still be printing: its output is only read once
// nothing writes to it any more (go test -race).
func TestCollectOutputTimeoutWaitsForTheCopier(t *testing.T) {
	r, w := io.Pipe()
	go func() {
		out := stdcopy.NewStdWriter(w, stdcopy.Stdout)
		for {
			if _, err := io.WriteString(out, "tick\n"); err != nil {
				return
			}
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	res, err := collectOutput(ctx, r, func() { r.Close() })
	if !errors.Is(err, context.DeadlineExceeded) || res.ExitCode != -1 || !strings.HasPrefix(res.Stdout, "tick") {
		t.Fatalf("exit %d, err %v, %d bytes", res.ExitCode, err, len(res.Stdout))
	}
}
