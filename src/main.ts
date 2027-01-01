import "./style.css";
import type { PluginOp, TaskId } from "@nexttodo/plugin";
import {
  ALL_FILTER,
  QUADRANTS,
  ROOT_FILTER,
  analyze,
  dragCommitAction,
  filterItems,
  itemsByQuadrant,
  normalizeState,
  pruneState,
  todayStr,
  unsortedItems,
  withQuadrant,
  type Analysis,
  type DataTask,
  type DragDropTarget,
  type Lang,
  type QuadrantId,
  type QuadrantMeta,
  type QuadConfig,
  type QuadState,
  type TaskInfo,
  type QuadrantNameMap,
  namesFromConfig,
  DEFAULT_QUADRANT_NAMES,
} from "./model";
import {
  STORE_CONFIG,
  STORE_STATE,
  getSyncStatus,
  onSyncStatus,
  readConfig,
  requestSync,
  requestSyncSoon,
  setBeforeSyncHook,
  trackedApply,
  trackedStorageSet,
  type SyncReason,
} from "./sync";
import { QuadrantCommandError, prepareClearToUnsorted, quadrantCommandText } from "./quadrant-command";

const app = document.querySelector<HTMLElement>("#app")!;
const placeSettings = nt.context.place === "settings";
const zh = () => lang === "zh";
const t = (zhText: string, enText: string) => (zh() ? zhText : enText);
const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const nameOf = (id: QuadrantId) => names[id][zh() ? "zh" : "en"];

let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let analysis: Analysis | null = null;
/** 事项在哪一格：只在插件自己的数据里，不写 NextTodo 的标签。 */
let state: QuadState = {};
let stateReady = false;
let folderFilter = ALL_FILTER;
let syncOn = true;
let names: QuadrantNameMap = namesFromConfig(null);
let booting = true;
let loadError: string | null = null;
let adding: QuadrantId | null = null;
// 首启默认折叠；loadConfig 读到 qd.config 后用记忆值覆盖，手动切换会写回同一字段。
let triageCollapsed = true;
// 清回入口开关：开启时拖拽可投放到待归类；关闭时待归类不接受投放。
let showClearEntry = true;
let creating = false;
let busy = false;
let stateDirty = false;
let reloadTimer: number | undefined;
let actionStatus = "";
let lastActionAt = 0;
let lastRenderedHtml = "";
/** 每次读取递增；晚到的旧响应直接丢弃，避免旧数据盖掉新数据。 */
let loadSeq = 0;

/* ───────────────────────── 读数据、算四象限 ───────────────────────── */

/** 截止日文案：宿主每格式化一项都要过一次桥，按日期、时间、起始和语言缓存，重画时不再重复调用。 */
const DUE_TEXT_CACHE_LIMIT = 500;
const dueTextCache = new Map<string, Promise<string>>();

function dueLabelFor(task: DataTask, dueDate: string | null): Promise<string> | string {
  if (!dueDate || !task.due) return "";
  const key = JSON.stringify([task.due.date, task.due.time ?? null, task.due.from ?? null, lang]);
  const cached = dueTextCache.get(key);
  if (cached) return cached;
  let request: Promise<string>;
  try {
    request = Promise.resolve(nt.format.due(task.due, false)).catch(() => dueDate);
  } catch {
    request = Promise.resolve(dueDate);
  }
  if (dueTextCache.size >= DUE_TEXT_CACHE_LIMIT) dueTextCache.clear();
  dueTextCache.set(key, request);
  return request;
}

async function loadData(initial = false) {
  if (initial) {
    booting = true;
    loadError = null;
    render();
  }
  const seq = ++loadSeq;
  const current = () => seq === loadSeq;
  try {
    const next = await nt.data();
    if (!current()) return;
    const tasks = next.tasks ?? [];
    let nextState = state;
    let shouldSave = false;
    if (!stateDirty) {
      if (!stateReady) {
        // 还没读到过 qd.state：先按空处理（全部「待归类」），不猜、不写；之后每次重画都从存储里读最新的。
        nextState = {};
      } else {
        // 后台、详情面板或 agent 可能刚改过 qd.state：每次重画都从存储里读最新的，别拿旧的一份覆盖。
        const stored = normalizeState(await nt.storage.get(STORE_STATE));
        if (!current()) return;
        const pruned = pruneState(stored, tasks);
        nextState = pruned;
        shouldSave = initial && pruned !== stored;
      }
    } else {
      const pruned = pruneState(state, tasks);
      if (pruned !== state) nextState = pruned;
    }
    const base = analyze(next, lang, nextState, todayStr(), names);
    const dueTexts = await Promise.all(base.active.map((item) => dueLabelFor(item.task, item.dueDate)));
    // 这次读取的每一步都可能是异步的；回来时已经有更新的一次读取接手，就丢弃这份旧结果。
    if (!current()) return;
    state = nextState;
    stateReady = true;
    if (shouldSave) {
      await saveState().catch(() => {
        stateDirty = true;
      });
    }
    const active = base.active.map((item, index) => ({ ...item, dueText: dueTexts[index] ?? "" }));
    analysis = { ...base, active };
    if (folderFilter !== ALL_FILTER && !analysis.folderOptions.some((option) => option.id === folderFilter)) {
      folderFilter = ALL_FILTER;
    }
    booting = false;
    loadError = null;
    render();
  } catch (err) {
    if (!current()) return;
    booting = false;
    loadError = err instanceof Error ? err.message : String(err);
    render();
  }
}

/* ───────────────────────── 插件自己的两样数据 ───────────────────────── */

async function loadConfig() {
  try {
    const cfg = await readConfig();
    names = cfg.names;
    syncOn = cfg.sync;
    triageCollapsed = cfg.triageCollapsed;
    showClearEntry = cfg.showClearEntry;
  } catch {
    // 暂时读不到时保留上次显示的配置。
  }
}

async function saveConfig(cfg: QuadConfig) {
  await trackedStorageSet(STORE_CONFIG, JSON.parse(JSON.stringify(cfg)));
  names = cfg.names;
  syncOn = cfg.sync;
  triageCollapsed = cfg.triageCollapsed;
  showClearEntry = cfg.showClearEntry;
}

/** 待归类区手动展开/收起后记住；写盘失败不影响本次操作，下次切换再试。 */
async function persistTriageCollapsed() {
  try {
    const cfg = await readConfig();
    cfg.triageCollapsed = triageCollapsed;
    await saveConfig(cfg);
  } catch {
    /* 保留内存中的折叠态，等下次手动切换或保存设置时再落盘。 */
  }
}

async function loadState() {
  try {
    const raw = await nt.storage.get(STORE_STATE);
    if (raw === undefined) return;
    state = normalizeState(raw);
    stateReady = true;
  } catch {
    /* 读不到就留空，等下次从存储重读；不覆盖已有记录 */
  }
}

async function saveState() {
  await trackedStorageSet(STORE_STATE, state);
  stateDirty = false;
}

/** 改一个事项的象限：先读最新的 qd.state 再合并，避免覆盖掉后台或别的面板刚写进去的格子。 */
async function persistQuadrant(taskId: string, quadrant: QuadrantId): Promise<boolean> {
  let base = state;
  try {
    base = normalizeState(await nt.storage.get(STORE_STATE));
  } catch {
    /* 读不到就用手上的这份 */
  }
  state = withQuadrant(base, taskId, quadrant);
  try {
    await saveState();
    return true;
  } catch {
    stateDirty = true;
    return false;
  }
}

async function toggleSync(next: boolean) {
  await saveConfig({ ...await readConfig(), sync: next });
  await requestSync();
  render();
  if (syncOn) {
    setActionStatus(t("标记同步已开启，正在写回象限星标", "Marker sync on; writing quadrant badges"), 2400);
  } else {
    setActionStatus(t("标记同步已关闭，象限仍记在插件里", "Marker sync off; quadrants stay in the plugin"), 3200);
  }
  await toast(syncOn ? t("标记同步已开启", "Marker sync on") : t("标记同步已关闭，已清除标记", "Marker sync off — markers cleared"));
}

/* ───────────────────────── 状态文案 ───────────────────────── */

function reasonText(reason: SyncReason | null): string {
  switch (reason) {
    case "rate_limit":
    case "budget":
      return t("写入频率受限", "write limit reached");
    case "forbidden":
      return t("没有修改权限", "not allowed");
    case "invalid":
      return t("数据格式不被接受", "rejected as invalid");
    case "unsupported":
      return t("这台设备不支持", "not supported on this device");
    case "temporary":
      return t("网络或应用暂时不可用", "temporarily unavailable");
    default:
      return t("暂时无法写入", "could not write");
  }
}

function statusText(): string {
  if (actionStatus) return actionStatus;
  if (!syncOn) return t("标记同步已关闭，象限只存在插件里", "Marker sync is off; quadrants stay in the plugin");
  if (!analysis) return "";
  const status = getSyncStatus();
  const total = analysis.active.length;
  const markTotal = Object.keys(analysis.marks).length;
  if (status.phase === "pending") {
    return t(
      `已同步 ${status.badges}/${total} 个事项星标 · 还有 ${status.pending} 项待同步（${reasonText(status.reason)}），稍后自动重试`,
      `${status.badges}/${total} task badges synced · ${status.pending} pending (${reasonText(status.reason)}), retrying soon`,
    );
  }
  if (status.phase === "error") {
    return t(
      `同步失败：${reasonText(status.reason)} · 已同步 ${status.badges}/${total} 个事项星标`,
      `Sync failed: ${reasonText(status.reason)} · ${status.badges}/${total} task badges synced`,
    );
  }
  if (status.phase === "syncing") {
    return t("正在同步象限星标…", "Syncing quadrant badges…");
  }
  if (status.phase === "synced") {
    return t(
      `已同步 ${status.badges} 个事项星标 · ${status.marks} 天日历标记`,
      `${status.badges} task badges · ${status.marks} calendar marks synced`,
    );
  }
  if (total === 0 && markTotal === 0) return t("已同步 0 个事项星标 · 0 天日历标记", "0 task badges · 0 calendar marks synced");
  return t("等待同步…", "Waiting to sync…");
}

function refreshStatusNode() {
  const node = document.querySelector<HTMLElement>("#sync-status");
  if (node) node.textContent = statusText();
}

function setActionStatus(text: string, stickyMs = 3200) {
  actionStatus = text;
  const node = document.querySelector<HTMLElement>("#sync-status");
  if (node) node.textContent = text;
  const at = Date.now();
  lastActionAt = at;
  window.setTimeout(() => {
    if (lastActionAt === at) {
      actionStatus = "";
      const current = document.querySelector<HTMLElement>("#sync-status");
      if (current) current.textContent = statusText();
    }
  }, stickyMs);
}

async function toast(message: string) {
  try {
    await nt.ui.toast(message);
  } catch {
    /* toast is optional */
  }
}

/* ───────────────────────── 组装界面 ───────────────────────── */

function folderOptionLabel(option: Analysis["folderOptions"][number]): string {
  const label = option.id === ROOT_FILTER ? t("未归档", "No folder") : option.label || t("未归档", "No folder");
  return option.shared ? `${label} · ${t("共享", "Shared")}` : label;
}

function renderBar(): string {
  const options: string[] = [
    `<option value="${ALL_FILTER}"${folderFilter === ALL_FILTER ? " selected" : ""}>${esc(t("全部文件夹", "All folders"))}</option>`,
  ];
  let currentLabel = t("全部文件夹", "All folders");
  if (analysis) {
    for (const option of analysis.folderOptions) {
      options.push(
        `<option value="${esc(option.id)}"${folderFilter === option.id ? " selected" : ""}>${esc(folderOptionLabel(option))}</option>`,
      );
    }
    const currentOption = analysis.folderOptions.find((option) => option.id === folderFilter);
    if (currentOption) currentLabel = folderOptionLabel(currentOption);
  }
  return `<div class="bar">
    <div class="bar-row">
      <label class="bar-pill">
        <span class="bar-pill-label">${esc(currentLabel)}</span>
        <select id="folder-filter" class="bar-pill-select" aria-label="${esc(t("只看某个文件夹", "Only one folder"))}">${options.join("")}</select>
        <svg class="bar-pill-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </label>
      <span class="bar-mark">
        <span class="bar-label">${esc(t("标记", "Marks"))}</span>
        <span class="bar-switch"><nt-switch id="sync-toggle"${syncOn ? " checked" : ""} aria-label="${esc(t("标记同步", "Marker sync"))}"></nt-switch></span>
      </span>
    </div>
    <div class="bar-note"><span id="sync-status" class="bar-note-line" role="status" aria-live="polite">${esc(statusText())}</span><span class="bar-note-limit">${esc(
      t(
        "插件受写入频率限制，同一时间无法写入过多，等待会自动完成",
        "Plugins are rate-limited on writes; too many at once will finish automatically after a short wait",
      ),
    )}</span></div>
  </div>`;
}

function renderTask(item: TaskInfo): string {
  const task = item.task;
  const id = esc(task.id);
  const meta: string[] = [];
  if (item.dueText) meta.push(`<span class="meta-due${item.overdue ? " overdue" : ""}">${esc(item.dueText)}</span>`);
  else if (item.folderName) meta.push(`<span class="meta-folder">${esc(item.folderName)}</span>`);
  if (item.shared) meta.push(`<span class="meta-shared">${esc(t("共享", "Shared"))}</span>`);
  if (item.paused) meta.push(`<span class="meta-state">${esc(t("暂停", "Paused"))}</span>`);
  else if (item.waiting) meta.push(`<span class="meta-state">${esc(t("等待", "Waiting"))}</span>`);
  return `<div class="task" data-task-id="${id}" data-q="${item.quadrant ?? ""}">
    <button class="task-check" type="button" data-done="${id}" aria-label="${esc(t("完成", "Complete") + "：" + task.title)}"><span class="task-check-box" aria-hidden="true"></span></button>
    <button class="task-main" type="button" data-open="${id}">
      <span class="task-title">${esc(task.title)}</span>
      ${meta.length ? `<span class="task-meta">${meta.join("")}</span>` : ""}
    </button>
  </div>`;
}

function renderAddRow(meta: QuadrantMeta): string {
  const name = nameOf(meta.id);
  return `<div class="add-row">
    <input class="add-input" id="add-input" type="text" enterkeyhint="done" autocomplete="off" placeholder="${esc(
      t(`新增到「${name}」，回车保存`, `Add to “${name}”, Enter to save`),
    )}" aria-label="${esc(t(`新增事项到${name}`, `Add a task to ${name}`))}" />
  </div>`;
}

function renderQuadrant(meta: QuadrantMeta, items: TaskInfo[]): string {
  const list = itemsByQuadrant(items, meta.id);
  const rows = list.map(renderTask).join("");
  const name = nameOf(meta.id);
  const hint = zh() ? meta.zhHint : meta.enHint;
  return `<section class="quad" data-q="${meta.id}">
    <nt-card>
      <div class="qc">
        <div class="q-cap">
          <span class="q-name">${esc(name)}</span>
          <span class="q-count">(${list.length})</span>
          <button class="q-add" type="button" data-add="${meta.id}" aria-label="${esc(
            t(`新增事项到${name}`, `Add a task to ${name}`),
          )}">＋</button>
        </div>
        ${adding === meta.id ? renderAddRow(meta) : ""}
        <div class="q-list">
          ${rows || `<div class="q-empty">${esc(list.length ? "" : hint)}</div>`}
        </div>
      </div>
    </nt-card>
  </section>`;
}

/** 待归类：还没选过格子的事项。拖到任一格就能归位，点开事项也能在详情面板里选；可点箭头收起。 */
function renderTriage(items: TaskInfo[]): string {
  const name = t("待归类", "Unsorted");
  const collapsed = items.length > 0 && triageCollapsed;
  const control = items.length
    ? `<button class="triage-toggle" type="button" data-toggle-triage aria-expanded="${!collapsed}" aria-label="${esc(
        collapsed ? t("展开待归类", "Expand unsorted") : t("收起待归类", "Collapse unsorted"),
      )}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`
    : `<span class="triage-hint">${esc(t("拖到这里清回", "Drop here to clear"))}</span>`;
  const list = items.length
    ? `<div class="q-list">${items.map(renderTask).join("")}</div>
       <div class="triage-hint">${esc(t("拖到下面任一格，或点开事项在详情里选", "Drag into a quadrant below, or open a task and pick one"))}</div>`
    : "";
  return `<section class="triage${collapsed ? " collapsed" : ""}">
    <nt-card>
      <div class="triage-body">
        ${showClearEntry ? `<div class="triage-drop-hint" aria-hidden="true">${esc(t("松开即可清回待归类", "Release to move back to Unsorted"))}</div>` : ""}
        <div class="q-cap">
          <span class="q-name">${esc(name)}</span>
          <span class="q-count">(${items.length})</span>
          ${control}
        </div>
        ${list}
      </div>
    </nt-card>
  </section>`;
}

function renderSettingsPage(config: QuadConfig) {
  const rows = QUADRANTS.map((meta) => {
    const { id } = meta;
    return `<label class="settings-row"><span class="settings-label"><strong>${esc(id.toUpperCase())}</strong><small>${esc(t("四象限分组名称", "Quadrant group name"))}</small></span><input class="name-input" data-name="${id}" maxlength="30" value="${esc(names[id][lang])}" aria-label="${esc(t(`${id.toUpperCase()} 名称`, `${id.toUpperCase()} name`))}" placeholder="${esc(lang === "zh" ? meta.zh : meta.en)}" /></label>`;
  }).join("");
  app.innerHTML = `<div class="settings-page"><nt-card><div class="settings-card">
    <h1>${esc(t("四象限设置", "Quadrant settings"))}</h1>
    <p class="settings-help">${esc(t("修改分组名称后，待办标题旁的小标签也会更新，最多显示 8 个字。事项归类和颜色不变。", "Task badges show up to 8 characters of the new name. Assignments and colours stay unchanged."))}</p>
    <div class="settings-list">${rows}</div>
    <div class="settings-widget">
      <strong>${esc(t("启用桌面小组件", "Enable home screen widget"))}</strong>
      <nt-switch id="widget-enabled" aria-label="${esc(t("启用桌面小组件", "Enable home screen widget"))}" aria-describedby="widget-warning"${config.widgetEnabled ? " checked" : ""}></nt-switch>
    </div>
    <small id="widget-warning">${esc(t("部分桌面可能保留旧图。如果显示与看板不一致，请关闭下方的直接勾选，在看板中完成事项。", "Some launchers can show an old image. If the widget differs from the board, turn off direct completion below and use the board."))}</small>
    <p class="settings-help">${esc(t("关闭并保存后，会撤下此账号的四象限卡片，停用刷新和勾选。看板、事项和归类保持不变。", "Turn off and save to remove the Quadrant card across your account and disable its buttons. Your board, tasks and assignments stay intact."))}</p>
    <label class="settings-widget">
      <input id="widget-titles" type="checkbox"${config.widgetTitles ? " checked" : ""}${config.widgetEnabled ? "" : " disabled"} />
      <span>${esc(t("在小组件中显示事项标题", "Show task titles in the widget"))}</span>
    </label>
    <p class="settings-help">${esc(t("其他能读取插件卡片的插件也能看到这些标题。关闭后，卡片只显示分组和数量。", "Other plugins that can read cards can see these titles too. Turn this off to show only group names and counts."))}</p>
    <label class="settings-widget">
      <input id="widget-complete" type="checkbox" aria-describedby="widget-complete-help"${config.widgetComplete ? " checked" : ""}${config.widgetEnabled && config.widgetTitles ? "" : " disabled"} />
      <span>${esc(t("允许在小组件中直接勾选", "Complete tasks directly from the widget"))}</span>
    </label>
    <p class="settings-help" id="widget-complete-help">${esc(t("仅在显示标题时可用。关闭后仍可预览、刷新和打开看板。", "Requires visible titles. Turn off to keep previews, refresh and access to the board without completion buttons."))}</p>
    <h2 class="settings-group-title">${esc(t("新建与待归类", "New tasks & Unsorted"))}</h2>
    <div class="settings-widget settings-switch-row">
      <div class="settings-switch-text">
        <strong>${esc(t("新建时默认不弹窗选格", "Skip the quadrant prompt for new tasks"))}</strong>
        <small class="settings-desc">${esc(
          t(
            "开启后，新建事项先留在「待归类」，可随时在详情或 ⋮ 菜单里归类；关闭后恢复每次新建询问。一次性「跳过」仍按原逻辑生效。",
            "When on, new tasks stay “Unsorted” until you file them from details or the ⋮ menu. Turn off to be asked again after each new task; the one-time “Skip” still works.",
          ),
        )}</small>
      </div>
      <nt-switch id="default-skip" aria-label="${esc(t("新建时默认不弹窗选格", "Skip the quadrant prompt for new tasks"))}"${config.defaultSkip ? " checked" : ""}></nt-switch>
    </div>
    <div class="settings-widget settings-switch-row">
      <div class="settings-switch-text">
        <strong>${esc(t("显示「清回待归类」入口", "Show “Clear to unsorted” entry"))}</strong>
        <small class="settings-desc">${esc(
          t(
            "在事项详情、⋮ 菜单和选格弹窗里提供「清回待归类」按钮，也可以把事项拖到顶部「待归类」区域；关闭后按钮和拖拽投放都隐藏，只能换到其他象限。",
            "Adds a Clear-to-unsorted button in details, the ⋮ menu and the picker, and lets you drag tasks onto the Unsorted area. When off, the buttons and drop target are hidden; tasks can only move between quadrants.",
          ),
        )}</small>
      </div>
      <nt-switch id="show-clear-entry" aria-label="${esc(t("显示「清回待归类」入口", "Show “Clear to unsorted” entry"))}"${config.showClearEntry ? " checked" : ""}></nt-switch>
    </div>
    <div class="settings-widget settings-switch-row">
      <div class="settings-switch-text">
        <strong>${esc(t("默认折叠「待归类」列表", "Collapse the Unsorted list by default"))}</strong>
        <small class="settings-desc">${esc(
          t(
            "首次打开时折叠待归类区；手动展开或收起后会记住，下次进入保持该状态。",
            "The Unsorted section starts collapsed on first open. Your manual expand/collapse choice is remembered on the next visit.",
          ),
        )}</small>
      </div>
      <nt-switch id="triage-collapsed" aria-label="${esc(t("默认折叠「待归类」列表", "Collapse the Unsorted list by default"))}"${config.triageCollapsed ? " checked" : ""}></nt-switch>
    </div>
    <div class="settings-actions"><button id="save-settings" type="button">${esc(t("保存", "Save"))}</button><button id="reset-settings" class="secondary" type="button">${esc(t("恢复默认", "Restore defaults"))}</button></div>
    <p id="settings-status" class="settings-status" role="status"></p>
  </div></nt-card></div>`;
  const status = app.querySelector<HTMLElement>("#settings-status")!;
  const inputs = app.querySelectorAll<HTMLInputElement>("[data-name]");
  const widget = app.querySelector<HTMLElement & { checked?: boolean }>("#widget-enabled")!;
  const isEnabled = () => widget.checked ?? widget.hasAttribute("checked");
  const showTitles = app.querySelector<HTMLInputElement>("#widget-titles")!;
  const complete = app.querySelector<HTMLInputElement>("#widget-complete")!;
  const updateOptions = () => {
    showTitles.disabled = !isEnabled();
    complete.disabled = !isEnabled() || !showTitles.checked;
  };
  const onOptionChange = () => {
    updateOptions();
    status.textContent = t("点击保存以应用更改", "Save to apply changes");
  };
  for (const option of [widget, showTitles, complete]) option.addEventListener("change", onOptionChange);
  const switchOn = (el: HTMLElement & { checked?: boolean }): boolean =>
    typeof el.checked === "boolean" ? el.checked : el.hasAttribute("checked");
  const defaultSkipSwitch = app.querySelector<HTMLElement & { checked?: boolean }>("#default-skip")!;
  const clearEntrySwitch = app.querySelector<HTMLElement & { checked?: boolean }>("#show-clear-entry")!;
  const triageSwitch = app.querySelector<HTMLElement & { checked?: boolean }>("#triage-collapsed")!;
  for (const sw of [defaultSkipSwitch, clearEntrySwitch, triageSwitch]) {
    sw.addEventListener("change", () => {
      status.textContent = t("点击保存以应用更改", "Save to apply changes");
    });
  }
  const controls = app.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button");
  app.querySelector("#reset-settings")!.addEventListener("click", () => {
    for (const input of inputs) input.value = DEFAULT_QUADRANT_NAMES[input.dataset.name as QuadrantId][lang];
    status.textContent = t("点击保存以恢复默认名称", "Save to restore defaults");
  });
  app.querySelector("#save-settings")!.addEventListener("click", async () => {
    widget.inert = true;
    controls.forEach(control => control.disabled = true);
    status.textContent = t("保存中…", "Saving…");
    try {
      // 保留另一种语言的名称和主页最新的标记开关。
      const cfg = await readConfig();
      // 仅改名时不覆盖另一设备刚保存的开关和标题偏好。
      if (isEnabled() !== config.widgetEnabled) cfg.widgetEnabled = isEnabled();
      if (showTitles.checked !== config.widgetTitles) cfg.widgetTitles = showTitles.checked;
      if (complete.checked !== config.widgetComplete) cfg.widgetComplete = complete.checked;
      if (switchOn(defaultSkipSwitch) !== config.defaultSkip) cfg.defaultSkip = switchOn(defaultSkipSwitch);
      if (switchOn(clearEntrySwitch) !== config.showClearEntry) cfg.showClearEntry = switchOn(clearEntrySwitch);
      if (switchOn(triageSwitch) !== config.triageCollapsed) cfg.triageCollapsed = switchOn(triageSwitch);
      for (const input of inputs) {
        const id = input.dataset.name as QuadrantId;
        if (input.value !== config.names[id][lang]) {
          cfg.names[id][lang] = input.value.trim().slice(0, 30) || DEFAULT_QUADRANT_NAMES[id][lang];
        }
      }
      await saveConfig(cfg);
      config = cfg;
      widget.toggleAttribute("checked", cfg.widgetEnabled);
      showTitles.checked = cfg.widgetTitles;
      complete.checked = cfg.widgetComplete;
      await requestSync();
      defaultSkipSwitch.toggleAttribute("checked", cfg.defaultSkip);
      clearEntrySwitch.toggleAttribute("checked", cfg.showClearEntry);
      triageSwitch.toggleAttribute("checked", cfg.triageCollapsed);
      // 改象限名、小组件开关/标题/直接勾选都改变卡片内容：走 requestSync 强制对账刷新，
      // 让 Android 桌面收到重绘，而不是只做一次普通对账。
      await requestSync();
      for (const input of inputs) input.value = nameOf(input.dataset.name as QuadrantId);
      status.textContent = cfg.widgetEnabled ? t("已保存", "Saved") : t("已保存，桌面小组件已停用", "Saved. Widget disabled.");
    } catch {
      status.textContent = t("保存失败，请重试", "Save failed. Try again.");
    } finally {
      widget.inert = false;
      controls.forEach(control => control.disabled = false);
      updateOptions();
    }
  });
}

/** 记下四个列表的滚动位置和当前焦点，重建 DOM 后原样还原，避免后台同步触发重画时列表跳回顶部、焦点丢失。 */
interface ViewState {
  scroll: Record<string, number>;
  focus: string | null;
}

function focusKeyOf(el: Element | null | undefined): string | null {
  if (!el || typeof (el as HTMLElement).hasAttribute !== "function") return null;
  const node = el as HTMLElement;
  if (node.id) return `#${node.id}`;
  const data = node.dataset ?? {};
  if (data.done) return `done:${data.done}`;
  if (data.open) return `open:${data.open}`;
  if (data.add) return `add:${data.add}`;
  if (node.hasAttribute("data-toggle-triage")) return "toggle-triage";
  return null;
}

function captureViewState(): ViewState {
  const scroll: Record<string, number> = {};
  try {
    for (const list of app.querySelectorAll<HTMLElement>(".q-list")) {
      const key = (list.closest<HTMLElement>(".quad")?.dataset.q ?? (list.closest(".triage") ? "triage" : "")) || "";
      if (key && list.scrollTop > 0) scroll[key] = list.scrollTop;
    }
    const active = document.activeElement as HTMLElement | null | undefined;
    const focused = active && app.contains?.(active) && typeof active.closest === "function" ? focusKeyOf(active) : null;
    return { scroll, focus: focused };
  } catch {
    return { scroll: {}, focus: null };
  }
}

function restoreViewState(view: ViewState) {
  try {
    for (const [key, top] of Object.entries(view.scroll)) {
      const list =
        key === "triage"
          ? app.querySelector<HTMLElement>(".triage .q-list")
          : app.querySelector<HTMLElement>(`.quad[data-q="${key}"] .q-list`);
      if (list) list.scrollTop = top;
    }
    if (view.focus) {
      const target = view.focus.startsWith("#")
        ? app.querySelector<HTMLElement>(view.focus)
        : Array.from(app.querySelectorAll<HTMLElement>("[data-done],[data-open],[data-add],[data-toggle-triage]")).find(
            (el) => focusKeyOf(el) === view.focus,
          );
      target?.focus?.({ preventScroll: true });
    }
  } catch {
    /* 还原失败不影响看板显示 */
  }
}

function paintRoot(html: string) {
  clearDragState();
  lastRenderedHtml = html;
  app.innerHTML = html;
}

function render() {
  // 其他页面写卡、改标记都会触发 data。编辑时保留原输入节点，提交或失焦后再画最新数据。
  if (adding && document.activeElement?.id === "add-input") return;
  if (booting && !analysis) {
    paintRoot(`<div class="page"><div class="loading">${esc(t("加载中…", "Loading…"))}</div></div>`);
    return;
  }
  if (loadError) {
    paintRoot(`<div class="page">
      <nt-empty icon="list">${esc(t("读取事项失败", "Couldn't read tasks"))}<br>${esc(loadError)}</nt-empty>
      <div class="center"><nt-button id="retry">${esc(t("重新加载", "Reload"))}</nt-button></div>
    </div>`);
    return;
  }
  if (!analysis) return;

  const visible = filterItems(analysis.active, folderFilter);
  const triage = unsortedItems(visible);
  // 筛选范围内全部归格后，仍保留一行清回投放区。看板为空时无需占位。
  const showTriage = triage.length > 0 || (showClearEntry && visible.length > 0);
  const html = `<div class="page">
    ${renderBar()}
    ${showTriage ? renderTriage(triage) : ""}
    <div class="board">${QUADRANTS.map((meta) => renderQuadrant(meta, visible)).join("")}</div>
    <div class="foot"><span>${esc(
      t(
        "长按拖动换格；新建后会弹窗选格",
        "Long-press to drag; new tasks ask for a quadrant",
      ),
    )}</span><span class="mono">QUADRANT v1.13.3</span></div>
  </div>`;
  // 内容没变就别重建 DOM：不打断滚动、焦点和正在进行的拖拽。
  if (html === lastRenderedHtml) return;

  const view = captureViewState();
  paintRoot(html);
  bindControls();
  restoreViewState(view);
  if (adding) {
    const input = app.querySelector<HTMLInputElement>("#add-input");
    input?.focus();
    input?.setSelectionRange?.(input.value.length, input.value.length);
  }
}

function bindControls() {
  const folderSelect = app.querySelector<HTMLElement & { value?: string }>("#folder-filter");
  folderSelect?.addEventListener("change", () => {
    const value = folderSelect.value ?? folderSelect.getAttribute("value") ?? ALL_FILTER;
    folderFilter = value || ALL_FILTER;
    adding = null;
    render();
  });

  const syncSwitch = app.querySelector<HTMLElement & { checked?: boolean }>("#sync-toggle");
  syncSwitch?.addEventListener("change", () => {
    const next = typeof syncSwitch.checked === "boolean" ? syncSwitch.checked : syncSwitch.hasAttribute("checked");
    void toggleSync(next);
  });

  const input = app.querySelector<HTMLInputElement>("#add-input");
  input?.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (adding) void createTask(adding, input.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      adding = null;
      render();
    }
  });
  input?.addEventListener("blur", () => {
    if (adding) {
      window.setTimeout(() => {
        if (adding && !creating) {
          adding = null;
          render();
        }
      }, 120);
    }
  });
}

/* ───────────────────────── 用户动作 ───────────────────────── */

async function createTask(quadrant: QuadrantId, rawTitle: string) {
  const title = rawTitle.trim();
  if (!title || creating) return;
  creating = true;
  const folderId = folderFilter !== ALL_FILTER && folderFilter !== ROOT_FILTER ? folderFilter : null;
  const id = nt.id();
  const op: PluginOp = { op: "task.create", id, title };
  if (folderId) op.folder_id = folderId;
  const name = nameOf(quadrant);
  try {
    await trackedApply([op]);
  } catch (err) {
    // 事项没建成：保留输入框内容，让用户可以直接再试。
    await toast(err instanceof Error ? err.message : String(err));
    creating = false;
    return;
  }

  try {
    adding = null;
    // 每一格都要明确记下来，不再有“默认 Q4”这回事。
    const saved = await persistQuadrant(id, quadrant);
    await Promise.all([loadData(false), requestSync()]);
    await toast(
      saved
        ? t(`已加到「${name}」`, `Added to “${name}”`)
        : t(`已加到「${name}」，象限记录稍后补存`, `Added to “${name}”; quadrant save will retry`),
    );
  } finally {
    creating = false;
  }
}

async function moveTask(taskId: string, quadrant: QuadrantId) {
  if (busy) return;
  busy = true;
  const saved = await persistQuadrant(taskId, quadrant);
  const name = nameOf(quadrant);
  try {
    await Promise.all([loadData(false), requestSync()]);
    setActionStatus(
      saved
        ? t(`已移到「${name}」`, `Moved to “${name}”`)
        : t(`已移到「${name}」，象限记录稍后补存`, `Moved to “${name}”; quadrant save will retry`),
      3200,
    );
  } finally {
    busy = false;
  }
  await toast(
    saved
      ? t(`已移到「${name}」`, `Moved to “${name}”`)
      : t(`已移到「${name}」，象限记录稍后补存`, `Moved to “${name}”; quadrant save will retry`),
  );
}

/** 拖到待归类松手：与详情/菜单/选格弹窗的「清回待归类」共用校验、写盘与对账。 */
async function clearTask(taskId: string) {
  if (busy) return;
  busy = true;
  try {
    const { changed } = await prepareClearToUnsorted(taskId);
    await Promise.all([loadData(false), requestSync()]);
    const message = changed
      ? t("已清回待归类", "Moved back to Unsorted")
      : t("事项已在待归类", "Already in Unsorted");
    setActionStatus(message, 3200);
    await toast(message);
  } catch (err) {
    const message =
      err instanceof QuadrantCommandError
        ? quadrantCommandText(err.code, lang, taskId)
        : err instanceof Error
          ? err.message
          : String(err);
    await toast(message);
  } finally {
    busy = false;
  }
}

async function completeTask(taskId: string) {
  if (busy) return;
  busy = true;
  try {
    await trackedApply([
      { op: "task.update", id: taskId, done: true, done_at: Date.now(), today: todayStr() } as PluginOp,
    ]);
    await Promise.all([loadData(false), requestSync()]);
    await toast(t("已完成", "Done"));
  } catch (err) {
    await toast(err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
  }
}

/* ───────────────────────── 长按拖动 ───────────────────────── */

interface DragState {
  id: string;
  /** 从哪一格拖起；待归类的事项记为 "none"。 */
  from: QuadrantId | "none";
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  row: HTMLElement;
  timer: number | null;
  /** 悬停在折叠的待归类标题上时，延迟自动展开的定时器。 */
  dwellTimer: number | null;
  /** 本次拖拽是否已临时展开待归类（结束时恢复折叠态）。 */
  dwellExpanded: boolean;
  active: boolean;
  ghost: HTMLElement | null;
  grabX: number;
  grabY: number;
  target: DragDropTarget;
}

let drag: DragState | null = null;
let suppressClick = false;

/** ghost 挂在 document.body 上，不在 app 容器内；render 重建 DOM 或拖拽中断时都要兜底清掉，避免残影压住四格。 */
function clearDragGhosts() {
  for (const ghost of document.body.querySelectorAll<HTMLElement>(".drag-ghost")) ghost.remove();
}

function clearDragState() {
  if (drag && drag.timer !== null) window.clearTimeout(drag.timer);
  if (drag && drag.dwellTimer !== null) window.clearTimeout(drag.dwellTimer);
  if (drag?.dwellExpanded) previewTriageExpanded(false);
  document.removeEventListener?.("touchmove", preventTouch);
  clearDragGhosts();
  app.querySelectorAll<HTMLElement>(".is-dragging").forEach((el) => el.classList.remove("is-dragging"));
  app.querySelectorAll<HTMLElement>(".drop-target").forEach((el) => el.classList.remove("drop-target"));
  document.documentElement.classList.remove("qd-dragging");
  drag = null;
}

function quadRects(): { q: QuadrantId; rect: DOMRect }[] {
  const out: { q: QuadrantId; rect: DOMRect }[] = [];
  for (const el of app.querySelectorAll<HTMLElement>(".quad")) {
    const q = el.dataset.q as QuadrantId | undefined;
    if (!q) continue;
    out.push({ q, rect: el.getBoundingClientRect() });
  }
  return out;
}

function insideRect(x: number, y: number, rect: DOMRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** 待归类区域（标题栏 + 列表体；折叠时只剩标题栏）。仅在清回入口开启时作为投放目标。 */
function triageRect(): DOMRect | null {
  const el = app.querySelector<HTMLElement>(".triage");
  return el ? el.getBoundingClientRect() : null;
}

function hitDropTarget(x: number, y: number): DragDropTarget {
  if (showClearEntry) {
    const rect = triageRect();
    if (rect && insideRect(x, y, rect)) return "none";
  }
  for (const { q, rect } of quadRects()) {
    if (insideRect(x, y, rect)) return q;
  }
  return null;
}

/** 拖拽悬停折叠待归类时的临时展开：只切 DOM class，不写 triageCollapsed 偏好；拖拽结束恢复。 */
function previewTriageExpanded(expanded: boolean) {
  const section = app.querySelector<HTMLElement>(".triage");
  if (!section) return;
  section.classList.toggle("collapsed", !expanded);
  section
    .querySelector<HTMLButtonElement>("[data-toggle-triage]")
    ?.setAttribute("aria-expanded", String(expanded));
}

function markTarget(target: DragDropTarget) {
  for (const el of app.querySelectorAll<HTMLElement>(".quad")) {
    el.classList.toggle("drop-target", Boolean(target) && target !== "none" && el.dataset.q === target);
  }
  const triage = app.querySelector<HTMLElement>(".triage");
  triage?.classList.toggle("drop-target", target === "none");
}

function preventTouch(event: TouchEvent) {
  if (drag?.active && event.cancelable) event.preventDefault();
}

function startDrag() {
  if (!drag) return;
  clearDragGhosts();
  const { row } = drag;
  const rect = row.getBoundingClientRect();
  const ghost = row.cloneNode(true) as HTMLElement;
  ghost.classList.add("drag-ghost");
  ghost.removeAttribute("data-task-id");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  drag.ghost = ghost;
  drag.grabX = drag.lastX - rect.left;
  drag.grabY = drag.lastY - rect.top;
  drag.active = true;
  row.classList.add("is-dragging");
  document.documentElement.classList.add("qd-dragging");
  document.addEventListener("touchmove", preventTouch, { passive: false });
  moveGhost();
}

function moveGhost() {
  if (!drag?.ghost) return;
  const x = drag.lastX - drag.grabX;
  const y = drag.lastY - drag.grabY;
  drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.02)`;
  const target = hitDropTarget(drag.lastX, drag.lastY);
  drag.target = target;
  markTarget(target);

  // 悬停在折叠的待归类标题上约 0.3 秒：自动展开列表，让用户看到投放区域。
  if (target === "none" && app.querySelector(".triage.collapsed")) {
    if (drag.dwellTimer === null) {
      drag.dwellTimer = window.setTimeout(() => {
        if (!drag?.active || drag.target !== "none") return;
        drag.dwellTimer = null;
        drag.dwellExpanded = true;
        previewTriageExpanded(true);
        markTarget("none");
      }, 320);
    }
  } else if (drag.dwellTimer !== null) {
    window.clearTimeout(drag.dwellTimer);
    drag.dwellTimer = null;
  }
}

function endDrag(commit: boolean) {
  if (!drag) return;
  const d = drag;
  const ghost = d.ghost;
  document.removeEventListener("touchmove", preventTouch);
  if (d.dwellTimer !== null) window.clearTimeout(d.dwellTimer);
  if (d.dwellExpanded) previewTriageExpanded(false);
  document.documentElement.classList.remove("qd-dragging");
  markTarget(null);
  d.row.classList.remove("is-dragging");
  if (ghost) ghost.remove();
  drag = null;
  if (!d.active) return;
  suppressClick = true;
  window.setTimeout(() => {
    suppressClick = false;
  }, 400);
  if (commit && d.target) {
    const action = dragCommitAction(d.from, d.target, showClearEntry);
    if (action === "clear") {
      void clearTask(d.id);
    } else if (action === "move" && d.target !== "none") {
      void moveTask(d.id, d.target);
    }
  }
}

function bindDrag() {
  app.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (suppressClick) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-done]")) return;
    const row = target.closest<HTMLElement>(".task");
    if (!row?.dataset.taskId) return;
    const from = (row.dataset.q || "none") as QuadrantId | "none";
    drag = {
      id: row.dataset.taskId,
      from,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      row,
      timer: null,
      dwellTimer: null,
      dwellExpanded: false,
      active: false,
      ghost: null,
      grabX: 0,
      grabY: 0,
      target: null,
    };
    if (event.pointerType === "mouse") return;
    drag.timer = window.setTimeout(() => {
      if (drag && !drag.active) startDrag();
    }, 260);
  });

  window.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      if (!drag.active) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        const far = Math.hypot(dx, dy) > 9;
        if (!far) return;
        if (event.pointerType === "mouse") {
          startDrag();
        } else if (drag.timer !== null) {
          window.clearTimeout(drag.timer);
          drag.timer = null;
          drag = null; // 手指在滑列表，不算拖
        }
        return;
      }
      event.preventDefault();
      moveGhost();
    },
    { passive: false },
  );

  window.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(true);
  });
  window.addEventListener("pointercancel", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(false);
  });
}

function bindAppEvents() {
  app.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("[data-toggle-triage]")) {
      triageCollapsed = !triageCollapsed;
      render();
      void persistTriageCollapsed();
      return;
    }
    const addEl = target.closest<HTMLElement>("[data-add]");
    if (addEl?.dataset.add) {
      const q = addEl.dataset.add as QuadrantId;
      adding = adding === q ? null : q;
      render();
      return;
    }
    const doneEl = target.closest<HTMLElement>("[data-done]");
    if (doneEl?.dataset.done) {
      void completeTask(doneEl.dataset.done);
      return;
    }
    const openEl = target.closest<HTMLElement>("[data-open]");
    if (openEl?.dataset.open) {
      void nt.ui.open(openEl.dataset.open as TaskId);
      return;
    }
    if (target.closest("#retry")) {
      void loadData(true);
    }
  });
}

/* ───────────────────────── 启动与事件 ───────────────────────── */

function scheduleReload() {
  if (reloadTimer !== undefined) window.clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => {
    reloadTimer = undefined;
    void loadConfig().then(() => loadData(false));
  }, 220);
}

async function updateContext() {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  if (nextLang === lang) return;
  lang = nextLang;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  await loadData(false);
  requestSyncSoon(150);
}

async function boot() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  if (placeSettings) {
    app.textContent = t("加载中…", "Loading…");
    try {
      const cfg = await readConfig();
      names = cfg.names;
      renderSettingsPage(cfg);
    } catch {
      app.textContent = t("设置读取失败，请重新打开设置。", "Could not load settings. Please reopen them.");
    }
    return;
  }
  bindAppEvents();
  bindDrag();
  render();
  // 每次对账前先把没存成功的象限落盘，再写展示星标。
  setBeforeSyncHook(async () => {
    if (stateDirty) await saveState();
  });
  onSyncStatus(() => refreshStatusNode());
  // 先交卡片，不让逐项格式化截止日期占用退到桌面前的绘制时间。
  void requestSync();
  await loadConfig();
  await loadState();
  await loadData();
  nt.on("data", scheduleReload);
  // 小组件、后台或另一帧改事项时，宿主不一定同时给当前页面发 data。
  // 这些事件带来的数据变更也要让看板立即重读，避免页面与卡片各自停在旧快照。
  nt.on("task.created", scheduleReload);
  nt.on("task.completed", scheduleReload);
  nt.on("task.updated", scheduleReload);
  nt.on("task.deleted", scheduleReload);
  nt.on("changed", scheduleReload);
  nt.on("context", () => {
    void updateContext();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      scheduleReload();
      void requestSync();
    }
  });
  window.addEventListener("online", () => {
    void requestSync();
  });
}

void boot();
