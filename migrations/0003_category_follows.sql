-- ===========================================================================
-- 板块关注 + 通知限频
--
-- 1. category_follows：关注板块后，该板块有新主题时进通知列表。
--    与 topic_follows 分表：板块关注是「长期订阅」，量级通常比主题关注大，
--    独立索引便于按板块聚合；语义也不同（主题关注只针对一个帖子）。
-- 2. category_follow_digest：板块关注的通知限频。
--    大板块一小时冒出十几个主题时逐条通知会淹没用户。
--    这里按 (user, category) 记「上次通知时间」，同一板块在窗口期内只发一次，
--    既不失联也不刷屏；用户点进板块能看到窗口内的全部新主题。
-- ===========================================================================

CREATE TABLE IF NOT EXISTS category_follows (
  user_id     TEXT NOT NULL,
  category_id INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_cat_follows_category ON category_follows (category_id);
CREATE INDEX IF NOT EXISTS idx_cat_follows_user ON category_follows (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS category_follow_digest (
  user_id       TEXT NOT NULL,
  category_id   INTEGER NOT NULL,
  -- 上一次为该用户推送该板块的时间（毫秒）；窗口内的新主题不再单独推送
  last_notified INTEGER NOT NULL,
  PRIMARY KEY (user_id, category_id)
);
