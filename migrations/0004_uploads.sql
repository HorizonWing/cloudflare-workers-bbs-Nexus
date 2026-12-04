-- ===========================================================================
-- 站内图片上传
--
-- 对象本体存 R2（binding UPLOADS，bucket cf-bbs-uploads），这里只存元数据：
--   - key 是随机生成的（不改用原始文件名），避免路径可猜、也避免同名覆盖
--   - uploader_id 记录上传者，便于后续清理 / 追责 / 限额统计
--   - 删除帖子不级联删图片：一张图可能被多处引用，等清理任务按 created_at 处理
-- ===========================================================================

CREATE TABLE IF NOT EXISTS uploads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  -- R2 对象键，形如 2026/12/ab12cd34ef56.webp
  key         TEXT NOT NULL UNIQUE,
  uploader_id TEXT NOT NULL,
  -- 原始文件名，仅用于展示与排查，不参与路径
  filename    TEXT NOT NULL DEFAULT '',
  mime        TEXT NOT NULL DEFAULT '',
  bytes       INTEGER NOT NULL DEFAULT 0,
  width       INTEGER,
  height      INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploads_uploader ON uploads (uploader_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_uploads_created ON uploads (created_at DESC);
