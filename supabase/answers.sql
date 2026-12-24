-- One row per answer, in every mode. This feeds the account page (recall after a
-- gap, progress over time, results by mode and question type) and fits review
-- intervals to how fast each person forgets.
-- Run this in the Supabase SQL editor, after srs.sql.

CREATE TABLE IF NOT EXISTS user_answers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  prompt_type text NOT NULL,     -- 'country' | 'capital'
  mode text NOT NULL,            -- 'daily', 'mistakes', 'check', 'country', …
  format text NOT NULL,          -- 'typed' | 'locate' | 'flag' | 'reverse'
  correct boolean NOT NULL,
  hint_used boolean NOT NULL DEFAULT false,
  time_ms integer NOT NULL,
  elapsed_days real,             -- days since the item was last seen; null if new
  stability_before real,         -- the memory card going in; null if new
  stability_after real,          -- and coming out; null for flags, which have no card
  confused_with text,            -- the item a wrong answer actually named
  at bigint NOT NULL             -- epoch ms
);

CREATE INDEX IF NOT EXISTS user_answers_recent_idx ON user_answers (user_id, at DESC);

ALTER TABLE user_answers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own answers"
  ON user_answers FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own answers"
  ON user_answers FOR INSERT WITH CHECK (auth.uid() = user_id);
