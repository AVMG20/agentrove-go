-- When the user settled the chat: done with for now, out of the sidebar's main
-- list until its next turn. NULL is not settled. It takes the place of
-- archiving, which hid a chat and deleted it after 90 days: archived chats
-- become settled ones, kept like any other. archived_at stays behind unused, so
-- the release before this one still runs on the database.
ALTER TABLE chats ADD COLUMN settled_at TEXT;
UPDATE chats SET settled_at = archived_at, archived_at = NULL WHERE archived_at IS NOT NULL;
