-- content_html / body_html 自愈缓存：记录渲染器版本
--
-- 存量行默认 ''，与 RENDERER_VERSION 必然不相等，首次读取时会现算并回写。
ALTER TABLE posts ADD COLUMN renderer_version TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN renderer_version TEXT NOT NULL DEFAULT '';
