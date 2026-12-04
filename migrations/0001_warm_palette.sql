-- ===========================================================================
-- 主题改版：把默认板块配色从旧的冷色调迁移到暖色系
--
-- 说明：categories.color 是建站时写入数据库的，只改 seed.sql 不会影响
-- 已经上线的站点。这里按「旧色 → 新色」精确映射，只覆盖仍是旧默认值的行，
-- 管理员手工调过的颜色不受影响。
-- ===========================================================================

UPDATE categories SET color = '#cc785c' WHERE color = '#6366f1'; -- 综合讨论
UPDATE categories SET color = '#c9752f' WHERE color = '#f97316'; -- 站点公告
UPDATE categories SET color = '#5db8a6' WHERE color = '#0ea5e9'; -- 技术分享
UPDATE categories SET color = '#6b8f5e' WHERE color = '#10b981'; -- 问答求助
UPDATE categories SET color = '#9b6a7d' WHERE color = '#a855f7'; -- 资源分享
UPDATE categories SET color = '#b3564f' WHERE color = '#ec4899'; -- 灌水闲聊
