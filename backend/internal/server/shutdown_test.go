package server

import (
	"context"
	"net"
	"net/http"
	"testing"
	"time"

	"agentrove/internal/events"
)

// Open feeds and requests that hang must not use up the time running turns
// need to stop.
func TestShutdownLeavesTimeForModules(t *testing.T) {
	defer func(d time.Duration) { requestDrainTimeout = d }(requestDrainTimeout)
	requestDrainTimeout = 200 * time.Millisecond

	hub := events.NewHub()
	started := make(chan struct{}, 2)
	feedEnded := make(chan struct{})
	mux := http.NewServeMux()
	mux.HandleFunc("/feed", func(w http.ResponseWriter, r *http.Request) {
		sub := hub.Subscribe("t", 1)
		defer sub.Close()
		started <- struct{}{}
		select {
		case <-sub.Dropped:
			close(feedEnded)
		case <-r.Context().Done():
		}
	})
	hang := make(chan struct{})
	defer close(hang)
	mux.HandleFunc("/hang", func(http.ResponseWriter, *http.Request) {
		started <- struct{}{}
		<-hang
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(ln) }()
	defer srv.Close()
	for _, path := range []string{"/feed", "/hang"} {
		go func() {
			if res, err := http.Get("http://" + ln.Addr().String() + path); err == nil {
				res.Body.Close()
			}
		}()
		<-started
	}

	begin := time.Now()
	stopped := false
	Shutdown(srv, hub, func(ctx context.Context) {
		stopped = true
		if ctx.Err() != nil {
			t.Error("the modules' context had already expired")
		}
		if d := time.Since(begin); d > 5*time.Second {
			t.Errorf("modules stopped only after %v", d)
		}
		select {
		case <-feedEnded:
		default:
			t.Error("the event feed was still open")
		}
	})
	if !stopped {
		t.Fatal("modules were not stopped")
	}
	select {
	case <-hub.Subscribe("t", 1).Dropped:
	default:
		t.Fatal("a feed opened during shutdown stays open")
	}
}
