package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agentrove/internal/auth"
	"agentrove/internal/claude"
	"agentrove/internal/httpx"
	"agentrove/internal/models"
)

func cliMsg(typ, parent string, blocks ...map[string]any) claude.Message {
	raw, _ := json.Marshal(map[string]any{"role": typ, "content": blocks})
	m := claude.Message{Type: typ, Message: raw}
	if parent != "" {
		m.ParentToolUseID = &parent
	}
	return m
}

func agentCall(id string, background bool) map[string]any {
	return map[string]any{"type": "tool_use", "id": id, "name": "Agent", "input": map[string]any{
		"description": "Build fixes", "prompt": "Fix the editor", "subagent_type": "builder", "run_in_background": background}}
}

func toolResult(id, text string, isError bool) map[string]any {
	return map[string]any{"type": "tool_result", "tool_use_id": id, "content": text, "is_error": isError}
}

func systemMsg(subtype string, fields map[string]any) claude.Message {
	fields["type"], fields["subtype"] = "system", subtype
	raw, _ := json.Marshal(fields)
	return claude.Message{Type: "system", Subtype: subtype, Raw: raw}
}

func TestForegroundSubagentLogsActivityAndResult(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	r.handle(testChat, cliMsg("user", "a1", map[string]any{"type": "text", "text": "Fix the editor"}))
	r.handle(testChat, cliMsg("assistant", "a1",
		map[string]any{"type": "text", "text": "Looking at the editor\nmore"},
		map[string]any{"type": "tool_use", "id": "t1", "name": "Read", "input": map[string]any{"file_path": "/a.go"}}))
	r.handle(testChat, cliMsg("user", "a1", toolResult("t1", "ok", false)))
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "tool_use", "id": "t2", "name": "Bash", "input": map[string]any{"command": "go test"}}))
	r.handle(testChat, cliMsg("user", "a1", toolResult("t2", "boom", true)))

	s, ok := r.get(testChat, "a1")
	if !ok || s.Status != subagentRunning || s.Prompt != "Fix the editor" || s.SubagentType != "builder" {
		t.Fatalf("spawned subagent = %+v", s)
	}
	if s.ToolCount != 2 || len(s.Activity) != 3 || s.LastActivity != "`go test`" {
		t.Fatalf("activity = %+v", s)
	}
	if s.Activity[0].Text != "Looking at the editor\nmore" || s.Activity[1].Status != "completed" || s.Activity[2].Status != "failed" {
		t.Fatalf("activity entries = %+v", s.Activity)
	}

	r.handle(testChat, cliMsg("user", "", toolResult("a1", "All fixed", false)))
	s, _ = r.get(testChat, "a1")
	if s.Status != subagentCompleted || s.Result != "All fixed" || s.FinishedAt == nil {
		t.Fatalf("finished subagent = %+v", s)
	}
	// Output after it finished is ignored.
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "late"}))
	if s, _ = r.get(testChat, "a1"); len(s.Activity) != 3 {
		t.Fatalf("late output logged: %+v", s.Activity)
	}
	if sum := s.summary(); sum.Prompt != "" || sum.Activity != nil {
		t.Fatalf("summary carries detail: %+v", sum)
	}
}

func TestBackgroundSubagentFinishesOnNotification(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", true)))
	launched := cliMsg("user", "", toolResult("a1", "Async agent launched", false))
	launched.ToolUseResult = json.RawMessage(`{"status":"async_launched","agentId":"ag1"}`)
	r.handle(testChat, launched)
	// The turn ends; a background subagent keeps going.
	r.handle(testChat, claude.Message{Type: "result"})
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "Done: fixed 4 bugs"}))
	s, _ := r.get(testChat, "a1")
	if s.Status != subagentRunning || !s.Background || s.TaskID != "ag1" {
		t.Fatalf("launched subagent = %+v", s)
	}
	r.handle(testChat, systemMsg("task_notification", map[string]any{"task_id": "ag1", "status": "completed", "summary": "Agent done"}))
	s, _ = r.get(testChat, "a1")
	if s.Status != subagentCompleted || s.Result != "Done: fixed 4 bugs" {
		t.Fatalf("notified subagent = %+v", s)
	}
}

func TestBackgroundSubagentFollowsTaskList(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	r.syncTasks(testChat, []backgroundTask{{ID: "task9", Kind: "agent", ToolID: "a1"}})
	r.handle(testChat, claude.Message{Type: "result"})
	s, _ := r.get(testChat, "a1")
	if s.Status != subagentRunning || s.TaskID != "task9" || !s.Background {
		t.Fatalf("listed subagent = %+v", s)
	}
	r.syncTasks(testChat, nil)
	if s, _ = r.get(testChat, "a1"); s.Status != subagentCompleted {
		t.Fatalf("subagent that left the list = %+v", s)
	}
	// A notification still corrects the inferred outcome.
	r.handle(testChat, systemMsg("task_notification", map[string]any{"task_id": "task9", "status": "failed", "summary": "x"}))
	if s, _ = r.get(testChat, "a1"); s.Status != subagentFailed {
		t.Fatalf("corrected subagent = %+v", s)
	}
}

func TestRemoteSubagentLaunchKeepsItsTaskID(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	launched := cliMsg("user", "", toolResult("a1", "Remote agent launched", false))
	launched.ToolUseResult = json.RawMessage(`{"status":"remote_launched","taskId":"rt1"}`)
	r.handle(testChat, launched)
	r.handle(testChat, claude.Message{Type: "result"})
	s, _ := r.get(testChat, "a1")
	if s.Status != subagentRunning || !s.Background || s.TaskID != "rt1" {
		t.Fatalf("remote subagent = %+v", s)
	}
}

func TestListedForegroundSubagentFinishesWithItsAnswer(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "Checking"}))
	// The task list shows foreground agents too.
	r.syncTasks(testChat, []backgroundTask{{ID: "task9", Kind: "agent", ToolID: "a1"}})
	answered := cliMsg("user", "", toolResult("a1", "Real answer", false))
	answered.ToolUseResult = json.RawMessage(`{"status":"completed"}`)
	r.handle(testChat, answered)
	s, _ := r.get(testChat, "a1")
	if s.Status != subagentCompleted || s.Result != "Real answer" || s.FinishedAt == nil {
		t.Fatalf("answered subagent = %+v", s)
	}
	// Leaving the list afterwards doesn't touch it.
	r.syncTasks(testChat, nil)
	if s, _ = r.get(testChat, "a1"); s.Status != subagentCompleted || s.Result != "Real answer" {
		t.Fatalf("after leaving the list = %+v", s)
	}
}

func TestLateAnswerReplacesInferredResult(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "Checking"}))
	r.syncTasks(testChat, []backgroundTask{{ID: "task9", Kind: "agent", ToolID: "a1"}})
	r.syncTasks(testChat, nil)
	if s, _ := r.get(testChat, "a1"); s.Status != subagentCompleted || s.Result != "Checking" {
		t.Fatalf("inferred subagent = %+v", s)
	}
	r.handle(testChat, cliMsg("user", "", toolResult("a1", "All fixed", false)))
	s, _ := r.get(testChat, "a1")
	if s.Status != subagentCompleted || s.Result != "All fixed" {
		t.Fatalf("answered subagent = %+v", s)
	}
	// A failed result doesn't replace it, nor bring it back to running.
	r.handle(testChat, cliMsg("user", "", toolResult("a1", "boom", true)))
	if s, _ = r.get(testChat, "a1"); s.Status != subagentCompleted || s.Result != "All fixed" {
		t.Fatalf("after error result = %+v", s)
	}
}

func TestSubagentsStopWithTurnOrProcess(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("fg", false), agentCall("bg", true)))
	r.handle(testChat, claude.Message{Type: "result"})
	if s, _ := r.get(testChat, "fg"); s.Status != subagentStopped {
		t.Fatalf("foreground subagent after its turn = %+v", s)
	}
	if s, _ := r.get(testChat, "bg"); s.Status != subagentRunning {
		t.Fatalf("background subagent after its turn = %+v", s)
	}
	r.stopAll(testChat)
	if s, _ := r.get(testChat, "bg"); s.Status != subagentStopped {
		t.Fatalf("background subagent after process exit = %+v", s)
	}
}

func TestNestedSubagentWorkJoinsItsRoot(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "tool_use", "id": "n1", "name": "Agent", "input": map[string]any{"description": "inner"}}))
	r.handle(testChat, cliMsg("assistant", "n1", map[string]any{"type": "tool_use", "id": "t1", "name": "Grep", "input": map[string]any{"pattern": "x"}}))
	s, _ := r.get(testChat, "a1")
	if s.ToolCount != 2 || s.Activity[1].Name != "Grep" {
		t.Fatalf("nested activity = %+v", s.Activity)
	}
	if _, ok := r.get(testChat, "n1"); ok {
		t.Fatal("nested agent listed as its own subagent")
	}
}

// What the CLI prints when Claude continues a finished subagent: the same task
// id, started by the SendMessage call, and messages under the first Agent call.
func TestFinishedSubagentContinues(t *testing.T) {
	for name, between := range map[string]func(*Module){
		"at once": func(*Module) {},
		"after it left memory": func(m *Module) {
			m.flushSubagents(context.Background())
			m.subs.now = func() time.Time { return time.Now().Add(2 * subagentGrace) }
			m.flushSubagents(context.Background())
			if _, ok := m.subs.get(testChat, "a1"); ok {
				t.Fatal("still in memory")
			}
		},
		"stored without its task id": func(m *Module) {
			m.flushSubagents(context.Background())
			if _, err := m.st.db.Exec(`UPDATE chat_subagents SET task_id = ''`); err != nil {
				t.Fatal(err)
			}
			m.subs = newSubagentTracker()
			m.subs.load = m.subagentByTask
		},
	} {
		t.Run(name, func(t *testing.T) {
			m, d := newTestModule(t)
			say := func(msg claude.Message) { m.onSessionMessage(testChat, msg) }
			list := func(run string) {
				tasks := []map[string]any{}
				if run != "" {
					tasks = append(tasks, map[string]any{"task_id": "ag1", "run_id": run, "task_type": "local_agent", "description": "Build fixes"})
				}
				say(systemMsg("background_tasks_changed", map[string]any{"tasks": tasks}))
			}
			task := func(subtype, run, tool string, more map[string]any) {
				more["task_id"], more["run_id"], more["tool_use_id"], more["task_type"], more["description"] = "ag1", run, tool, "local_agent", "Build fixes"
				say(systemMsg(subtype, more))
			}
			m.attached[testChat] = &turn{in: newInbox()}

			say(cliMsg("assistant", "", agentCall("a1", false)))
			task("task_started", "r1", "a1", map[string]any{"prompt": "Fix the editor"})
			say(cliMsg("assistant", "a1", map[string]any{"type": "tool_use", "id": "t1", "name": "Bash", "input": map[string]any{"command": "sleep 99"}}))
			task("task_notification", "r1", "a1", map[string]any{"status": "completed", "summary": "First answer"})
			s, _ := m.subs.get(testChat, "a1")
			if s.Status != subagentCompleted || s.Result != "First answer" {
				t.Fatalf("first run = %+v", s)
			}
			between(m)

			say(cliMsg("assistant", "", map[string]any{"type": "tool_use", "id": "m1", "name": "SendMessage", "input": map[string]any{"to": "ag1", "message": "Now the tests"}}))
			list("r2")
			task("task_started", "r2", "m1", map[string]any{"prompt": "Now the tests"})
			resumed := cliMsg("user", "", toolResult("m1", "{}", false))
			resumed.ToolUseResult = json.RawMessage(`{"success":true,"resumedAgentId":"ag1","pin":{"id":"ag1"}}`)
			say(resumed)
			task("task_notification", "r1", "a1", map[string]any{"status": "failed"}) // late, of the first run
			say(claude.Message{Type: "result"})
			s, ok := m.subs.get(testChat, "a1")
			if !ok || s.Status != subagentRunning || !s.Background || s.TaskID != "ag1" || s.FinishedAt != nil || s.Result != "" || s.Prompt != "Fix the editor" {
				t.Fatalf("continued = %+v", s)
			}
			var log []string
			for _, a := range s.Activity {
				log = append(log, a.Kind+":"+firstNonEmpty(a.Text, a.Status))
			}
			if got := strings.Join(log, " | "); got != "tool:failed | text:First answer | message:Now the tests" {
				t.Fatalf("log = %s", got)
			}

			say(cliMsg("assistant", "", map[string]any{"type": "tool_use", "id": "m2", "name": "SendMessage", "input": map[string]any{"to": "ag1", "message": "And the docs"}}))
			queued := cliMsg("user", "", toolResult("m2", "{}", false))
			queued.ToolUseResult = json.RawMessage(`{"success":true,"queuedForAgent":true,"pin":{"id":"ag1"}}`)
			say(queued)
			say(cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "Second answer"}))
			task("task_notification", "r2", "m1", map[string]any{"status": "completed", "summary": "x"})
			list("")
			// The queued message came too late, so it starts a run of its own.
			list("r3")
			task("task_started", "r3", "m2", map[string]any{"prompt": "And the docs"})
			s, _ = m.subs.get(testChat, "a1")
			if n := len(s.Activity); s.Status != subagentRunning || n != 5 || s.Activity[3].Text != "And the docs" {
				t.Fatalf("third run = %+v", s)
			}
			list("") // and ends without a notification
			m.flushSubagents(context.Background())
			var status, taskID string
			var rows int
			if err := d.QueryRow(`SELECT status, task_id, (SELECT COUNT(1) FROM chat_subagents) FROM chat_subagents WHERE id = 'a1'`).Scan(&status, &taskID, &rows); err != nil {
				t.Fatal(err)
			}
			if status != subagentCompleted || taskID != "ag1" || rows != 1 {
				t.Fatalf("stored %s %s, %d rows", status, taskID, rows)
			}
		})
	}
}

// The CLI frames a report for the model; the structured result has it plain.
func TestAnswerIsTheReportWithoutItsFrame(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	done := cliMsg("user", "", toolResult("a1", "[Subagent hand-back] …\n  All fixed\nagentId: ag1", false))
	done.ToolUseResult = json.RawMessage(`{"status":"completed","agentId":"ag1","content":[{"type":"text","text":"All fixed"}]}`)
	r.handle(testChat, done)
	if s, _ := r.get(testChat, "a1"); s.Result != "All fixed" || s.TaskID != "ag1" || s.Status != subagentCompleted {
		t.Fatalf("answered subagent = %+v", s)
	}
}

func TestSubagentModelFollowsItsReplies(t *testing.T) {
	r := newSubagentTracker()
	call := agentCall("a1", false)
	call["input"].(map[string]any)["model"] = "haiku"
	r.handle(testChat, cliMsg("assistant", "", call))
	if s, _ := r.get(testChat, "a1"); s.Model != "haiku" {
		t.Fatalf("spawned model = %q", s.Model)
	}
	reply := func(parent, model string) claude.Message {
		raw, _ := json.Marshal(map[string]any{"role": "assistant", "model": model, "content": []map[string]any{
			{"type": "tool_use", "id": parent + model, "name": "Agent", "input": map[string]any{}}}})
		return claude.Message{Type: "assistant", Message: raw, ParentToolUseID: &parent}
	}
	r.handle(testChat, reply("a1", "claude-haiku-5-5"))
	r.handle(testChat, reply("a1", "<synthetic>"))
	// The nested agent's own model isn't its root's.
	r.handle(testChat, reply("a1claude-haiku-5-5", "claude-opus-5-5"))
	if s, _ := r.get(testChat, "a1"); s.Model != "claude-haiku-5-5" {
		t.Fatalf("model = %q", s.Model)
	}
}

func TestSubagentActivityIsCapped(t *testing.T) {
	r := newSubagentTracker()
	r.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	long := strings.Repeat("x", maxSubagentText*2)
	for i := 0; i < maxSubagentActivity+20; i++ {
		r.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": long}))
	}
	s, _ := r.get(testChat, "a1")
	if len(s.Activity) != maxSubagentActivity || len([]rune(s.Activity[0].Text)) != maxSubagentText+1 {
		t.Fatalf("activity len %d, text len %d", len(s.Activity), len([]rune(s.Activity[0].Text)))
	}
}

func TestSubagentsPersistAndReconcile(t *testing.T) {
	m, d := newTestModule(t)
	ctx := context.Background()
	call := agentCall("a1", true)
	call["input"].(map[string]any)["model"] = "sonnet"
	m.subs.handle(testChat, cliMsg("assistant", "", call))
	m.subs.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "text", "text": "working"}))
	m.flushSubagents(ctx)
	if subs, _ := m.subs.takeDirty(); len(subs) != 0 {
		t.Fatalf("flush left %d dirty", len(subs))
	}
	var status, activity, prompt, model string
	if err := d.QueryRow(`SELECT status, activity, prompt, model FROM chat_subagents WHERE chat_id = ? AND id = 'a1'`, testChat).Scan(&status, &activity, &prompt, &model); err != nil {
		t.Fatal(err)
	}
	if status != subagentRunning || !strings.Contains(activity, "working") || prompt != "Fix the editor" || model != "sonnet" {
		t.Fatalf("stored %s %s %s %s", status, activity, prompt, model)
	}
	m.reconcileSubagents(ctx)
	if err := d.QueryRow(`SELECT status FROM chat_subagents WHERE id = 'a1'`).Scan(&status); err != nil || status != subagentStopped {
		t.Fatalf("reconciled status %q, %v", status, err)
	}
}

// A subagent's view has every tool call in full, images included, and picks up
// only what changed since it last asked.
func TestSubagentStepsKeepInputAndResult(t *testing.T) {
	m, d := newTestModule(t)
	withApp(m, d)
	ctx := context.Background()
	type page struct {
		Rev   int
		More  bool
		Steps []struct {
			ID, Status string
			ParentID   *string `json:"parent_id"`
			Input      map[string]any
			Result     any
		}
	}
	get := func(since int) page {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/?since=%d", since), nil)
		r.SetPathValue("chat_id", testChat)
		r.SetPathValue("subagent_id", "a1")
		r = r.WithContext(auth.WithUser(r.Context(), &models.User{ID: testUser}))
		w := httptest.NewRecorder()
		httpx.Wrap(m.getSubagentSteps)(w, r)
		var p page
		if err := json.Unmarshal(w.Body.Bytes(), &p); err != nil || w.Code != http.StatusOK {
			t.Fatalf("steps: %d %v", w.Code, err)
		}
		return p
	}

	m.subs.handle(testChat, cliMsg("assistant", "", agentCall("a1", false)))
	m.subs.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "thinking", "thinking": "Tests first."},
		map[string]any{"type": "tool_use", "id": "t1", "name": "Bash", "input": map[string]any{"command": "go test ./..."}}, agentCall("n1", false)))
	m.subs.handle(testChat, cliMsg("assistant", "n1", map[string]any{"type": "tool_use", "id": "t2", "name": "Read", "input": map[string]any{"file_path": "/a"}}))
	m.flushSubagents(ctx)
	if s, _ := m.subs.get(testChat, "a1"); s.Activity[0].Kind != "thinking" || s.Activity[0].Text != "Tests first." {
		t.Fatalf("activity = %+v", s.Activity)
	}
	first := get(0)
	if len(first.Steps) != 3 || first.Steps[0].Input["command"] != "go test ./..." || first.Steps[0].Result != nil {
		t.Fatalf("started = %+v", first)
	}
	if p := first.Steps[2].ParentID; p == nil || *p != "n1" || first.Steps[0].ParentID != nil {
		t.Fatalf("nested step's parent = %v", p)
	}

	image := map[string]any{"type": "image", "source": map[string]any{"type": "base64", "media_type": "image/png", "data": strings.Repeat("A", maxStepString+10)}}
	m.subs.handle(testChat, cliMsg("user", "a1", map[string]any{"type": "tool_result", "tool_use_id": "t1", "content": []any{
		map[string]any{"type": "text", "text": strings.Repeat("é", maxStepString+10)}, image}}))
	m.flushSubagents(ctx)
	next := get(first.Rev)
	if len(next.Steps) != 1 || next.Steps[0].ID != "t1" || next.Steps[0].Status != "completed" || next.Steps[0].Input["command"] != "go test ./..." {
		t.Fatalf("changed = %+v", next.Steps)
	}
	blocks := next.Steps[0].Result.([]any)
	text := blocks[0].(map[string]any)["text"].(string)
	data := blocks[1].(map[string]any)["source"].(map[string]any)["data"].(string)
	if len([]rune(text)) != maxStepString+1 || len(data) != maxStepString+10 {
		t.Fatalf("text %d runes, image %d bytes", len([]rune(text)), len(data))
	}
	if last := get(next.Rev); len(last.Steps) != 0 || last.Rev != next.Rev {
		t.Fatalf("nothing new = %+v", last)
	}

	// Big ones come in several replies.
	big := strings.Repeat("A", stepsPage/2+1)
	for i := range 5 {
		id := fmt.Sprintf("b%d", i)
		m.subs.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "tool_use", "id": id, "name": "Read", "input": map[string]any{}}))
		m.subs.handle(testChat, cliMsg("user", "a1", map[string]any{"type": "tool_result", "tool_use_id": id, "content": []any{
			map[string]any{"type": "image", "source": map[string]any{"type": "base64", "media_type": "image/png", "data": big}}}}))
	}
	m.flushSubagents(ctx)
	seen, pages := map[string]bool{}, 0
	for p := (page{Rev: next.Rev, More: true}); p.More; pages++ {
		p = get(p.Rev)
		for _, s := range p.Steps {
			seen[s.ID] = true
		}
	}
	if len(seen) != 5 || pages != 3 {
		t.Fatalf("%d steps in %d replies", len(seen), pages)
	}

	// Steps that can't be saved wait for the next flush.
	m.subs.handle(testChat, cliMsg("assistant", "a1", map[string]any{"type": "tool_use", "id": "late", "name": "Read", "input": map[string]any{}}))
	if _, err := d.Exec(`ALTER TABLE chat_subagent_steps RENAME TO away`); err != nil {
		t.Fatal(err)
	}
	m.flushSubagents(ctx)
	if _, err := d.Exec(`ALTER TABLE away RENAME TO chat_subagent_steps`); err != nil {
		t.Fatal(err)
	}
	m.flushSubagents(ctx)
	var saved int
	if err := d.QueryRow(`SELECT COUNT(1) FROM chat_subagent_steps WHERE id = 'late'`).Scan(&saved); err != nil || saved != 1 {
		t.Fatalf("late step saved %d times, %v", saved, err)
	}

	// They go with their chat.
	if _, err := d.Exec(`DELETE FROM chats WHERE id = ?`, testChat); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := d.QueryRow(`SELECT COUNT(1) FROM chat_subagent_steps`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("%d steps left, %v", n, err)
	}
}
