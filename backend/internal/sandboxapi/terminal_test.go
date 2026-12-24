package sandboxapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// deadPTY refuses input while its output side hasn't noticed yet.
type deadPTY struct{ closed chan struct{} }

func (p *deadPTY) Read([]byte) (int, error)  { <-p.closed; return 0, errors.New("closed") }
func (p *deadPTY) Write([]byte) (int, error) { return 0, errors.New("broken pipe") }
func (p *deadPTY) Close() error              { close(p.closed); return nil }
func (p *deadPTY) Resize(int, int) error     { return nil }
func (p *deadPTY) Wait() error               { <-p.closed; return nil }

// The viewer must be told, so it offers a reconnect instead of showing a
// terminal that swallows every key.
func TestTerminalInputFailureClosesTheViewer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		pty := &deadPTY{closed: make(chan struct{})}
		s := &termSession{reg: newTerminals(nil), pty: pty, active: c, out: make(chan string, 1), in: make(chan []byte, 1), stop: make(chan struct{})}
		s.in <- []byte("ls\r")
		// Reads the close handshake, as terminalWS's reader does.
		ctx := c.CloseRead(context.Background())
		s.inputLoop(pty, s.in, s.stop)
		<-ctx.Done()
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	if _, _, err := c.Read(ctx); websocket.CloseStatus(err) != websocket.StatusNormalClosure {
		t.Fatalf("read = %v, want the socket closed", err)
	}
}
