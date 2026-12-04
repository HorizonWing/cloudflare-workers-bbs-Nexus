-- ===========================================================================
-- 主题关注 + 账号草稿
--
-- 1. topic_follows：关注主题后，该主题下的新回复会进入通知列表。
--    与 bookmarks（收藏）刻意分开：收藏是「我自己的阅读清单」，
--    关注是「有动静就通知我」，两者语义不同，用户经常只需要其中一个。
-- 2. drafts：把原本只存在浏览器 localStorage 的草稿同步到账号下，
--    换设备 / 清缓存也不丢；无账号时前端保持原来的本地行为。
-- ===========================================================================

CREATE TABLE IF NOT EXISTS topic_follows (
  user_id    TEXT NOT NULL,
  topic_id   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, topic_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_topic ON topic_follows (topic_id);
CREATE INDEX IF NOT EXISTS idx_follows_user ON topic_follows (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS drafts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  -- new = 发布主题，reply = 主题回复，edit = 编辑既有内容
  kind       TEXT NOT NULL DEFAULT 'new',
  -- reply / edit 关联的主题或楼层；new 为空
  topic_id   INTEGER,
  post_id    INTEGER,
  title      TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- 同一用户同一场景只保留一份草稿（发布主题按板块无关，回复按主题区分）
CREATE UNIQUE INDEX IF NOT EXISTS idx_drafts_slot
  ON drafts (user_id, kind, COALESCE(topic_id, 0), COALESCE(post_id, 0));
CREATE INDEX IF NOT EXISTS idx_drafts_user ON drafts (user_id, updated_at DESC);
