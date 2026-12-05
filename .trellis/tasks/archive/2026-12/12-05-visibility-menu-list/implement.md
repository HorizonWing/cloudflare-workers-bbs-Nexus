# 执行计划：可见性竖列表

## 1. 组件

- [ ] `src/views/visibility.ts` 新增 `visibilityListForm()`（`name=visibility` 的提交按钮行）
- [ ] 复用 `VISIBILITY_ICONS` 与 `canPostAt` 过滤

## 2. 视图替换

- [ ] `views/pages.ts` `moderateMenu`：chips 表单 → `visibilityListForm`，去掉保存按钮
- [ ] `views/admin.ts` `topicVisibilityForm`：`<select>` → `visibilityListForm`，带 q/status 隐藏字段
- [ ] 保留板块弹窗的 `<select>` 与发帖页的 chips

## 3. 样式

- [ ] `public/app.css` 新增 `.vis-list` / `.vis-list-item` / `.is-current` / `.vis-list-check`
- [ ] 移除不再使用的 `.vis-inherit`（若详情页不再用）或保留给未来

## 4. 校验

- [ ] 详情页：当前项高亮、点击即提交、回显正确
- [ ] 后台帖子行：点击即生效，q/status 保留
- [ ] 普通成员只见三行
- [ ] 204px 面板无横向溢出（DevTools 量 `scrollWidth`）
- [ ] zh/en 文案；`npm run typecheck`

## 5. 收尾

- [ ] 本地 main commit（不 push）
- [ ] 干净 worktree 部署
- [ ] 线上截图确认
