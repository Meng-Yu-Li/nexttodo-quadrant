import "./style.css";
import type { PluginOp, TaskId } from "@nexttodo/plugin";
import {
  ALL_FILTER,
  QUADRANTS,
  ROOT_FILTER,
  analyze,
  filterItems,
  itemsByQuadrant,
  normalizeState,
  pruneState,
  todayStr,
  unsortedItems,
  withQuadrant,
  type Analysis,
  type DataTask,
  type Lang,
  type QuadrantId,
  type QuadrantMeta,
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
  requestSync,
  requestSyncSoon,
  setBeforeSyncHook,
  trackedApply,
  trackedStorageSet,
  type SyncReason,
} from "./sync";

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
let triageCollapsed = false;
let creating = false;
let busy = false;
let stateDirty = false;
let reloadTimer: number | undefined;
let actionStatus = "";
let lastActionAt = 0;

/* ───────────────────────── 读数据、算四象限 ───────────────────────── */

async function dueLabelFor(task: DataTask, dueDate: string | null): Promise<string> {
  if (!dueDate || !task.due) return "";
  try {
    return await nt.format.due(task.due, false);
  } catch {
    return dueDate;
  }
}

async function loadData(initial = false) {
  if (initial) {
    booting = true;
    loadError = null;
    render();
  }
  try {
    const next = await nt.data();
    const tasks = next.tasks ?? [];
    if (!stateDirty) {
      if (!stateReady) {
        // 还没读到过 qd.state：先按空处理（全部「待归类」），不猜、不写；之后每次重画都从存储里读最新的。
        state = {};
        stateReady = true;
      } else {
        // 后台、详情面板或 agent 可能刚改过 qd.state：每次重画都从存储里读最新的，别拿旧的一份覆盖。
        const stored = normalizeState(await nt.storage.get(STORE_STATE));
        const pruned = pruneState(stored, tasks);
        state = pruned;
        if (pruned !== stored) {
          await saveState().catch(() => {
            stateDirty = true;
          });
        }
      }
    } else {
      const pruned = pruneState(state, tasks);
      if (pruned !== state) state = pruned;
    }
    const base = analyze(next, lang, state, todayStr(), names);
    const dueTexts = await Promise.all(base.active.map((item) => dueLabelFor(item.task, item.dueDate)));
    const active = base.active.map((item, index) => ({ ...item, dueText: dueTexts[index] ?? "" }));
    analysis = { ...base, active };
    if (folderFilter !== ALL_FILTER && !analysis.folderOptions.some((option) => option.id === folderFilter)) {
      folderFilter = ALL_FILTER;
    }
    booting = false;
    loadError = null;
    render();
  } catch (err) {
    booting = false;
    loadError = err instanceof Error ? err.message : String(err);
    render();
  }
}

/* ───────────────────────── 插件自己的两样数据 ───────────────────────── */

async function readConfig() {
  const cfg = await nt.storage.get(STORE_CONFIG);
  const sync = !(cfg && typeof cfg === "object" && !Array.isArray(cfg) && cfg.sync === false);
  return { sync, names: namesFromConfig(cfg) };
}

async function loadConfig() {
  try {
    const cfg = await readConfig();
    names = cfg.names;
    syncOn = cfg.sync;
  } catch {
    // 暂时读不到时保留上次显示的配置。
  }
}

async function saveConfig(cfg: { sync: boolean; names: QuadrantNameMap }) {
  await trackedStorageSet(STORE_CONFIG, { sync: cfg.sync, names: JSON.parse(JSON.stringify(cfg.names)) });
  names = cfg.names;
  syncOn = cfg.sync;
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
    <div class="bar-note"><span id="sync-status" class="bar-note-line">${esc(statusText())}</span><span class="bar-note-limit">${esc(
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
    <button class="task-check" type="button" data-done="${id}" aria-label="${esc(t("完成", "Complete"))}"><span class="task-check-box" aria-hidden="true"></span></button>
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
  const rows = items.map(renderTask).join("");
  const name = t("待归类", "Unsorted");
  const collapsed = triageCollapsed;
  return `<section class="triage${collapsed ? " collapsed" : ""}">
    <nt-card>
      <div class="triage-body">
        <div class="q-cap">
          <span class="q-name">${esc(name)}</span>
          <span class="q-count">(${items.length})</span>
          <button class="triage-toggle" type="button" data-toggle-triage aria-expanded="${collapsed ? "false" : "true"}" aria-label="${esc(
            collapsed ? t("展开待归类", "Expand unsorted") : t("收起待归类", "Collapse unsorted"),
          )}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        </div>
        ${
          collapsed
            ? ""
            : `<div class="q-list">${rows}</div>
        <div class="triage-hint">${esc(t("拖到下面任一格，或点开事项在详情里选", "Drag into a quadrant below, or open a task and pick one"))}</div>`
        }
      </div>
    </nt-card>
  </section>`;
}

function renderSettingsPage() {
  const rows = QUADRANTS.map((meta) => {
    const { id } = meta;
    return `<label class="settings-row"><span class="settings-label"><strong>${esc(id.toUpperCase())}</strong><small>${esc(t("四象限分组名称", "Quadrant group name"))}</small></span><input class="name-input" data-name="${id}" maxlength="30" value="${esc(names[id][lang])}" aria-label="${esc(t(`${id.toUpperCase()} 名称`, `${id.toUpperCase()} name`))}" placeholder="${esc(lang === "zh" ? meta.zh : meta.en)}" /></label>`;
  }).join("");
  app.innerHTML = `<div class="settings-page"><nt-card><div class="settings-card">
    <h1>${esc(t("四象限设置", "Quadrant settings"))}</h1>
    <p class="settings-help">${esc(t("修改分组名称后，待办标题旁的小标签也会更新，最多显示 8 个字。事项归类和颜色不变。", "Task badges show up to 8 characters of the new name. Assignments and colours stay unchanged."))}</p>
    <div class="settings-list">${rows}</div>
    <div class="settings-actions"><button id="save-settings" type="button">${esc(t("保存", "Save"))}</button><button id="reset-settings" class="secondary" type="button">${esc(t("恢复默认", "Restore defaults"))}</button></div>
    <p id="settings-status" class="settings-status" role="status"></p>
  </div></nt-card></div>`;
  const status = app.querySelector<HTMLElement>("#settings-status")!;
  const inputs = app.querySelectorAll<HTMLInputElement>("[data-name]");
  const controls = app.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button");
  app.querySelector("#reset-settings")!.addEventListener("click", () => {
    for (const input of inputs) input.value = DEFAULT_QUADRANT_NAMES[input.dataset.name as QuadrantId][lang];
    status.textContent = t("点击保存以恢复默认名称", "Save to restore defaults");
  });
  app.querySelector("#save-settings")!.addEventListener("click", async () => {
    controls.forEach(control => control.disabled = true);
    status.textContent = t("保存中…", "Saving…");
    try {
      // 设置弹窗和主页共用配置，只改当前语言，保留主页最新的标记开关。
      const cfg = await readConfig();
      for (const input of inputs) {
        const id = input.dataset.name as QuadrantId;
        cfg.names[id][lang] = input.value.trim().slice(0, 30) || DEFAULT_QUADRANT_NAMES[id][lang];
      }
      await saveConfig(cfg);
      if (cfg.sync) void requestSync();
      for (const input of inputs) input.value = nameOf(input.dataset.name as QuadrantId);
      status.textContent = t("已保存", "Saved");
    } catch {
      status.textContent = t("保存失败，请重试", "Save failed. Try again.");
    } finally {
      controls.forEach(control => control.disabled = false);
    }
  });
}

function render() {
  clearDragState();
  if (booting && !analysis) {
    app.innerHTML = `<div class="page"><div class="loading">${esc(t("加载中…", "Loading…"))}</div></div>`;
    return;
  }
  if (loadError) {
    app.innerHTML = `<div class="page">
      <nt-empty icon="list">${esc(t("读取事项失败", "Couldn't read tasks"))}<br>${esc(loadError)}</nt-empty>
      <div class="center"><nt-button id="retry">${esc(t("重新加载", "Reload"))}</nt-button></div>
    </div>`;
    return;
  }
  if (!analysis) return;

  const visible = filterItems(analysis.active, folderFilter);
  const triage = unsortedItems(visible);
  app.innerHTML = `<div class="page">
    ${renderBar()}
    ${triage.length ? renderTriage(triage) : ""}
    <div class="board">${QUADRANTS.map((meta) => renderQuadrant(meta, visible)).join("")}</div>
    <div class="foot"><span>${esc(
      t(
        "长按拖动换格；新建后会弹窗选格",
        "Long-press to drag; new tasks ask for a quadrant",
      ),
    )}</span><span class="mono">QUADRANT v1.10.7</span></div>
  </div>`;

  bindControls();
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
    await loadData(false);
    await requestSync();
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
  await persistQuadrant(taskId, quadrant);
  const name = nameOf(quadrant);
  try {
    await loadData(false);
    setActionStatus(t(`已移到「${name}」`, `Moved to “${name}”`), 2600);
    await requestSync();
  } finally {
    busy = false;
  }
  await toast(t(`已移到「${name}」`, `Moved to “${name}”`));
}

async function completeTask(taskId: string) {
  if (busy) return;
  busy = true;
  try {
    await trackedApply([
      { op: "task.update", id: taskId, done: true, done_at: Date.now(), today: todayStr() } as PluginOp,
    ]);
    await loadData(false);
    await requestSync();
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
  /** 从哪一格拖起；待归类的事项是 null。 */
  from: QuadrantId | null;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  row: HTMLElement;
  timer: number | null;
  active: boolean;
  ghost: HTMLElement | null;
  grabX: number;
  grabY: number;
  target: QuadrantId | null;
}

let drag: DragState | null = null;
let suppressClick = false;

/** ghost 挂在 document.body 上，不在 app 容器内；render 重建 DOM 或拖拽中断时都要兜底清掉，避免残影压住四格。 */
function clearDragGhosts() {
  for (const ghost of document.body.querySelectorAll<HTMLElement>(".drag-ghost")) ghost.remove();
}

function clearDragState() {
  if (drag && drag.timer !== null) window.clearTimeout(drag.timer);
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

function hitQuadrant(x: number, y: number): QuadrantId | null {
  for (const { q, rect } of quadRects()) {
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return q;
  }
  return null;
}

function markTarget(q: QuadrantId | null) {
  for (const el of app.querySelectorAll<HTMLElement>(".quad")) {
    el.classList.toggle("drop-target", Boolean(q) && el.dataset.q === q);
  }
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
  const q = hitQuadrant(drag.lastX, drag.lastY);
  drag.target = q;
  markTarget(q);
}

function endDrag(commit: boolean) {
  if (!drag) return;
  const d = drag;
  const ghost = d.ghost;
  document.removeEventListener("touchmove", preventTouch);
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
  if (commit && d.target && d.target !== d.from) void moveTask(d.id, d.target);
}

function bindDrag() {
  app.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (suppressClick) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-done]")) return;
    const row = target.closest<HTMLElement>(".task");
    if (!row?.dataset.taskId) return;
    const from = (row.dataset.q || null) as QuadrantId | null;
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
    void loadConfig().then(() => loadData(false)).then(() => requestSyncSoon(350));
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
      names = (await readConfig()).names;
      renderSettingsPage();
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
  await loadConfig();
  await loadState();
  await loadData(true);
  nt.on("data", scheduleReload);
  nt.on("context", () => {
    void updateContext();
  });
  // 详情面板、菜单或 AI 动作在别的 iframe 里改了格子：这里轮询插件存储，发现变化就重画，避免一直停在旧象限。
  setInterval(async () => {
    if (busy || booting || stateDirty) return;
    try {
      const stored = normalizeState(await nt.storage.get(STORE_STATE));
      const alive = new Set((analysis?.active ?? []).map((entry) => String(entry.task.id)));
      const expected: QuadState = {};
      for (const [id, quadrant] of Object.entries(stored)) {
        if (alive.has(id)) expected[id] = quadrant;
      }
      const same =
        Object.keys(expected).length === Object.keys(state).length &&
        Object.entries(expected).every(([id, quadrant]) => state[id] === quadrant);
      if (!same) {
        state = expected;
        await loadData(false);
      }
    } catch {
      /* 轮询失败等下一轮 */
    }
  }, 5_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      scheduleReload();
      void requestSync();
    }
  });
  window.addEventListener("online", () => {
    void requestSync();
  });
  void requestSync();
}

void boot();
