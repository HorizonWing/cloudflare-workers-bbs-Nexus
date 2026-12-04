-- ===========================================================================
-- 帖子表情反应
--
-- 与 likes（点赞）分开：点赞是「支持」，反应是「态度」，语义不同，
-- 而且点赞已经有既有的计数列与历史数据，混进同一张表会让两边都变复杂。
--
-- 约束：同一用户在同一楼层上，每种表情最多一条记录，可以切换（换表情 = 删旧插新）。
-- 目标暂时只支持 post；表里保留 target_type 以便以后扩到主题。
-- ===========================================================================

CREATE TABLE IF NOT EXISTS reactions (
  user_id     TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'post',
  target_id   INTEGER NOT NULL,
  emoji       TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, target_type, target_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_reactions_target ON reactions (target_type, target_id, emoji);
