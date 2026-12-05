# 执行计划：可见性分段按钮 + 发帖默认公开

Active task: `.trellis/tasks/12-05-visibility-ui-chips`

## 1. 组件

- [ ] 新建 `src/views/visibility.ts`：`visibilityChips()`，radiogroup 结构、无 JS 可用
- [ ] 导出 `VISIBILITY_ICONS: Record<Visibility, string>` 便于别处复用

## 2. 发帖页

- [ ] `composePage` 增加 `defaultVisibility` 参数，替换 `<select id="visibility">` 为 chips
- [ ] `topic.ts` POST `/new`：默认值改为板块默认；越权 403；比板块更开放的静默收敛（不再 400）
- [ ] `/new` GET 计算 `defaultVisibility`

## 3. 详情页

- [ ] `moderateMenu` 下拉 → chips（`allowInherit` 打开）
- [ ] 保留保存按钮，不自动提交

## 4. 样式

- [ ] `public/app.css` 新增 `.vis-fieldset/.vis-chips/.vis-chip/.vis-inherit`
- [ ] 375px 宽检查不溢出

## 5. 增强（可为空）

- [ ] `app.js`：板块下拉 change → 联动 chips 默认值

## 6. 校验

- [ ] 普通成员 `/new`：默认选「公开」；板块默认 member 时默认选「登录可见」
- [ ] 提交 public 而板块 member → 入库 NULL（继承），200
- [ ] 普通成员视图不含 staff/admin chip；伪造 POST 越权仍 403
- [ ] 详情页作者切换档位回显正确
- [ ] zh/en 文案齐全；`npm run typecheck`
- [ ] 375px 截图或 DOM 检查

## 7. 收尾

- [ ] 本地 main commit（不 push）
- [ ] 干净 worktree 快照 `npx wrangler deploy`
- [ ] 线上验证：`/new` 默认公开、受限板块收敛、详情页切换
