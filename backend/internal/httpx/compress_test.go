package httpx

import (
	"bufio"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestCompress(t *testing.T) {
	big := strings.Repeat("hello world ", 1000)
	mux := http.NewServeMux()
	mux.HandleFunc("/json", func(w http.ResponseWriter, r *http.Request) { _ = JSON(w, 201, map[string]string{"text": big}) })
	mux.HandleFunc("/small", func(w http.ResponseWriter, r *http.Request) { _ = OK(w, map[string]string{"a": "b"}) })
	mux.HandleFunc("/empty", func(w http.ResponseWriter, r *http.Request) { _ = NoContent(w) })
	mux.HandleFunc("/image", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = io.WriteString(w, big)
	})
	mux.HandleFunc("/file", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		http.ServeContent(w, r, "a.js", time.Time{}, strings.NewReader(big))
	})
	srv := httptest.NewServer(Chain(mux, Recover, Logger, Compress))
	defer srv.Close()

	get := func(path, accept, rng string) (*http.Response, string) {
		req, _ := http.NewRequest("GET", srv.URL+path, nil)
		req.Header.Set("Accept-Encoding", accept)
		if rng != "" {
			req.Header.Set("Range", rng)
		}
		res, err := http.DefaultTransport.RoundTrip(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var body io.Reader = res.Body
		if res.Header.Get("Content-Encoding") == "gzip" {
			if body, err = gzip.NewReader(res.Body); err != nil {
				t.Fatal(err)
			}
		}
		b, err := io.ReadAll(body)
		if err != nil {
			t.Fatal(err)
		}
		return res, string(b)
	}
	for _, tc := range []struct {
		path, accept, rng string
		status            int
		gzipped           bool
		length            int
	}{
		{"/json", "gzip, br", "", 201, true, len(big) + 12},
		{"/json", "br", "", 201, false, len(big) + 12},
		{"/json", "gzip;q=0", "", 201, false, len(big) + 12},
		{"/small", "gzip", "", 200, false, 10},
		{"/empty", "gzip", "", 204, false, 0},
		{"/image", "gzip", "", 200, false, len(big)},
		{"/file", "gzip", "", 200, true, len(big)},
		{"/file", "gzip", "bytes=0-4", 206, false, 5},
		{"/missing", "gzip", "", 404, false, len("404 page not found\n")},
	} {
		res, body := get(tc.path, tc.accept, tc.rng)
		if gzipped := res.Header.Get("Content-Encoding") == "gzip"; res.StatusCode != tc.status || gzipped != tc.gzipped || len(body) != tc.length {
			t.Errorf("%s (%s %s): status %d, gzipped %v, %d bytes", tc.path, tc.accept, tc.rng, res.StatusCode, gzipped, len(body))
		}
	}
}

// Events must arrive one by one and websockets must still upgrade.
func TestCompressLeavesStreamsAlone(t *testing.T) {
	next := make(chan struct{})
	mux := http.NewServeMux()
	mux.HandleFunc("/events", func(w http.ResponseWriter, r *http.Request) {
		sse, err := NewSSE(w)
		if err != nil {
			t.Error(err)
			return
		}
		_ = sse.Send("x", "", "first")
		<-next
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		_ = c.Write(r.Context(), websocket.MessageText, []byte("hi"))
		_ = c.Close(websocket.StatusNormalClosure, "")
	})
	srv := httptest.NewServer(Chain(mux, Recover, Logger, Compress))
	defer srv.Close()
	defer close(next)

	req, _ := http.NewRequest("GET", srv.URL+"/events", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if enc := res.Header.Get("Content-Encoding"); enc != "" {
		t.Fatalf("events are %s encoded", enc)
	}
	if line, err := bufio.NewReader(res.Body).ReadString('\n'); err != nil || line != "event: x\n" {
		t.Fatalf("%q %v", line, err)
	}

	c, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Accept-Encoding": {"gzip"}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, b, err := c.Read(t.Context()); err != nil || string(b) != "hi" {
		t.Fatalf("%q %v", b, err)
	}
}
