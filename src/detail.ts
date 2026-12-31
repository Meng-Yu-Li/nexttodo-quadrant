import "./panel.css";
import { currentLabel, gridHtml } from "./picker";
import {
  normalizeConfig,
  normalizeState,
  quadrantOf,
  type Lang,
  type QuadState,
  type QuadrantId,
  type QuadrantNameMap,
} from "./model";
import { STORE_CONFIG, STORE_STATE, syncAfterChange, writeQuadrant } from "./sync";
import { QuadrantCommandError, prepareClearToUnsorted, quadrantCommandText } from "./quadrant-command";

const app = document.querySelector<HTMLElement>("#app")!;
const taskId = nt.context.task ? String(nt.context.task) : "";
let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let state: QuadState = {};
let names: QuadrantNameMap = normalizeConfig(null).names;
let showClearEntry = true;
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
    const [data, raw, cfg] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE), nt.storage.get(STORE_CONFIG)]);
    const config = normalizeConfig(cfg);
    state = normalizeState(raw);
    names = config.names;
    showClearEntry = config.showClearEntry;
    const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
    hasTask = Boolean(task);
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
          <span class="pick-now">${esc(currentLabel(current, lang, names))}</span>
        </div>
        <p class="pick-sub">${esc(t("点一下，把这个事项放进哪一格。", "Tap a quadrant for this task."))}</p>
        ${gridHtml(current, lang, names)}
        ${current && showClearEntry ? `<button class="qclear" type="button" data-clear="1">${esc(t("清回待归类", "Clear to unsorted"))}</button>` : ""}
      </div>
    </nt-card>
  </div>`;
}

async function choose(quadrant: QuadrantId) {
  if (busy || !taskId || !hasTask) return;
  if (quadrantOf(state, taskId) === quadrant) return;
  busy = true;
  try {
    await writeQuadrant(taskId, quadrant);
    state = { ...state, [taskId]: quadrant };
    render();
    await syncAfterChange();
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

async function clearToUnsorted() {
  if (busy || !taskId || !hasTask) return;
  if (!quadrantOf(state, taskId)) return;
  busy = true;
  try {
    await prepareClearToUnsorted(taskId);
    const next = { ...state };
    delete next[taskId];
    state = next;
    render();
    // 与 agent 的 none、拖拽清回走同一对账路径：星标、日历标记随撤。
    await syncAfterChange();
    await toast(t("已清回待归类", "Moved back to Unsorted"));
  } catch (err) {
    const message =
      err instanceof QuadrantCommandError
        ? quadrantCommandText(err.code, lang, taskId)
        : err instanceof Error
          ? err.message
          : String(err);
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
    return;
  }
  if ((event.target as HTMLElement).closest("[data-clear]")) {
    void clearToUnsorted();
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
