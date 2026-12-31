/* 新建事项后由「接下来」顶部的监听面板弹出：四格点一下，马上就归位。
 * 也可以点「暂不归类」关掉，之后在事项详情或 ⋯ 菜单里再选。 */
import "./panel.css";
import type { Data } from "@nexttodo/plugin";
import { gridHtml } from "./picker";
import {
  normalizeConfig,
  normalizeState,
  taskWritable,
  type DataTask,
  type Lang,
  type QuadState,
  type QuadrantId,
  type QuadrantNameMap,
} from "./model";
import { STORE_CONFIG, STORE_SKIP, STORE_STATE, requestSync, trackedStorageSet, writeQuadrant } from "./sync";
import { QuadrantCommandError, prepareClearToUnsorted, quadrantCommandText } from "./quadrant-command";

const app = document.querySelector<HTMLElement>("#app")!;
const args = (nt.context.args && typeof nt.context.args === "object" && !Array.isArray(nt.context.args)
  ? nt.context.args
  : {}) as { task?: unknown; title?: unknown; flash?: unknown };
const taskId = typeof args.task === "string" || typeof args.task === "number" ? String(args.task) : "";
let title = typeof args.title === "string" ? args.title : "";
/** 上一个框刚选完的提示：以半透明、可点穿的浮层显示在本框上方，不挡下面的选项。 */
const flash = typeof args.flash === "string" ? args.flash : "";
let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let state: QuadState = {};
let names: QuadrantNameMap = normalizeConfig(null).names;
let showClearEntry = true;
let currentData: Data | null = null;
let currentTask: DataTask | null = null;
let loaded = false;
let busy = false;
let loadError: string | null = null;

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
  try {
    // 监听面板在配置读取异常时仍会询问，选格框也要能使用默认名称。
    const [data, raw, cfg] = await Promise.all([
      nt.data(),
      nt.storage.get(STORE_STATE),
      nt.storage.get(STORE_CONFIG).catch(() => ({ showClearEntry: false })),
    ]);
    const config = normalizeConfig(cfg);
    currentData = data;
    state = normalizeState(raw);
    names = config.names;
    showClearEntry = config.showClearEntry;
    const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
    currentTask = task ?? null;
    if (task) title = task.title;
    // 事项在弹窗打开前已被删除、完成或放弃：直接关掉，不弹“已经不在”的框。
    if (!task || task.status === "done" || task.status === "dropped") {
      try {
        await nt.ui.close(null);
      } catch {
        /* 对话框已关也没关系 */
      }
      return;
    }
    loadError = null;
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }
  loaded = true;
  render();
}

function closeButton(): string {
  return `<div class="dlg-foot"><button class="dlg-skip" type="button" id="skip">${esc(t("关闭", "Close"))}</button></div>`;
}

function render() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  if (!loaded) {
    app.innerHTML = "";
    return;
  }
  if (loadError) {
    app.innerHTML = `<div class="dlg"><div class="panel-empty">${esc(loadError)}${closeButton()}</div></div>`;
    return;
  }
  if (!currentTask || !taskId) {
    app.innerHTML = `<div class="dlg"><div class="panel-empty">${esc(t("这个事项已经不在了，可能已被删除。", "This task has gone; it may have been deleted."))}${closeButton()}</div></div>`;
    return;
  }
  const current = (taskId in state ? state[taskId] : null) ?? null;
  app.innerHTML = `<div class="dlg">
    ${flash ? `<div class="dlg-flash" role="status">${esc(flash)}</div>` : ""}
    <div class="dlg-task">${esc(title || t("未命名事项", "Untitled"))}</div>
    <p class="dlg-sub">${esc(t("点一格，马上归位；拿不准就暂不归类，之后在详情里还能选。", "Tap one to file it now; or leave it unsorted and choose later in its details."))}</p>
    ${gridHtml(current, lang, names)}
    <div class="dlg-foot">
      ${current && showClearEntry ? `<button class="dlg-skip dlg-clear" type="button" id="clear-q">${esc(t("清回待归类", "Clear to unsorted"))}</button>` : ""}
      <button class="dlg-skip" type="button" id="skip-recent">${esc(t("跳过", "Skip"))}</button><button class="dlg-skip" type="button" id="skip">${esc(t("暂不归类", "Leave unsorted"))}</button>
    </div>
  </div>`;
}

async function choose(quadrant: QuadrantId) {
  if (busy || !taskId) return;
  busy = true;
  try {
    if (currentTask && currentData && !taskWritable(currentData, currentTask)) {
      throw new Error(t("这个事项在只读共享的文件夹里，改不了。", "This task is in a read-only shared folder."));
    }
    await writeQuadrant(taskId, quadrant);
    state = { ...state, [taskId]: quadrant };
    await requestSync();
    const name = names[quadrant][lang];
    const message = lang === "zh" ? `已放进「${name}」` : `Filed under “${name}”`;
    // 把提示交给监听面板：还有下一个框时作为半透明、可点穿的浮层显示在下一个框里；
    // 没有下一个框时再退回普通 toast，保证既有提示又不遮挡选项。
    await nt.ui.close({ quadrant, message });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await toast(
      message === "write budget"
        ? t("写入太频繁，请稍后再试", "Too many writes; try again in a moment")
        : message,
    );
    busy = false;
  }
}

async function clearToUnsorted() {
  if (busy || !taskId) return;
  if (!(taskId in state)) return;
  busy = true;
  try {
    await prepareClearToUnsorted(taskId);
    const next = { ...state };
    delete next[taskId];
    state = next;
    // 与 agent 的 none、拖拽清回走同一对账路径：星标、日历标记随撤。
    await requestSync();
    await nt.ui.close({ cleared: true, message: t("已清回待归类", "Moved back to Unsorted") });
  } catch (err) {
    busy = false;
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
  }
}

async function skipRecent() {
  if (busy) return;
  busy = true;
  try {
    // 记下这次「跳过」的时刻：监听面板据此让此刻之前创建、仍在待归类的事项都不再弹窗，
    // 它们本来就没有格子记录，也就是统一按「暂不归类」处理；此刻之后新建的照常询问。
    await trackedStorageSet(STORE_SKIP, Date.now());
    await toast(t("当前待归类事项已全部跳过", "All unsorted tasks so far skipped"));
    await nt.ui.close({ skipped: true });
  } catch (err) {
    busy = false;
    const message = err instanceof Error ? err.message : String(err);
    await toast(
      message === "write budget"
        ? t("写入太频繁，请稍后再试", "Too many writes; try again in a moment")
        : message,
    );
  }
}

app.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("#clear-q")) {
    void clearToUnsorted();
    return;
  }
  if (target.closest("#skip-recent")) {
    void skipRecent();
    return;
  }
  if (target.closest("#skip")) {
    void nt.ui.close(null);
    return;
  }
  const button = target.closest<HTMLElement>("[data-q]");
  const quadrant = button?.dataset.q;
  if (quadrant === "q1" || quadrant === "q2" || quadrant === "q3" || quadrant === "q4") {
    void choose(quadrant);
  }
});

nt.on("context", () => {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  if (nextLang !== lang) {
    lang = nextLang;
    render();
  }
});

void load();
