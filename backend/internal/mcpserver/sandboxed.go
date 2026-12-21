package mcpserver

import (
	"context"
	"encoding/json"

	"agentrove/internal/artifact"
)

// confine keeps a sandboxed thread's agent to the artifacts of its own
// chat: any tool naming an artifact must name one published from it.
// Other callers pass unchanged.
func (m *Module) confine(ctx context.Context, c *caller, args json.RawMessage) error {
	if c.sandboxID == "" {
		return nil
	}
	var a struct {
		ArtifactID string `json:"artifact_id"`
	}
	if len(args) == 0 || json.Unmarshal(args, &a) != nil || a.ArtifactID == "" {
		return nil
	}
	x, err := m.artifacts.Get(ctx, a.ArtifactID, c.userID)
	if err != nil || x.ChatID == nil || *x.ChatID != c.chatID {
		return artifact.NotFound()
	}
	return nil
}
