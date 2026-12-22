import "./panel.css";
import type { Data } from "@nexttodo/plugin";
import { currentLabel, gridHtml } from "./picker";
import {
  normalizeState,
  quadrantOf,
  taskMarkerHit,
  taskWritable,
  type DataTask,
  type Lang,
  type QuadState,
  type QuadrantId,
} from "./model";
import {
  STORE_STATE,
  assignQuadrant,
  markerCleanupOp,
  requestSync,
  trackedApply,
  trackedStorageSet,
} from "./sync";

const app = document.querySelector<HTMLElement>("#app")!;
const taskId = nt.context.task ? String(nt.context.task) : "";
let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let state: QuadState = {};
let currentData: Data | null = null;
let currentTask: DataTask | null = null;
let hasTask = false;
let busy = false;
let loadError: string | null = null;
let reloadTimer: number | undefined;

const t = (zhText: string, enText: string) => (lang === "zh" ? zhText : enText);
const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

async function toast(message: string) {
  try {
    await nt.ui.toast(message);
  } catch {
    /* toast is optional */
  }
}

async function load() {
  if (!taskId) {
    hasTask = false;
    render();
    return;
  }
  try {
    const [data, raw] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE)]);
    currentData = data;
    state = normalizeState(raw);
    const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
    currentTask = task ?? null;
    hasTask = Boolean(task);
    // 前台也清一次指令标签：后台暂停或没收到事件时，旧象限标签不会一直挂着。
    if (task && taskWritable(data, task)) {
      if (!(taskId in state)) {
        const hit = taskMarkerHit(task);
        if (hit) {
          state = { ...state, [taskId]: hit.quadrant };
          try {
            await trackedStorageSet(STORE_STATE, state);
          } catch {
            /* 存不下去先按本地显示，对账时再补 */
          }
        }
      }
      const op = markerCleanupOp(task);
      if (op) {
        try {
          await trackedApply([op]);
        } catch {
          /* 标签清理失败留给后台重试 */
        }
      }
    }
    loadError = null;
    render();
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
    render();
  }
}

function render() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  if (loadError) {
    app.innerHTML = `<div class="panel"><nt-card><div class="pick"><div class="pick-title">${esc(t("四象限", "Quadrant"))}</div><div class="pick-sub">${esc(loadError)}</div></div></nt-card></div>`;
    return;
  }
  if (!hasTask) {
    app.innerHTML = `<div class="panel"><nt-card><div class="panel-empty">${esc(t("找不到这个事项，可能已被删除。", "This task can’t be found; it may have been deleted."))}</div></nt-card></div>`;
    return;
  }
  const current = quadrantOf(state, taskId);
  app.innerHTML = `<div class="panel">
    <nt-card>
      <div class="pick">
        <div class="pick-head">
          <span class="pick-title">${esc(t("四象限", "Quadrant"))}</span>
          <span class="pick-now">${esc(currentLabel(current, lang))}</span>
        </div>
        <p class="pick-sub">${esc(t("点一下，把这个事项放进哪一格；也可以直接在本体的添加栏里写 #Q1–#Q4。", "Tap a quadrant for this task, or add #Q1–#Q4 in NextTodo’s own add bar."))}</p>
        ${gridHtml(current, lang)}
      </div>
    </nt-card>
  </div>`;
}

async function choose(quadrant: QuadrantId) {
  if (busy || !taskId || !currentTask || !currentData) return;
  if (quadrantOf(state, taskId) === quadrant) return;
  busy = true;
  try {
    await assignQuadrant(currentTask, quadrant, currentData);
    state = { ...state, [taskId]: quadrant };
    render();
    await requestSync();
    const meta = currentLabel(quadrant, lang);
    await toast(lang === "zh" ? `已移到「${meta.replace(/^当前：/, "")}」` : `Moved to “${meta.replace(/^Now: /, "")}”`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await toast(
      message === "write budget"
        ? t("写入太频繁，请稍后再试", "Too many writes; try again in a moment")
        : message,
    );
  } finally {
    busy = false;
  }
}

function scheduleReload() {
  if (reloadTimer !== undefined) window.clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => {
    reloadTimer = undefined;
    void load();
  }, 200);
}

app.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-q]");
  const quadrant = button?.dataset.q;
  if (quadrant === "q1" || quadrant === "q2" || quadrant === "q3" || quadrant === "q4") {
    void choose(quadrant);
  }
});

nt.on("data", scheduleReload);
nt.on("context", () => {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  if (nextLang !== lang) {
    lang = nextLang;
    render();
  }
});

void load();
