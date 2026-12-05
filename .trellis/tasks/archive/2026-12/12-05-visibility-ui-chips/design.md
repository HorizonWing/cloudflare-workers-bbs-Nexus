# 设计：可见性分段按钮 + 发帖默认公开

## 1. 组件

新增 `src/views/visibility.ts` 导出一个纯函数 `visibilityChips(...)`：

```ts
visibilityChips(ctx, {
  name: string,            // 表单字段名
  selected: Visibility,    // 当前选中
  options: Visibility[],   // 可选档位（已按权限过滤）
  idPrefix: string,        // 同页多个表单时避免 id 冲突
  allowInherit?: { value: string | null; label: string }, // 详情页需要「继承板块」
}): string
```

产出结构（无 JS 依赖）：

```html
<fieldset class="vis-fieldset">
  <legend>可见性</legend>
  <div class="vis-chips">
    <label class="vis-chip is-active">
      <input type="radio" name="visibility" value="public" checked />
      <svg globe/> <span>公开</span>
    </label>
    ...
  </div>
  <button class="vis-inherit" ...>继承板块（默认）</button>  <!-- 可选 -->
</fieldset>
```

- 图标：`globe` / `user` / `shield` / `lock`，均已存在于 `views/ui.ts` 的 ICONS。
- 选中态样式由 `:has(input:checked)` 或 `.is-active` 控制；两者都写，兼容旧浏览器。
- 键盘：原生 radio，Tab 遍历、方向键切换由浏览器负责。
- 若 `allowInherit` 存在，额外渲染一个 radio（`value=""`），以文本按钮样式呈现，与 chips 同一行尾。

## 2. 发帖页 `/new`

- `composePage` 增加参数 `defaultVisibility: Visibility`（由路由计算）。
- 路由计算：
  ```
  const preset = categories.find(c => c.slug === ctx.query.get('category')) || categories[0]
  const defaultVis = stricter(effectiveVisibility(null, preset ?? undefined) , 'public')
  ```
  即「板块默认，且不低于公开」——板块默认 member 时默认选中 member。
- 提交时**总是**带 `visibility=<选中值>`；服务端规则改为**收敛而非报错**：
  ```
  if (!canPostAt(wanted, user)) → 403          // 超出自身权限
  target = stricter(wanted, categoryVis)       // 比板块更开放的，收敛到板块默认
  store  = target === categoryVis ? null : target
  ```
  即用户提交 `public` 而板块是 `member` 时，库里存 NULL（继承板块），不会 400。
- 移除「继承板块（默认）」选项的默认选中状态：默认即板块默认值本身。

## 3. 详情页操作菜单

- `moderateMenu` 内的下拉替换为 `visibilityChips`，`allowInherit` 打开（作者可恢复继承）。
- 只渲染用户有权发出的档位；越权档位不出现在 DOM（不是 disabled），减少信息泄漏。
- 表单仍是 `POST /moderate/topic/:id` + hidden `action=visibility`，多一个「保存」按钮。
- 表单变化即需点击保存（不自动提交），避免 chips 误触直接改权限。

## 4. CSS

新增一段（放在 `.dropdown-field` 附近，同一节「可见性控件」）：

```css
.vis-fieldset { border: 0; padding: 0; margin: 0; }
.vis-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.vis-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
  border: 1px solid var(--border); border-radius: 999px; font-size: 12.5px; color: var(--text-2);
  cursor: pointer; }
.vis-chip input { position: absolute; opacity: 0; pointer-events: none; }
.vis-chip:has(input:checked), .vis-chip.is-active {
  border-color: var(--primary); background: var(--primary-soft); color: var(--primary-text); font-weight: 600; }
.vis-chip:focus-within { outline: 2px solid var(--primary); outline-offset: 2px; }
.vis-inherit { margin-left: auto; font-size: 12px; color: var(--text-3); background: none; border: 0; cursor: pointer; }
```

- 移动端：`flex-wrap` 自动换行；每个 chip 最小宽度 76px，375px 宽下两行以内。
- 发帖页用的是同一套 class，包在既有 `.field` 里。

## 5. 分类切换联动（可选增强）

- 发帖页的板块下拉 `<option>` 增 `data-visibility="public|member|..."`。
- `public/app.js` 增加：`category` change 时，按新板块默认值选中对应 chip（若该档位不在可选集合内则选「继承/最严可用」）。
- 无 JS 时退回服务端默认值 + 收敛规则，仍然可用。

## 6. 后台

- 保持不变（下拉 + 「继承板块」）。仅复用 i18n 键。

## 7. 风险

- chips 行在窄屏可能与标签换行错位：用 `flex-wrap` + `.field` 的 block 布局规避。
- `:has()` 兼容性：Safari 15.4+/Chrome 105+；同时保留服务端渲出的 `.is-active` 作兜底。
- 收敛语义变化：以前「提交比板块更开放的值」会 400，现在会静默收敛到板块默认。安全性不受影响（结果更严），但用户预期是「选了公开却变成登录可见」——在 hint 文案里说明「不会超过板块默认」。
