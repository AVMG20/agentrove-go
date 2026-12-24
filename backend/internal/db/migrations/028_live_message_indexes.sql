-- Rows keep role, deleted_at, created_at and stream_status after content_render,
-- which can be megabytes: reading any of them walks the render's overflow
-- pages. These answer the hot lookups from the index instead: a chat's live
-- messages in list order (history pages, search), and the messages a
-- stopped API left in progress (read at every start, else a full scan).
CREATE INDEX IF NOT EXISTS idx_messages_chat_live ON messages(chat_id, created_at, id, role) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_messages_in_progress ON messages(id) WHERE stream_status = 'in_progress' AND deleted_at IS NULL;
