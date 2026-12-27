-- Whether a message sent while an agent works interrupts it right away, rather
-- than waiting for its current step (Claude) or turn (other agents) to end.
ALTER TABLE user_settings ADD COLUMN send_right_away INTEGER NOT NULL DEFAULT 1;
