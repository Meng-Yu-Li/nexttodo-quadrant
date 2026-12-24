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
| `src/model.ts` | 纯数据层：四格常量、qd.state 规范化/清理、只读判断、星标/日历标记计算、「待归类」 |
| `src/sync.ts` | 与 NextTodo 本体对账：批量写 badges / marks、单飞+防抖+退避、写入预算、`writeQuadrant` |
| `src/background.ts` | 后台常驻：注册 agent 动作，60 秒兜底对账，监听 changed / task.* / context |
| `src/actions.ts` | agent 动作（`nt.actions.handle`）：`list` 只读看当前分格，`assign` 给事项设格或清回待归类 |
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
- `agent`: `about`（中英各 ≤500 字）+ `actions`：`list`（只读，`changes: false`，可带 `quadrant` 只看一格）、`assign`（`task_id` + `quadrant`：`q1`–`q4` 或 `none` 清回待归类）
- 权限：`read`、`write`（1.7.0 起去掉 `ai`；`agent.actions` 不需要 `ai` 权限，1.8.0 加回 agent 动作）

## 数据

- `qd.state`：`{ [taskId]: "q1" | "q2" | "q3" | "q4" }`；没有记录就是「待归类」（不再视为 `q4`），标题后小标签显示「待归类」（中性色，rank 5，排在四格之后），日历标记跳过，四象限页顶部单独列出。页面、详情面板、选格对话框、后台读写前都先 `nt.storage.get` 再合并写回。
- `qd.config`：`{ sync: boolean }`，默认 `true`。只控制星标与日历标记。
- `qd.prompted`：`{ [taskId]: number }`，已经弹过选格框的事项，避免重复打扰；监听面板启动时清掉已不在的事项。
- `qd.skip`：点击「跳过」的时刻（毫秒）。创建时间（`created_at`，缺失时退回 `updated_at`）在点击时刻之前的待归类事项都不再弹选格框，保持待归类；点击之后新建的照常询问。
- 1.8.1 起不再读取或取下任何指令标签（`#Q1`、`#重要不紧急` 等都只是普通标签）；也不再回填 Q4（不写 `qd.meta`），没记录的事项就是「待归类」。
- 1.8.2 起也不再从旧版 `重要` / `紧急` 标签推断象限：没有 `qd.state` 时全部按「待归类」显示，不猜、不写。插件全程不读写事项的 `tags`。

## 新建后弹窗的判定（`src/watch.ts`）

`task.created` 只由本机界面改动触发；AI/agent、别的设备或共享成员带来的事项不发 `task.created`，改走 `changed`（`Changed.tasks` 是事项 id 列表，带 `by: user | agent | member`），监听面板两个事件都接。本插件自己做的新建不触发。流程：等 500ms（让页内新建或 AI 分格先写完 `qd.state`）→ 重读 `qd.state`、`qd.prompted`、`qd.skip` 和最新数据 → 有格子、已问过、已完成/放弃、在跳过窗口内的都跳过 → 记入 `qd.prompted` → `nt.ui.dialog("assign", { title, args: { task, title } })` → 对话框里点格就写 `qd.state`、对账、`nt.ui.close({ quadrant })`；点「暂不归类」或关掉就 `nt.ui.close(null)`；点「跳过」写 `qd.skip = Date.now()` 并 `nt.ui.close({ skipped: true })`，队列里其它待归类事项在弹出前会再次检查（含事项是否已被删除/完成），直接略过；对话框打开时若发现事项已不存在或已完成也会立刻自动关闭，不显示“已经不在”的提示。顶部状态栏第二行固定显示写入频率提示。

## 写入与限流

- 宿主硬上限 60 次写入/分钟/插件/设备；本实例软上限 48 次，留余量给页内新建、拖拽、详情点选、弹窗选格。
- 对账单飞、350–400ms 防抖；`too_fast` 首次退避约 61–65 秒，连续限流拉长至最多 5 分钟；`forbidden`/`invalid`/`unsupported` 不重试并显示错误。
- 后台定时器 60 秒，页面/后台均监听 `visibilitychange`、`online`；后台收不到 `data` 事件，由 `changed` / `task.*` / `context` 触发。

## 测试建议

1. 在「接下来」的快速添加栏新建一条不带标签的事项：约半秒后弹出选格框，点一格后事项归位、标题后出现对应小标签，且不再弹出。
2. 新建一条点「暂不归类」：事项留在「待归类」，四象限页顶部能看到，重新进入也不会再弹。
3. 在快速添加栏输入 `测试 #Q2`：弹选格框（`#Q2` 只是普通标签，不自动归格）；手动选格后标签原样保留。
4. 打开事项详情：四象限面板显示当前格并高亮（待归类时无高亮，显示「当前：待归类」）；点 Q1 立刻切换。
5. 事项 ⋯ 菜单 → 四象限…：弹窗点选后关闭并提示。
6. 插件页长按从「待归类」拖进任一格 / 从一格拖到另一格 / 页内 ＋：小标签与日历标记同步更新。
7. 升级验证：从 1.8.1 升到 1.8.2，已有 `qd.state` 记录不变；全新安装时没有记录的事项全部显示为「待归类」，带 `#Q1`、「重要」「紧急」等标签也不会自动归格，不写 `qd.meta`、不回填 Q4。
8. agent 动作：`plugin_run`（或 `nexttodo plugin-run`）调用 `list`，应返回四格与待归类的数量、事项；调用 `assign`（`task_id` + `quadrant`），事项归位、小标签与日历标记更新，返回 `ok: true` 与 `quadrant`；`quadrant: "none"` 清回待归类；找不到事项、已完成、只读共享文件夹里的应报错说明原因。没有设备在线时会报「请用户打开 NextTodo 后再试」。

## 更新记录

- **1.9.0**：以 1.8.9 为底升中版本号：保留「不重要不紧急」标题栏底色修复；修复电脑端毛玻璃主题下四象限内容被卡片 `backdrop-filter` 裁掉的问题（`.qc` 改回正常文档流，`nt-card` 用网格撑满四格）；不包含小组件/插件卡片功能。
- **1.8.9**：顶部工具条改为轻量无边框工具行——去掉外层 `nt-card` 卡片和底色；文件夹筛选改成 28px 高的小胶囊按钮（「全部文件夹 ▾」）；「标记」开关等比缩小并靠右与筛选同一行，整行固定 30px 高；同步状态与写入频率说明仍保留在行下方。
- **1.8.8**：恢复选格后的「已放进…」提示，但不再用会挡点击的 host toast——还有下一个框时，提示以半透明、`pointer-events: none` 的浮层显示在下一个框内（2.2 秒淡出，可点穿到下面选项）；队列清空后最后一条才用普通 `nt.ui.toast`（此时没有框可挡）。
- **1.8.7**：（作废）曾去掉选格后的提示；1.8.8 已改为可点穿的半透明浮层。
- **1.8.6**：已删除（或已完成/已放弃）的事项不再弹「已经不在」的选格框——监听面板弹出前复核最新数据，对话框加载时发现事项不存在则直接关闭；「跳过」覆盖范围从“前 1 分钟”改为“点击时刻之前创建的全部待归类事项”，点击之后新建的仍照常询问。
- **1.8.5**：「待归类」标题右侧数量旁加向下箭头，点一下收起/展开待归类事项（收起只留标题行，四格自动占满剩余高度；状态仅记在当前页面会话里）。
- **1.8.4**：顶部状态栏下方加一句写入频率说明（「插件受写入频率限制，同一时间无法写入过多，等待会自动完成」）；选格对话框在「暂不归类」左边新增「跳过」按钮，点击后这之前 1 分钟内新建的待归类事项不再逐个弹窗，统一保持待归类（`qd.skip` 记录跳过时刻，监听面板对队列项弹窗前复核）。
- **1.8.3**：修复手机端「待归类」事项多时列表溢出卡片、盖到四格看板上的布局问题——`待归类` 区域与其中的 `.q-list` 改用明确的 `36dvh` 高度上限并内部滚动，不再依赖经 `nt-card` 插槽传递的 flex 高度。
- **1.8.2**：去掉旧版 `重要` / `紧急` 标签的只读迁移（`migrateState` / `quadrantFromTags`）——插件不再读取事项标签，首次打开没有 `qd.state` 时不再推断或写入格子，全部按「待归类」；首次加载失败时也不再用空状态覆盖已有 `qd.state`。
- **1.8.1**：去掉 1.7.0 的 Q4 回填迁移（`backfillQ4` / `ensureBackfilled` / `qd.meta`）和 `#Q1`–`#Q4` 等指令标签识别与摘除（`MARKER_TAGS` / `taskMarkerHit` / `consumeMarkers` / `markerCleanupOp`）；没记录的事项一律是「待归类」，插件不再改动或取下事项上的任何标签；`assign` 动作与各页面只写 `qd.state` 再对账。
- **1.8.0**：新增 agent 动作 `list`（只读看当前分格）与 `assign`（给事项设格或清回待归类），AI 可经 MCP 的 `plugin_run` / 命令行的 `plugin-run` 直接分象限；写 `qd.state`、清残留指令标签并等一次对账写完小标签与日历标记后才返回。
- **1.7.1**：修复 AI/agent 添加的事项不触发选格弹窗——监听面板除 `task.created` 外再接 `changed`，接住 AI、别的设备和共享成员带来的未归类事项。
- **1.7.0**：新建事项不再默认 Q4，改为「待归类」；在「接下来」/ 文件夹页新建后弹四格选择框（监听面板 + `assign` 对话框）。去掉 AI 自动选格（agent 动作、`ai` 权限）与小组件（插件卡片）。
- **1.6.0**：小组件卡片改为只发布 1 张「接下来」列表卡（撤下原 overview 与 q1–q4 五张旧卡片）。
- **1.5.1**：修复冲突标签；点选后立即清理本事项残留指令标签；插件主页每 5 秒对齐一次存储。
- **1.5.0**：升级接口 1.5；新增 `#Q1`–`#Q4` 等指令标签；新增详情面板、事项菜单弹窗。
- **1.1.3**：象限只存插件自身数据，不再改写用户标签；旧版标签只读迁移；批量写入、退避与写入预算。
- **1.0.x**：四格看板、拖拽、文件夹筛选、星标与日历标记。