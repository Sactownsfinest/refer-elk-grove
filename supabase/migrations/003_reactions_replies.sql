-- Emoji reactions on posts (one row per member + emoji + post)
CREATE TABLE IF NOT EXISTS post_reactions (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID        REFERENCES posts(id)   ON DELETE CASCADE NOT NULL,
  member_id  UUID        REFERENCES members(id) ON DELETE CASCADE NOT NULL,
  emoji      TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, member_id, emoji)
);

-- Replies to posts
CREATE TABLE IF NOT EXISTS post_replies (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID        REFERENCES posts(id)   ON DELETE CASCADE NOT NULL,
  author_id  UUID        REFERENCES members(id) ON DELETE CASCADE NOT NULL,
  content    TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS post_reactions_post_idx ON post_reactions(post_id);
CREATE INDEX IF NOT EXISTS post_replies_post_idx   ON post_replies(post_id, created_at);

-- Realtime, so reactions and replies show up live for everyone
ALTER PUBLICATION supabase_realtime ADD TABLE post_reactions;
ALTER PUBLICATION supabase_realtime ADD TABLE post_replies;

ALTER TABLE post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE post_replies   ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active members can view reactions"
  ON post_reactions FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM members m WHERE m.id = auth.uid() AND m.status = 'active')
  );

CREATE POLICY "Active members can add own reactions"
  ON post_reactions FOR INSERT
  WITH CHECK (
    member_id = auth.uid()
    AND EXISTS (SELECT 1 FROM members m WHERE m.id = auth.uid() AND m.status = 'active')
  );

CREATE POLICY "Members can remove own reactions"
  ON post_reactions FOR DELETE
  USING (member_id = auth.uid());

CREATE POLICY "Active members can view replies"
  ON post_replies FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM members m WHERE m.id = auth.uid() AND m.status = 'active')
  );

CREATE POLICY "Active members can insert replies"
  ON post_replies FOR INSERT
  WITH CHECK (
    author_id = auth.uid()
    AND EXISTS (SELECT 1 FROM members m WHERE m.id = auth.uid() AND m.status = 'active')
  );

CREATE POLICY "Members can delete own replies or admins can delete any"
  ON post_replies FOR DELETE
  USING (
    author_id = auth.uid()
    OR EXISTS (SELECT 1 FROM members m WHERE m.id = auth.uid() AND m.role = 'admin')
  );
