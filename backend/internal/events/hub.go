// Package events is the in-process pub/sub that replaces Redis: stream
// envelopes and chat lifecycle events fan out to SSE subscribers by topic.
package events

import (
	"sync"
)

// Topic helpers keep naming in one place.
func UserStreams(userID string) string { return "streams:" + userID }
func UserChats(userID string) string   { return "chats:" + userID }

type Subscription struct {
	C     <-chan []byte
	ch    chan []byte
	hub   *Hub
	topic string
	once  sync.Once
	// dropOnce guards Dropped: concurrent publishers can both find the same
	// subscriber full, and a second close would panic.
	dropOnce sync.Once
	// Closed when the hub dropped this subscriber for falling behind or is
	// shutting down; the client is expected to reconnect and replay from its
	// cursor.
	Dropped chan struct{}
}

func (s *Subscription) Close() {
	s.once.Do(func() {
		s.hub.mu.Lock()
		delete(s.hub.subs[s.topic], s)
		if len(s.hub.subs[s.topic]) == 0 {
			delete(s.hub.subs, s.topic)
		}
		s.hub.mu.Unlock()
	})
}

type Hub struct {
	mu     sync.RWMutex
	subs   map[string]map[*Subscription]struct{}
	closed bool
}

func NewHub() *Hub { return &Hub{subs: map[string]map[*Subscription]struct{}{}} }

func (h *Hub) Subscribe(topic string, buffer int) *Subscription {
	if buffer <= 0 {
		buffer = 1024
	}
	ch := make(chan []byte, buffer)
	s := &Subscription{C: ch, ch: ch, hub: h, topic: topic, Dropped: make(chan struct{})}
	h.mu.Lock()
	closed := h.closed
	if !closed {
		if h.subs[topic] == nil {
			h.subs[topic] = map[*Subscription]struct{}{}
		}
		h.subs[topic][s] = struct{}{}
	}
	h.mu.Unlock()
	if closed {
		s.drop()
	}
	return s
}

func (s *Subscription) drop() {
	s.dropOnce.Do(func() { close(s.Dropped) })
}

// Close drops every subscriber, now and from here on, so feeds end when the
// server shuts down (it waits for open requests). Publishing stays safe.
func (h *Hub) Close() {
	h.mu.Lock()
	h.closed = true
	var all []*Subscription
	for _, subs := range h.subs {
		for s := range subs {
			all = append(all, s)
		}
	}
	h.mu.Unlock()
	for _, s := range all {
		s.Close()
		s.drop()
	}
}

// Publish never blocks: a subscriber whose buffer is full is dropped.
func (h *Hub) Publish(topic string, msg []byte) {
	h.mu.RLock()
	var slow []*Subscription
	for s := range h.subs[topic] {
		select {
		case s.ch <- msg:
		default:
			slow = append(slow, s)
		}
	}
	h.mu.RUnlock()
	for _, s := range slow {
		s.Close()
		s.drop()
	}
}

func (h *Hub) HasSubscribers(topic string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.subs[topic]) > 0
}
