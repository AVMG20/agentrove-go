package chat

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"agentrove/internal/claude"
	"agentrove/internal/db"
	"agentrove/internal/httpx"
)

// Subagents back the session panel's Subagents card and the subagent pane.
// Every message of a chat's live session passes through the tracker, whether
// or not a turn is attached, so background subagents that outlive their turn
// are followed too. Kept are its prompt, an activity log (what it thought and
// wrote, and its tool calls by title) and its outcome. What each tool call was
// given and returned goes to rows of its own (subagentStep), so its view reads
// like the main thread. Resuming a session doesn't need any of it.
//
// A subagent isn't over for good when it finishes: Claude can send it a message
// later, even after a restart, and the CLI carries on with it under the same
// task id. It then runs again here too, as the same subagent.

const (
	subagentRunning   = "running"
	subagentCompleted = "completed"
	subagentFailed    = "failed"
	subagentStopped   = "stopped"

	// Bounds against a runaway subagent, far past what one normally does.
	maxSubagentActivity = 2000
	maxSubagentText     = 20000 // runes per text entry
	maxSubagentTitle    = 500
	maxSubagentResult   = 200000
	maxSubagentPrompt   = 200000
	// Runes per string in a step's input and result, and bytes a step's
	// result may hold with its images.
	maxStepString = 100000
	maxStepResult = 12 << 20
	// Bytes all of a subagent's results may hold; later ones aren't kept.
	maxStepsTotal = 128 << 20
	// A reply with steps ends at the first one past this many bytes.
	stepsPage = 8 << 20
	// Steps that couldn't be saved are kept for the next try up to here.
	maxPendingSteps = 5000
	// The list and the live events carry only the start of a result.
	maxSummaryResult   = 1000
	keepSubagents      = 50 // per chat
	subagentFlushEvery = 750 * time.Millisecond
	// A finished subagent stays in memory this long so a late task
	// notification can still correct an inferred outcome. Claude continuing it
	// after that brings it back from the database.
	subagentGrace = time.Minute
)

type subagentActivity struct {
	Kind   string  `json:"kind"` // text | thinking | tool | message (Claude to the subagent)
	ID     string  `json:"id,omitempty"`
	Name   string  `json:"name,omitempty"`
	Title  string  `json:"title,omitempty"`
	Text   string  `json:"text,omitempty"`
	Status string  `json:"status,omitempty"` // tool: started | completed | failed
	At     float64 `json:"at"`
}

// subagentStep is one tool call of a subagent in full. Input is set when it
// starts and Result when it returns.
type subagentStep struct {
	ID string `json:"id"`
	// ParentID is the nested Agent call this belongs to, if any.
	ParentID *string        `json:"parent_id"`
	Name     string         `json:"name"`
	Title    string         `json:"title"`
	Status   string         `json:"status"`
	Input    map[string]any `json:"input"`
	Result   any            `json:"result"`

	chatID, subagentID string
}

// clipStrings shortens the long strings inside a decoded JSON value, except
// base64 image data, which is no use in part.
func clipStrings(v any, n int) any {
	switch v := v.(type) {
	case string:
		return clipRunes(v, n)
	case []any:
		for i := range v {
			v[i] = clipStrings(v[i], n)
		}
	case map[string]any:
		for k, e := range v {
			if _, isText := e.(string); isText && k == "data" {
				continue
			}
			v[k] = clipStrings(e, n)
		}
	}
	return v
}

// stepResult is what a tool call returned, as the tool cards read it.
func (s *liveSubagent) stepResult(raw json.RawMessage) any {
	if len(raw) > maxStepResult || s.stepBytes+len(raw) > maxStepsTotal {
		return "The output is too large to show."
	}
	s.stepBytes += len(raw)
	return clipStrings(claude.ResultValue(raw), maxStepString)
}

// subagent is keyed by the id of the Agent tool call that spawned it.
type subagent struct {
	ID           string `json:"id"`
	ChatID       string `json:"chat_id"`
	Description  string `json:"description"`
	SubagentType string `json:"subagent_type"`
	// Model is the Agent call's model alias until the subagent's own replies
	// name the exact model; empty while it inherits and hasn't replied yet.
	Model        string `json:"model,omitempty"`
	Prompt       string `json:"prompt,omitempty"`
	Background   bool   `json:"background"`
	Status       string `json:"status"`
	Result       string `json:"result,omitempty"`
	ToolCount    int    `json:"tool_count"`
	LastActivity string `json:"last_activity"`
	// TaskID is the CLI's id for it, for stopping and continuing it.
	TaskID string `json:"task_id,omitempty"`
	// StartedAt and FinishedAt are of its latest run.
	StartedAt  float64            `json:"started_at"`
	FinishedAt *float64           `json:"finished_at"`
	Activity   []subagentActivity `json:"activity,omitempty"`
}

func (s *subagent) summary() subagent {
	out := *s
	out.Prompt, out.Activity, out.Result = "", nil, clipRunes(out.Result, maxSummaryResult)
	return out
}

func (s *subagent) detail() subagent {
	out := *s
	out.Activity = append([]subagentActivity(nil), s.Activity...)
	if out.Activity == nil {
		out.Activity = []subagentActivity{}
	}
	return out
}

type liveSubagent struct {
	// stepBytes is what its steps' results hold so far.
	stepBytes int
	subagent
	dirty    bool
	inserted bool
	// listed: seen in the CLI's background task list, so leaving it means done.
	listed bool
	// runID is the CLI's id for the latest run; empty if it didn't say.
	runID string
	// queued are the messages sent to it during this run. The CLI starts a new
	// run with one that came too late.
	queued []string
}

type subagentTracker struct {
	mu    sync.Mutex
	chats map[string]map[string]*liveSubagent // chat -> spawning tool id
	// nested maps an Agent call made inside a subagent to its top-level
	// subagent, whose log its work joins.
	nested map[string]map[string]string
	// sent are the texts of this turn's SendMessage calls still to return.
	sent map[string]map[string]string
	// steps are the tool calls started or returned since the last flush.
	steps []subagentStep
	now   func() time.Time
	// load finds a stored subagent by task id, or by description when it was
	// stored without one.
	load func(chatID, taskID, description string) (subagent, bool)
	// wake asks for a flush now, when a subagent starts.
	wake chan struct{}
}

func newSubagentTracker() *subagentTracker {
	return &subagentTracker{chats: map[string]map[string]*liveSubagent{}, nested: map[string]map[string]string{},
		sent: map[string]map[string]string{}, now: time.Now, wake: make(chan struct{}, 1)}
}

func (r *subagentTracker) flushSoon() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

type cliBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

func contentBlocks(raw json.RawMessage) []cliBlock {
	var msg struct {
		Content json.RawMessage `json:"content"`
	}
	if json.Unmarshal(raw, &msg) != nil {
		return nil
	}
	var blocks []cliBlock
	_ = json.Unmarshal(msg.Content, &blocks) // a plain-string content has no blocks
	return blocks
}

func unixSeconds(t time.Time) float64 { return float64(t.UnixMilli()) / 1000 }

func fromUnixSeconds(s float64) time.Time { return time.UnixMilli(int64(s * 1000)) }

func clipRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	return clipRunes(s, maxSubagentTitle)
}

func (r *subagentTracker) handle(chatID string, msg claude.Message) {
	if msg.IsReplay {
		return // history the CLI echoes back, not new work
	}
	switch msg.Type {
	case "assistant", "user":
	case "system":
		r.system(chatID, msg)
		return
	case "result":
		r.turnEnded(chatID)
		return
	default:
		return
	}
	blocks := contentBlocks(msg.Message)
	if len(blocks) == 0 {
		return
	}
	parent := db.Deref(msg.ParentToolUseID)
	now := unixSeconds(r.now())
	r.mu.Lock()
	defer r.mu.Unlock()
	if parent == "" {
		for _, b := range blocks {
			switch {
			case msg.Type == "assistant" && b.Type == "tool_use" && claude.IsAgentTool(b.Name):
				r.spawn(chatID, b, now)
			case msg.Type == "assistant" && b.Type == "tool_use" && b.Name == "SendMessage":
				r.sending(chatID, b)
			case msg.Type == "user" && b.Type == "tool_result":
				if s := r.chats[chatID][b.ToolUseID]; s != nil {
					r.returned(s, b, msg.ToolUseResult, now)
				}
				if text, ok := r.sent[chatID][b.ToolUseID]; ok {
					delete(r.sent[chatID], b.ToolUseID)
					r.messaged(chatID, b.ToolUseID, text, msg.ToolUseResult, now)
				}
			}
		}
		return
	}
	s := r.root(chatID, parent)
	if s == nil || s.Status != subagentRunning {
		return
	}
	if msg.Type == "assistant" && parent == s.ID { // a nested agent may run on another model
		var m struct {
			Model string `json:"model"`
		}
		if json.Unmarshal(msg.Message, &m) == nil && m.Model != "" && !strings.HasPrefix(m.Model, "<") {
			s.Model = m.Model // "<synthetic>" marks CLI-made messages
		}
	}
	var nestedIn *string
	if parent != s.ID {
		nestedIn = &parent
	}
	for _, b := range blocks {
		switch {
		case b.Type == "text" && msg.Type == "assistant":
			text := strings.TrimSpace(b.Text)
			if text == "" {
				continue
			}
			s.add(subagentActivity{Kind: "text", Text: clipRunes(text, maxSubagentText), At: now})
			s.LastActivity = firstLine(text)
		case b.Type == "thinking" && msg.Type == "assistant":
			if text := strings.TrimSpace(b.Thinking); text != "" {
				s.add(subagentActivity{Kind: "thinking", Text: clipRunes(text, maxSubagentText), At: now})
			}
		case b.Type == "tool_use":
			var input map[string]any
			_ = json.Unmarshal(b.Input, &input)
			title := clipRunes(claude.ToolTitle(b.Name, input), maxSubagentTitle)
			s.ToolCount++
			s.add(subagentActivity{Kind: "tool", ID: b.ID, Name: b.Name, Title: title, Status: "started", At: now})
			s.LastActivity = title
			if input, ok := clipStrings(input, maxStepString).(map[string]any); ok {
				r.steps = append(r.steps, subagentStep{ID: b.ID, Name: b.Name, Title: title, Status: "started", Input: input, ParentID: nestedIn, chatID: chatID, subagentID: s.ID})
			}
			if claude.IsAgentTool(b.Name) {
				if r.nested[chatID] == nil {
					r.nested[chatID] = map[string]string{}
				}
				r.nested[chatID][b.ID] = s.ID
			}
		case b.Type == "tool_result":
			for i := len(s.Activity) - 1; i >= 0; i-- {
				if a := &s.Activity[i]; a.Kind == "tool" && a.ID == b.ToolUseID {
					a.Status = "completed"
					if b.IsError {
						a.Status = "failed"
					}
					r.steps = append(r.steps, subagentStep{ID: a.ID, Name: a.Name, Title: a.Title, Status: a.Status, Result: s.stepResult(b.Content), chatID: chatID, subagentID: s.ID})
					break
				}
			}
		}
	}
	s.dirty = true
}

func (s *liveSubagent) add(a subagentActivity) {
	s.Activity = append(s.Activity, a)
	if over := len(s.Activity) - maxSubagentActivity; over > 0 {
		s.Activity = append(s.Activity[:0:0], s.Activity[over:]...)
	}
}

// lastText is the last thing it wrote since it was last sent a message.
func (s *liveSubagent) lastText() string {
	for i := len(s.Activity) - 1; i >= 0 && s.Activity[i].Kind != "message"; i-- {
		if s.Activity[i].Kind == "text" {
			return s.Activity[i].Text
		}
	}
	return ""
}

func (r *subagentTracker) root(chatID, parent string) *liveSubagent {
	if s := r.chats[chatID][parent]; s != nil {
		return s
	}
	if id, ok := r.nested[chatID][parent]; ok {
		return r.chats[chatID][id]
	}
	return nil
}

func (r *subagentTracker) spawn(chatID string, b cliBlock, now float64) {
	if r.chats[chatID] == nil {
		r.chats[chatID] = map[string]*liveSubagent{}
	}
	if r.chats[chatID][b.ID] != nil {
		return
	}
	var input map[string]any
	_ = json.Unmarshal(b.Input, &input)
	str := func(k string) string { s, _ := input[k].(string); return s }
	bg, _ := input["run_in_background"].(bool)
	r.chats[chatID][b.ID] = &liveSubagent{dirty: true, subagent: subagent{
		ID: b.ID, ChatID: chatID, Description: clipRunes(str("description"), maxSubagentTitle),
		SubagentType: firstNonEmpty(str("subagent_type"), "general-purpose"), Model: str("model"), Prompt: clipRunes(str("prompt"), maxSubagentPrompt),
		Background: bg, Status: subagentRunning, StartedAt: now,
	}}
	r.flushSoon()
}

func (r *subagentTracker) sending(chatID string, b cliBlock) {
	var input struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(b.Input, &input) != nil || strings.TrimSpace(input.Message) == "" {
		return // not text: a request between agents
	}
	if r.sent[chatID] == nil {
		r.sent[chatID] = map[string]string{}
	}
	r.sent[chatID][b.ID] = input.Message
}

// messaged logs a message that a running subagent reads when it gets to it.
// One that made a finished subagent continue came with its task_started.
func (r *subagentTracker) messaged(chatID, toolID, text string, toolUseResult json.RawMessage, now float64) {
	var res struct {
		Queued bool `json:"queuedForAgent"`
		Pin    struct {
			ID string `json:"id"`
		} `json:"pin"`
	}
	if json.Unmarshal(toolUseResult, &res) != nil || !res.Queued {
		return
	}
	if s := r.byTask(chatID, res.Pin.ID); s != nil && s.Status == subagentRunning {
		s.addMessage(toolID, text, now)
		s.queued = append(s.queued, text)
	}
}

func (s *liveSubagent) addMessage(toolID, text string, now float64) {
	s.add(subagentActivity{Kind: "message", ID: toolID, Text: clipRunes(strings.TrimSpace(text), maxSubagentText), At: now})
	s.dirty = true
}

func (r *subagentTracker) byTask(chatID, taskID string) *liveSubagent {
	if taskID == "" {
		return nil
	}
	for _, s := range r.chats[chatID] {
		if s.TaskID == taskID {
			return s
		}
	}
	return nil
}

// returned handles the spawning tool call's result: the subagent's answer,
// or for a background subagent only the news that it was launched.
func (r *subagentTracker) returned(s *liveSubagent, b cliBlock, toolUseResult json.RawMessage, now float64) {
	res := claude.ParseAgentResult(b.Content, toolUseResult)
	if s.TaskID == "" && res.TaskID != "" {
		s.TaskID, s.dirty = res.TaskID, true
	}
	if s.Status != subagentRunning {
		// A notification or the task list settled it first; the answer itself
		// is still the better result.
		if !b.IsError && !res.Launched && res.Text != "" {
			s.Result, s.dirty = clipRunes(res.Text, maxSubagentResult), true
		}
		return
	}
	// The result's own status decides when it has one: a foreground call the
	// task list showed (so marked background) still returns its answer here.
	if !b.IsError && (res.Launched || (!res.HasStatus && s.Background)) {
		s.Background, s.dirty = true, true
		return
	}
	status := subagentCompleted
	if b.IsError {
		status = subagentFailed
	}
	s.finish(status, res.Text, now)
}

func (s *liveSubagent) finish(status, result string, now float64) {
	if s.Status == subagentRunning {
		s.FinishedAt = &now
	}
	s.Status = status
	if result = strings.TrimSpace(result); result == "" {
		result = s.lastText()
	}
	if result != "" {
		s.Result = clipRunes(result, maxSubagentResult)
	}
	s.dirty = true
}

// cliTask is a task_started or task_notification message.
type cliTask struct {
	TaskID string `json:"task_id"`
	// RunID tells the runs of a continued task apart.
	RunID       string `json:"run_id"`
	TaskType    string `json:"task_type"`
	ToolUseID   string `json:"tool_use_id"`
	Description string `json:"description"`
	Prompt      string `json:"prompt"`
	Status      string `json:"status"`
	Summary     string `json:"summary"`
}

func (r *subagentTracker) system(chatID string, msg claude.Message) {
	if msg.Subtype != "task_started" && msg.Subtype != "task_notification" {
		return
	}
	var m cliTask
	if json.Unmarshal(msg.Raw, &m) != nil || m.TaskID == "" || isShellTask(m.TaskType) {
		return
	}
	if msg.Subtype == "task_started" {
		r.taskStarted(chatID, m)
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	s := r.byTask(chatID, m.TaskID)
	if s == nil || (m.RunID != "" && s.runID != "" && m.RunID != s.runID) {
		return // not a subagent, or one that has started again since
	}
	status := m.Status
	if status != subagentFailed && status != subagentStopped {
		status = subagentCompleted
	}
	s.finish(status, firstNonEmpty(s.Result, s.lastText(), m.Summary), unixSeconds(r.now()))
}

// taskStarted links a subagent to its task, and has one that had finished run
// again when Claude continues it. That start names the SendMessage call (or none)
// instead of the Agent call; the subagent's own messages keep naming the latter.
func (r *subagentTracker) taskStarted(chatID string, m cliTask) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.nested[chatID][m.ToolUseID] != "" {
		return // a subagent's own subagent
	}
	s := r.chats[chatID][m.ToolUseID]
	if s == nil {
		s = r.byTask(chatID, m.TaskID)
	}
	loaded := false
	if s == nil && r.load != nil {
		stored, ok := r.load(chatID, m.TaskID, clipRunes(m.Description, maxSubagentTitle))
		if !ok {
			return
		}
		// One without a task id may be in memory still.
		if s = r.chats[chatID][stored.ID]; s == nil {
			s, loaded = r.restore(stored), true
		}
	}
	if s == nil {
		return
	}
	again := loaded || m.ToolUseID != s.ID || (s.runID != "" && m.RunID != "" && m.RunID != s.runID)
	s.TaskID, s.runID, s.dirty = m.TaskID, m.RunID, true
	if again && s.Status != subagentRunning {
		r.resume(s, m, unixSeconds(r.now()))
	}
}

// restore takes a stored subagent back into memory.
func (r *subagentTracker) restore(stored subagent) *liveSubagent {
	s := &liveSubagent{subagent: stored, inserted: true}
	chatID := s.ChatID
	if r.chats[chatID] == nil {
		r.chats[chatID] = map[string]*liveSubagent{}
	}
	r.chats[chatID][s.ID] = s
	for _, a := range s.Activity {
		if a.Kind == "tool" && claude.IsAgentTool(a.Name) {
			if r.nested[chatID] == nil {
				r.nested[chatID] = map[string]string{}
			}
			r.nested[chatID][a.ID] = s.ID
		}
	}
	return s
}

// resume starts a finished subagent's next run, with the message it got.
func (r *subagentTracker) resume(s *liveSubagent, m cliTask, now float64) {
	// What the last run left open won't return any more.
	for i := range s.Activity {
		if a := &s.Activity[i]; a.Kind == "tool" && a.Status == "started" {
			a.Status = "failed"
			r.steps = append(r.steps, subagentStep{ID: a.ID, Name: a.Name, Title: a.Title, Status: a.Status, chatID: s.ChatID, subagentID: s.ID})
		}
	}
	// Its answer so far stays in the log; it isn't always there already.
	if answer := clipRunes(s.Result, maxSubagentText); answer != "" && answer != s.lastText() {
		at := now
		if s.FinishedAt != nil {
			at = *s.FinishedAt
		}
		s.add(subagentActivity{Kind: "text", Text: answer, At: at})
	}
	if text := strings.TrimSpace(m.Prompt); text != "" {
		if !slices.Contains(s.queued, m.Prompt) {
			s.addMessage(m.ToolUseID, text, now)
		}
		s.LastActivity = firstLine(text)
	}
	s.Status, s.Result, s.Background = subagentRunning, "", true
	s.StartedAt, s.FinishedAt = now, nil
	s.listed, s.queued, s.dirty = false, nil, true
	r.flushSoon()
}

// syncTasks follows the CLI's background task list: a background subagent
// that left it has finished (a task notification may still correct how).
func (r *subagentTracker) syncTasks(chatID string, tasks []backgroundTask) {
	now := unixSeconds(r.now())
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, s := range r.chats[chatID] {
		var found *backgroundTask
		for i := range tasks {
			if t := &tasks[i]; t.ToolID == s.ID || (s.TaskID != "" && t.ID == s.TaskID) {
				found = t
				break
			}
		}
		if found != nil {
			if !s.listed || !s.Background || s.TaskID != found.ID {
				s.listed, s.Background, s.TaskID, s.dirty = true, true, found.ID, true
			}
			continue
		}
		if s.listed && s.Status == subagentRunning {
			s.finish(subagentCompleted, "", now)
		}
	}
}

// turnEnded: a foreground subagent can't outlive its turn, so one still
// running when the turn ends was cut off.
func (r *subagentTracker) turnEnded(chatID string) {
	now := unixSeconds(r.now())
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sent, chatID)
	for _, s := range r.chats[chatID] {
		if s.Status == subagentRunning && !s.Background && !s.listed {
			s.finish(subagentStopped, "", now)
		}
	}
}

// stopAll: the chat's process exited or was replaced, taking its subagents with it.
func (r *subagentTracker) stopAll(chatID string) {
	now := unixSeconds(r.now())
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sent, chatID)
	for _, s := range r.chats[chatID] {
		if s.Status == subagentRunning {
			s.finish(subagentStopped, "", now)
		}
	}
}

// takeDirty returns copies of the subagents changed since the last call and
// whether each still needs inserting, and forgets finished ones past grace.
func (r *subagentTracker) takeDirty() (out []subagent, inserts []bool) {
	cutoff := unixSeconds(r.now().Add(-subagentGrace))
	r.mu.Lock()
	defer r.mu.Unlock()
	for chatID, subs := range r.chats {
		for id, s := range subs {
			if s.dirty {
				out = append(out, s.detail())
				inserts = append(inserts, !s.inserted)
				s.dirty, s.inserted = false, true
				continue
			}
			if s.FinishedAt != nil && *s.FinishedAt < cutoff {
				delete(subs, id)
				for nid, root := range r.nested[chatID] {
					if root == id {
						delete(r.nested[chatID], nid)
					}
				}
			}
		}
		if len(subs) == 0 {
			delete(r.chats, chatID)
			delete(r.nested, chatID)
		}
	}
	return out, inserts
}

// takeSteps returns the tool calls started or returned since the last call.
func (r *subagentTracker) takeSteps() []subagentStep {
	r.mu.Lock()
	defer r.mu.Unlock()
	steps := r.steps
	r.steps = nil
	return steps
}

// returnSteps puts back steps that couldn't be saved.
func (r *subagentTracker) returnSteps(steps []subagentStep) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(steps)+len(r.steps) <= maxPendingSteps {
		r.steps = append(steps, r.steps...)
	}
}

func (r *subagentTracker) live(chatID string) []subagent {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]subagent, 0, len(r.chats[chatID]))
	for _, s := range r.chats[chatID] {
		out = append(out, s.detail())
	}
	return out
}

func (r *subagentTracker) get(chatID, id string) (subagent, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if s := r.chats[chatID][id]; s != nil {
		return s.detail(), true
	}
	return subagent{}, false
}

// runSubagentFlush writes changed subagents and announces them, batching a
// chatty subagent's activity into one write and event per tick.
func (m *Module) runSubagentFlush(ctx context.Context) {
	t := time.NewTicker(subagentFlushEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			m.flushSubagents(context.Background())
			return
		case <-t.C:
			m.flushSubagents(ctx)
		case <-m.subs.wake:
			m.flushSubagents(ctx)
		}
	}
}

func (m *Module) flushSubagents(ctx context.Context) {
	// What is taken below is gone from memory: a shutdown must not cut it off.
	ctx = context.WithoutCancel(ctx)
	// Steps first: a subagent's own row is dirty whenever it has one, so the
	// row they belong to is among the subagents taken after.
	steps := m.subs.takeSteps()
	subs, inserts := m.subs.takeDirty()
	for i, s := range subs {
		if err := m.saveSubagent(ctx, s, inserts[i]); err != nil {
			slog.Warn("save subagent", "chat", s.ChatID, "err", err)
		}
	}
	if err := m.saveSubagentSteps(ctx, steps); err != nil {
		slog.Warn("save subagent steps", "steps", len(steps), "err", err)
		m.subs.returnSteps(steps)
	}
	for _, s := range subs {
		m.mu.Lock()
		user := m.bgOwner[s.ChatID]
		m.mu.Unlock()
		if user != "" {
			m.publishChatEvent(user, map[string]any{"kind": "subagent", "chat_id": s.ChatID, "subagent": s.summary()})
		}
	}
}

func (m *Module) saveSubagent(ctx context.Context, s subagent, insert bool) error {
	var finished db.NullTime
	if s.FinishedAt != nil {
		finished = db.NT(fromUnixSeconds(*s.FinishedAt))
	}
	_, err := m.st.db.ExecContext(ctx, `INSERT INTO chat_subagents (id, chat_id, description, subagent_type, model, prompt, background, status, result, tool_count, last_activity, activity, task_id, started_at, finished_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(chat_id, id) DO UPDATE SET model = excluded.model, background = excluded.background, status = excluded.status, result = excluded.result,
			tool_count = excluded.tool_count, last_activity = excluded.last_activity, activity = excluded.activity,
			task_id = excluded.task_id, started_at = excluded.started_at, finished_at = excluded.finished_at`,
		s.ID, s.ChatID, s.Description, s.SubagentType, s.Model, s.Prompt, s.Background, s.Status, s.Result, s.ToolCount, s.LastActivity,
		db.J(s.Activity), s.TaskID, db.T(fromUnixSeconds(s.StartedAt)), finished)
	if err != nil {
		if strings.Contains(err.Error(), "FOREIGN KEY") {
			return nil // the chat was deleted meanwhile
		}
		return err
	}
	if insert {
		_, err = m.st.db.ExecContext(ctx, `DELETE FROM chat_subagents WHERE chat_id = ? AND id NOT IN
			(SELECT id FROM chat_subagents WHERE chat_id = ? ORDER BY started_at DESC, id DESC LIMIT ?)`, s.ChatID, s.ChatID, keepSubagents)
	}
	return err
}

func (m *Module) saveSubagentSteps(ctx context.Context, steps []subagentStep) error {
	if len(steps) == 0 {
		return nil
	}
	return m.st.db.Tx(ctx, func(tx *sql.Tx) error {
		// Skips steps whose subagent or chat was deleted meanwhile.
		stmt, err := tx.PrepareContext(ctx, `INSERT INTO chat_subagent_steps (chat_id, subagent_id, id, name, title, status, input, result, parent_id, rev)
			SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, (SELECT COALESCE(MAX(rev), 0) + 1 FROM chat_subagent_steps WHERE chat_id = ?1 AND subagent_id = ?2)
			WHERE EXISTS (SELECT 1 FROM chat_subagents WHERE chat_id = ?1 AND id = ?2)
			ON CONFLICT(chat_id, subagent_id, id) DO UPDATE SET status = excluded.status, rev = excluded.rev,
				input = COALESCE(excluded.input, input), result = COALESCE(excluded.result, result)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for _, s := range steps {
			input := db.JSON[map[string]any]{V: s.Input, Valid: s.Input != nil}
			result := db.JSON[any]{V: s.Result, Valid: s.Result != nil}
			if _, err := stmt.ExecContext(ctx, s.chatID, s.subagentID, s.ID, s.Name, s.Title, s.Status, input, result, s.ParentID); err != nil {
				return err
			}
		}
		return nil
	})
}

// storedJSON is a JSON column passed on as it is.
type storedJSON sql.NullString

func (j *storedJSON) Scan(src any) error { return (*sql.NullString)(j).Scan(src) }

func (j storedJSON) MarshalJSON() ([]byte, error) {
	if !j.Valid {
		return []byte("null"), nil
	}
	return []byte(j.String), nil
}

// getSubagentSteps returns a subagent's tool calls with their input and
// result, those written after revision `since`, and the revision they reach.
// With `more`, there are others after that one.
func (m *Module) getSubagentSteps(w http.ResponseWriter, r *http.Request) error {
	c, err := m.a.Store.GetChat(r.Context(), user(r).ID, r.PathValue("chat_id"))
	if err != nil {
		return err
	}
	since := httpx.QueryInt(r, "since", 0, 0, 0)
	rows, err := m.st.db.QueryContext(r.Context(), `SELECT id, parent_id, name, title, status, input, result, rev FROM chat_subagent_steps
		WHERE chat_id = ? AND subagent_id = ? AND rev > ? ORDER BY rev`, c.ID, r.PathValue("subagent_id"), since)
	if err != nil {
		return err
	}
	defer rows.Close()
	type storedStep struct {
		subagentStep
		Input  storedJSON `json:"input"`
		Result storedJSON `json:"result"`
	}
	steps := []storedStep{}
	size, more := 0, false
	for rows.Next() {
		if size > stepsPage {
			more = true
			break
		}
		var s storedStep
		if err := rows.Scan(&s.ID, &s.ParentID, &s.Name, &s.Title, &s.Status, &s.Input, &s.Result, &since); err != nil {
			return err
		}
		size += len(s.Input.String) + len(s.Result.String)
		steps = append(steps, s)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return httpx.OK(w, map[string]any{"steps": steps, "rev": since, "more": more})
}

// reconcileSubagents marks subagents a previous process left running: they
// died with it.
func (m *Module) reconcileSubagents(ctx context.Context) {
	_, err := m.st.db.ExecContext(ctx, `UPDATE chat_subagents SET status = ?, finished_at = ? WHERE status = ?`, subagentStopped, db.Now(), subagentRunning)
	if err != nil {
		slog.Warn("reconcile subagents", "err", err)
	}
}

const subagentColumns = `id, chat_id, description, subagent_type, model, background, status, result, tool_count, last_activity, task_id, started_at, finished_at`

func scanSubagent(row interface{ Scan(...any) error }, extra ...any) (subagent, error) {
	var s subagent
	var started db.Time
	var finished db.NullTime
	err := row.Scan(append([]any{&s.ID, &s.ChatID, &s.Description, &s.SubagentType, &s.Model, &s.Background, &s.Status, &s.Result,
		&s.ToolCount, &s.LastActivity, &s.TaskID, &started, &finished}, extra...)...)
	s.StartedAt = unixSeconds(started.Time)
	if finished.Valid {
		f := unixSeconds(finished.Time.Time)
		s.FinishedAt = &f
	}
	return s, err
}

// listSubagents returns the chat's subagents, newest first, without prompts
// or activity.
func (m *Module) listSubagents(w http.ResponseWriter, r *http.Request) error {
	c, err := m.a.Store.GetChat(r.Context(), user(r).ID, r.PathValue("chat_id"))
	if err != nil {
		return err
	}
	rows, err := m.st.db.QueryContext(r.Context(), `SELECT `+subagentColumns+` FROM chat_subagents WHERE chat_id = ? ORDER BY started_at DESC, id DESC LIMIT ?`, c.ID, keepSubagents)
	if err != nil {
		return err
	}
	defer rows.Close()
	byID := map[string]subagent{}
	for rows.Next() {
		s, err := scanSubagent(rows)
		if err != nil {
			return err
		}
		byID[s.ID] = s.summary()
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// Live state is fresher than the last flush.
	for _, s := range m.subs.live(c.ID) {
		byID[s.ID] = s.summary()
	}
	out := make([]subagent, 0, len(byID))
	for _, s := range byID {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].StartedAt != out[j].StartedAt {
			return out[i].StartedAt > out[j].StartedAt
		}
		return out[i].ID > out[j].ID
	})
	if len(out) > keepSubagents {
		out = out[:keepSubagents]
	}
	return httpx.OK(w, out)
}

// getSubagent returns one subagent with its prompt and activity log.
func (m *Module) getSubagent(w http.ResponseWriter, r *http.Request) error {
	c, err := m.a.Store.GetChat(r.Context(), user(r).ID, r.PathValue("chat_id"))
	if err != nil {
		return err
	}
	id := r.PathValue("subagent_id")
	if s, ok := m.subs.get(c.ID, id); ok {
		return httpx.OK(w, s)
	}
	s, err := m.storedSubagent(r.Context(), `id = ?`, c.ID, id)
	if errors.Is(err, sql.ErrNoRows) {
		return httpx.NotFound("Subagent not found")
	}
	if err != nil {
		return err
	}
	return httpx.OK(w, s.detail())
}

// storedSubagent reads one subagent of a chat in full; where may end in an
// ORDER BY.
func (m *Module) storedSubagent(ctx context.Context, where, chatID string, args ...any) (subagent, error) {
	var prompt string
	var activity db.JSON[[]subagentActivity]
	s, err := scanSubagent(m.st.db.QueryRowContext(ctx, `SELECT `+subagentColumns+`, prompt, activity FROM chat_subagents WHERE chat_id = ? AND `+where+` LIMIT 1`,
		append([]any{chatID}, args...)...), &prompt, &activity)
	s.Prompt, s.Activity = prompt, activity.V
	return s, err
}

// subagentByTask finds the subagent Claude continues after it left memory. One
// from before task ids were stored goes by its description.
func (m *Module) subagentByTask(chatID, taskID, description string) (subagent, bool) {
	s, err := m.storedSubagent(context.Background(), `(task_id = ? OR (task_id = '' AND description = ? AND description != ''))
		ORDER BY task_id DESC, started_at DESC`, chatID, taskID, description)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		slog.Warn("find continued subagent", "chat", chatID, "err", err)
	}
	return s, err == nil
}
