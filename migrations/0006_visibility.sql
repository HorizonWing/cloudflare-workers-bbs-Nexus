-- ===========================================================================
-- 板块 / 帖子可见性
--
-- 四档：public（所有人）/ member（登录）/ staff（版主+管理员）/ admin（仅管理员）。
-- 帖子上的 visibility 为 NULL 表示继承板块默认值；非 NULL 覆盖板块。
--
-- 与既有 admin_only 的关系：admin_only 是旧语义（= 仅管理员可发/可看），
-- 这里把存量 admin_only = 1 的板块迁成 'admin' 保持行为不变；此后 admin_only
-- 列只作为写侧的兼容镜像，判定一律走 visibility。
-- ===========================================================================

ALTER TABLE categories ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE topics ADD COLUMN visibility TEXT;

UPDATE categories SET visibility = 'admin' WHERE admin_only = 1;

CREATE INDEX IF NOT EXISTS idx_topics_visibility ON topics (visibility);
