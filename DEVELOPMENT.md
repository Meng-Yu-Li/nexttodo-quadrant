# 开发说明 · Development

面向开发者；不打进插件包。版本、用户用法与权限见 README.md / README.en.md。

## 构建与检查

- `npm install`
- `npm run dev`：`nexttodo-plugin dev`，默认 `http://127.0.0.1:5174`，给 NextTodo 开发者模式连
- `npm run build`：`tsc && nexttodo-plugin build`，产出 `dist/plugin.zip`
- `npm run check -- --strict`：按官方规范检查

## 代码结构

| 文件 | 作用 |
| --- | --- |
| `src/model.ts` | 纯数据层：四格常量、qd.state 规范化/清理、指令标签解析、只读判断、星标/日历标记计算、「待归类」与回填迁移、旧标签只读迁移 |
| `src/sync.ts` | 与 NextTodo 本体对账：消费 `#Q1`–`#Q4` 指令标签、批量写 badges / marks、单飞+防抖+退避、写入预算、`ensureBackfilled` |
| `src/background.ts` | 后台常驻：60 秒兜底对账，监听 changed / task.* / context |
| `src/main.ts` | 四象限插件页（待归类区、四格看板、拖拽换格、页内新建、文件夹筛选、同步开关） |
| `src/detail.ts` | 事项详情面板（`panels at: detail`）：四格点选 |
| `src/menu.ts` | 事项菜单弹窗（`menus on: task`）：四格列表选择 |
| `src/watch.ts` | 隐形监听面板（`panels at: next`、`at: folder`，高度 0）：收到 `task.created`（本机界面添加）或 `changed`（AI/agent、别的设备、共享成员带来的事项）后弹选格对话框 |
| `src/dialog.ts` | 选格对话框（`dialogs` 的 `assign`）：2×2 四格点选或「暂不归类」 |
| `src/picker.ts` / `src/panel.css` | 详情面板、菜单弹窗、选格对话框共用的小组件与样式 |
| `src/style.css` | 主页面样式 |

## 扩展点（接口 1.5）

- `pages`: `quadrant` → `index.html`
- `panels`: `quadrant` at `detail` → `detail.html`；`watch-next` at `next`、`watch-folder` at `folder` → `watch.html`（隐形，高度 0）
- `menus`: `set-quadrant` on `task` → `menu.html`（弹窗）
- `dialogs`: `assign` → `dialog.html`
- `background`: `background.html`
- `badges`: `filter: true`、`sort`
- 权限：`read`、`write`（1.7.0 起去掉 `ai`、去掉 `cards` 小组件与 `agent` 动作）

## 数据

- `qd.state`：`{ [taskId]: "q1" | "q2" | "q3" | "q4" }`；没有记录就是「待归类」（不再视为 `q4`），标题后小标签显示「待归类」（中性色，rank 5，排在四格之后），日历标记跳过，四象限页顶部单独列出。页面、详情面板、选格对话框、后台读写前都先 `nt.storage.get` 再合并写回。
- `qd.config`：`{ sync: boolean }`，默认 `true`。只控制星标与日历标记。
- `qd.meta`：`{ backfill: true }`。1.7.0 升级时的一次性迁移：把旧版默认算作 Q4（没有记录）的活跃事项明确写成 `q4`，之后不再有默认格子。
- `qd.prompted`：`{ [taskId]: number }`，已经弹过选格框的事项，避免重复打扰；监听面板启动时清掉已不在的事项。
- 指令标签（消费后 `task.update untag` 取下）：`q1`–`q4`、`quadrant1`–`quadrant4`、`象限1`–`象限4`、`四象限1`–`四象限4`、完整象限名及少量常见别名（见 `MARKER_TAGS`）。只处理未完成且当前用户可写的事项；只读共享文件夹（viewers）跳过。
- 旧版标签 `重要` / `紧急` 仅在页面首次加载、`qd.state` 尚不存在时只读迁移，不改标签。

## 新建后弹窗的判定（`src/watch.ts`）

`task.created` 只由本机界面改动触发；AI/agent、别的设备或共享成员带来的事项不发 `task.created`，改走 `changed`（`Changed.tasks` 是事项 id 列表，带 `by: user | agent | member`），监听面板两个事件都接。本插件自己做的新建不触发。流程：等 500ms（让页内新建或后台认标签先写完 `qd.state`）→ 重读 `qd.state`、`qd.prompted` 和最新数据 → 有格子、写了指令标签、已问过、已完成/放弃的都跳过 → 记入 `qd.prompted` → `nt.ui.dialog("assign", { title, args: { task, title } })` → 对话框里点格就写 `qd.state`、清残留标签、对账、`nt.ui.close({ quadrant })`；点「暂不归类」或关掉就 `nt.ui.close(null)`。

## 写入与限流

- 宿主硬上限 60 次写入/分钟/插件/设备；本实例软上限 48 次，留余量给页内新建、拖拽、详情点选、弹窗选格。
- 对账单飞、350–400ms 防抖；`too_fast` 首次退避约 61–65 秒，连续限流拉长至最多 5 分钟；`forbidden`/`invalid`/`unsupported` 不重试并显示错误。
- 后台定时器 60 秒，页面/后台均监听 `visibilitychange`、`online`；后台收不到 `data` 事件，由 `changed` / `task.*` / `context` 触发。

## 测试建议

1. 在「接下来」的快速添加栏新建一条不带标签的事项：约半秒后弹出选格框，点一格后事项归位、标题后出现对应小标签，且不再弹出。
2. 新建一条点「暂不归类」：事项留在「待归类」，四象限页顶部能看到，重新进入也不会再弹。
3. 在快速添加栏输入 `测试 #Q2`：不弹选格框；事项出现在 Q2，指令标签自动消失。
4. 打开事项详情：四象限面板显示当前格并高亮（待归类时无高亮，显示「当前：待归类」）；点 Q1 立刻切换。
5. 事项 ⋯ 菜单 → 四象限…：弹窗点选后关闭并提示。
6. 插件页长按从「待归类」拖进任一格 / 从一格拖到另一格 / 页内 ＋：小标签与日历标记同步更新。
7. 升级验证：装 1.6.0 后给某事项分到 Q1，再升到 1.7.0，原来没记录的事项应为 Q4，已分的保持原格。

## 更新记录

- **1.7.1**：修复 AI/agent 添加的事项不触发选格弹窗——监听面板除 `task.created` 外再接 `changed`，接住 AI、别的设备和共享成员带来的未归类事项。
- **1.7.0**：新建事项不再默认 Q4，改为「待归类」；在「接下来」/ 文件夹页新建后弹四格选择框（监听面板 + `assign` 对话框）。去掉 AI 自动选格（agent 动作、`ai` 权限）与小组件（插件卡片）。
- **1.6.0**：小组件卡片改为只发布 1 张「接下来」列表卡（撤下原 overview 与 q1–q4 五张旧卡片）。
- **1.5.1**：修复冲突标签；点选后立即清理本事项残留指令标签；插件主页每 5 秒对齐一次存储。
- **1.5.0**：升级接口 1.5；新增 `#Q1`–`#Q4` 等指令标签；新增详情面板、事项菜单弹窗。
- **1.1.3**：象限只存插件自身数据，不再改写用户标签；旧版标签只读迁移；批量写入、退避与写入预算。
- **1.0.x**：四格看板、拖拽、文件夹筛选、星标与日历标记。