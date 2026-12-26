import type { Card, Data } from "@nexttodo/plugin";
import { QUADRANTS, UNSORTED_BADGE, itemsByQuadrant, unsortedItems, taskWritable, type DataTask, type Lang, type QuadConfig, type TaskInfo } from "./model";

export const CARD_NAME = "quadrant";
const BOARD_START = '<div class="board';
const REDRAW = /^<div class="board qd-redraw-(\d+)\b/;

/** 不切开代理对。按 UTF-16 长度保守限制，兼顾读屏文本和 HTML 的大小上限。 */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** 同看板使用已排序的未完成事项。卡片也会被其他插件读取，隐藏标题时不把它们写进任何字段。 */
export function buildCard(data: Data, active: TaskInfo[], config: QuadConfig, lang: Lang) {
  const zh = lang === "zh";
  const empty = zh ? "暂无事项" : "No tasks";
  const refresh = zh ? "刷新" : "Refresh";
  const summaries: string[] = [];
  const completions = new Map<string, DataTask>();

  function group(label: string, items: TaskInfo[], limit: number) {
    const count = String(items.length);
    // 最多 5 行，每行加换行不超过 40 个字符。给每格保留计数和第一条事项的位置。
    const summary = clip(label, 12) + " (" + count + ")";
    const preview = config.widgetTitles ? items.slice(0, limit) : [];
    const titles = preview.map(({ task }) => task.title.replace(/\s+/g, " ").trim());
    summaries.push(titles.length ? summary + " " + clip(titles[0]!, 38 - summary.length) : summary);
    const rows = preview.map(({ task }, i) => {
      const title = titles[i]!;
      let button = "";
      if (taskWritable(data, task)) {
        // 按事项和重复次数定位，不能用排序位置。旧图上的第二次点击不能完成下一期。
        const occurrence = task.due?.repeat ? `:${task.due.date}:${task.completions?.count ?? 0}` : "";
        const action = `done:${task.id}${occurrence}`;
        completions.set(action, task);
        const label = (zh ? "完成 " : "Complete ") + clip(title, 24);
        button = `<span class="done" data-action="${escapeText(action).replaceAll('"', "&quot;")}" aria-label="${escapeText(label).replaceAll('"', "&quot;")}"></span>`;
      }
      return `<div class="task">${button}<span class="title">${escapeText(clip(title, 96))}</span></div>`;
    }).join("");
    return { count, rows: rows || (config.widgetTitles ? `<div class="empty">${empty}</div>` : "") };
  }

  const inbox = UNSORTED_BADGE[lang];
  const pending = group(inbox, unsortedItems(active), 1);
  const cells = QUADRANTS.map((meta) => {
    const name = config.names[meta.id][lang];
    const label = !zh && name === meta.en ? meta.enTitle : name;
    const { count, rows } = group(label, itemsByQuadrant(active, meta.id), 3);
    return `<div class="cell ${meta.id}">
      <div class="cap"><b class="pill"><span class="full">${escapeText(label)}</span><span class="short">${meta.id.toUpperCase()}</span></b><b class="count">${count}</b></div>
      ${rows}
    </div>`;
  }).join("");
  const html = `${BOARD_START}${config.widgetTitles ? "" : " counts"}">
    <div class="inbox">
      <b>${inbox}</b><b class="count">${pending.count}</b>${pending.rows}
      <span class="refresh" data-action="refresh" aria-label="${refresh}">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10a8 8 0 1 0-1.5 7M20 4v6h-6"/></svg>
        <span>${refresh}</span>
      </span>
    </div>
    <div class="grid">${cells}</div>
  </div>`;
  return { card: { title: zh ? "四象限" : "Quadrant", text: summaries.join("\n"), html }, completions };
}

// Android 可能已经保存新卡片，但画到桌面时被中断。宿主按内容去重，还会按 HTML 缓存图片。
// 仅在请求补画时更换根元素的无样式类名。普通对账忽略它，避免写卡触发 data 后反复改回去。
export function cardUpdate(card: Card, redraw: boolean, saved: Card | undefined): Card | undefined {
  if (!saved) return card;
  const same = saved && saved.title === card.title && saved.text === card.text
    && saved.html?.replace(REDRAW, BOARD_START) === card.html
    && saved.value == null && saved.progress == null;
  if (!redraw) return same ? undefined : card;

  // Android may have accepted a changed card while the old picture is still on the
  // launcher. A redraw request must change the HTML even when the task data already
  // differs, otherwise the host can keep reusing the old bitmap until resize.
  const revision = Number(saved?.html?.match(REDRAW)?.[1] ?? 0) + 1;
  return { ...card, html: card.html?.replace(BOARD_START, `${BOARD_START} qd-redraw-${revision}`) };
}
