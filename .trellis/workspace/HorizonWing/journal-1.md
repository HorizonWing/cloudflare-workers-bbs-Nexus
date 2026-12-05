# Journal - HorizonWing (Part 1)

> AI development session journal
> Started: 2026-12-04

---



## Session 1: 帖子四级可见性与权限收口
<!-- trellis-session: v=2 fp=6c0e9962224d9394 -->

**Date**: 2026-12-05
**Task**: 帖子四级可见性与权限收口
**Branch**: `main`

### Summary

为板块与帖子引入 public/member/staff/admin 四级可见性：迁移 0006、新增 lib/visibility.ts 判定内核、db.ts 全部列表查询接 viewer、详情页区分跳登录与 403、feed/sitemap/API 收口、发帖与后台可设可见性且服务端强制不低于板块默认。本地四档矩阵与 API 拦截验证通过；线上已迁移并部署（Version 78e92094），匿名访问受限帖跳登录、公告板块 404、feed 与 sitemap 无受限内容。遗留：/media/:key 未与帖子绑定；feed/sitemap 有 5-10 分钟公开缓存。

### Git Commits

| Hash | Message |
|------|---------|
| `65257d4` | feat(visibility): 板块与帖子四级可见性 + 读取收口 |
| `7dd235d` | docs(spec): 记录可见性收口约定与本地验证矩阵 |

### Status

[OK] **Completed**


## Session 2: 可见性分段按钮与发帖默认公开
<!-- trellis-session: v=2 fp=cac397398266369b -->

**Date**: 2026-12-05
**Task**: 可见性分段按钮与发帖默认公开
**Branch**: `main`

### Summary

可见性控件从下拉改为带图标的分段按钮（radiogroup，无 JS 可用）：发帖页默认选中板块默认值（普通板块即 public）并显式入库，板块切换联动预选；详情页操作菜单同步换成 chips，继承板块作为独立文字项。服务端把「比板块更开放」的提交由 400 改为静默收敛，越权仍 403。375px 验证自动换行不溢出，zh/en 文案齐全；已部署线上（Version f4f2a152）。

### Git Commits

| Hash | Message |
|------|---------|
| `caa76f2` | feat(visibility): 可见性改为分段按钮，发帖默认公开 |

### Status

[OK] **Completed**


## Session 3: 可见性下拉改为竖列表
<!-- trellis-session: v=2 fp=2bf23c88cbce5dd0 -->

**Date**: 2026-12-05
**Task**: 可见性下拉改为竖列表
**Branch**: `main`

### Summary

分段按钮在 208px 下拉面板里会被截断，改为竖列表：每行图标+档位名+对勾，行本身即提交按钮，去掉保存按钮。详情页操作菜单与后台帖子行都换用 visibilityListForm；后台行内面板加宽到 224px 并改为向上展开，避免底部行溢出视口。发帖页仍保留分段按钮。已在浅/深色与中英文下验证，线上部署 Version 1eb78002。

### Git Commits

| Hash | Message |
|------|---------|
| `8ffb0d0` | fix(visibility): 下拉里改为竖列表，点击即生效 |

### Status

[OK] **Completed**
