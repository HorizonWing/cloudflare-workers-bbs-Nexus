# 设计：可见性竖列表（下拉内）

## 1. 组件

在 `src/views/visibility.ts` 增加 `visibilityListForm(...)`，替换详情页里的 chips 表单：

```ts
visibilityListForm(ctx, {
  action: string,        // 表单 POST 地址
  current: string,       // 当前值：'' 表示继承
  idPrefix: string,
  hidden?: Record<string, string>,  // 额外隐藏字段（后台的 q/status）
  extraFieldName?: string,          // 默认 visibility
}): string
```

产出：

```html
<form method="post" action="...">
  <input type="hidden" name="_csrf">
  <div class="vis-list" role="group" aria-label="可见性">
    <button class="vis-list-item is-current" type="submit" name="visibility" value=""
            aria-current="true">
      <span class="vis-list-icon">[globe/…]</span>
      <span class="vis-list-label">继承板块（默认）</span>
      <span class="vis-list-check">[check]</span>
    </button>
    ...
  </div>
</form>
```

- 行的顺序：继承板块（默认）在前，然后 public → member → staff → admin
  （按 `VISIBILITIES` 与权限过滤）。
- 权限过滤：与现有 `canPostAt` 一致；普通成员只出继承/公开/登录三行。
- 每个按钮同时是提交按钮：`name=visibility`，浏览器会带上被点击按钮的 value。
  这样无需 JS，也不用额外的保存按钮。
- 「继承」行 value 为空串——注意空串也会提交，服务端现有逻辑 `wanted = String(form.get('visibility') || '')`
  已能处理（空 → 恢复继承）。

## 2. 服务端

- `POST /moderate/topic/:id`（action=visibility）：无需改动，空值已是「恢复继承」。
- `POST /admin/topics/:id/visibility`：无需改动。
- 详情页的重定向带 `flash=visibility.saved`，与现在一致。

## 3. 视图改动

| 位置 | 现状 | 改为 |
|---|---|---|
| `views/pages.ts` `moderateMenu` | chips + 保存按钮 | `visibilityListForm` |
| `views/admin.ts` `topicVisibilityForm` | `<select>` + 保存按钮 | `visibilityListForm`（带 q/status 隐藏字段） |
| `views/admin.ts` 板块弹窗 | `<select>` | 不动 |
| `views/pages.ts` `composePage` | chips | 不动 |

## 4. CSS

```css
.vis-list { display: flex; flex-direction: column; gap: 2px; }
.vis-list-item {
  display: flex; align-items: center; gap: 9px;
  width: 100%; padding: 8px 9px; border: 0; border-radius: 8px;
  background: none; color: var(--text-2); font-size: 13.5px;
  text-align: left; cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.vis-list-item:hover { background: var(--surface-3); color: var(--text); }
.vis-list-item.is-current {
  color: var(--primary-text); background: var(--primary-soft); font-weight: 600;
}
.vis-list-icon { display: inline-flex; flex-shrink: 0; opacity: 0.85; }
.vis-list-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.vis-list-check { flex-shrink: 0; opacity: 0; }
.vis-list-item.is-current .vis-list-check { opacity: 1; }
```

- 与 `.dropdown-item` 视觉接近，但多了一个右侧对勾与 `is-current` 底色，形成明确的分组。
- 组长文案「继承板块（默认）」在 188px 可用宽度内：图标 13 + 间距 9 + 文字约 110 + 对勾 14，
  能容纳；若含英文 `Follow category (default)` 则允许换行（`overflow-wrap: anywhere`）。
- 分隔线：竖列表与下方的 置顶/锁定/加精/删除 之间沿用 `.dropdown-sep`。

## 5. 兼容与回滚

- 两处服务端处理函数签名不变，回滚只需还原视图与 CSS。
- 无 JS 依赖：整行都是 `<button type="submit">`。

## 6. 验证

- 详情页：当前继承 → 继承行高亮；点「公开」→ 刷新后公开行高亮，库中 `visibility='public'`。
- 后台帖子行：点「登录可见」→ 列表刷新并恢复 `q/status` 过滤条件。
- 普通成员：下拉只有三行。
- 204px 面板：无横向滚动。
