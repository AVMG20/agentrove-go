-- The CLI's task id of a subagent, which stays the same when Claude continues
-- it with a message later on.
ALTER TABLE chat_subagents ADD COLUMN task_id TEXT NOT NULL DEFAULT '';
