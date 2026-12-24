package server

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"agentrove/internal/events"
)

// Docker kills a container some seconds after asking it to stop (10 by
// default, 30 in our compose files), and stopping the modules is what
// interrupts running turns and saves their output, so requests that don't
// finish may only use a little of it.
var (
	requestDrainTimeout = 3 * time.Second
	moduleStopTimeout   = 25 * time.Second
)

// Shutdown ends the event feeds (which never finish on their own), gives other
// requests a moment, then stops the modules with a budget of their own.
func Shutdown(srv *http.Server, hub *events.Hub, stopModules func(context.Context)) {
	hub.Close()
	ctx, cancel := context.WithTimeout(context.Background(), requestDrainTimeout)
	if err := srv.Shutdown(ctx); err != nil {
		slog.Info("cutting off open requests", "err", err)
	}
	cancel()
	ctx, cancel = context.WithTimeout(context.Background(), moduleStopTimeout)
	defer cancel()
	stopModules(ctx)
}
