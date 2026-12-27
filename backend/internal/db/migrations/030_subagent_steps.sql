-- What each tool call of a subagent was given and returned, so its thread
-- reads like the main one. Apart from chat_subagents, whose activity log is
-- rewritten on every flush.
CREATE TABLE chat_subagent_steps (
    chat_id TEXT NOT NULL,
    subagent_id TEXT NOT NULL,
    id TEXT NOT NULL,
    -- The Agent call of a nested subagent whose work this is.
    parent_id TEXT,
    name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    -- Goes up with every write, so an open view asks only for what is new.
    rev INTEGER NOT NULL,
    input TEXT,
    result TEXT,
    PRIMARY KEY (chat_id, subagent_id, id),
    FOREIGN KEY (chat_id, subagent_id) REFERENCES chat_subagents(chat_id, id) ON DELETE CASCADE
);
-- Finds the newest steps without reading through every earlier output.
CREATE INDEX idx_chat_subagent_steps_rev ON chat_subagent_steps(chat_id, subagent_id, rev);
