/* 界面（详情 / ⋮ 菜单 / 选格弹窗 / 拖拽）与 agent 共用的象限写入口：
 * 统一做事项存在性、完成/放弃、只读共享校验，再写 qd.state。
 * 对账（syncAfterChange）与本地渲染由各调用方按自己的 UI 流程处理。 */
import {
  normalizeState,
  quadrantChangeError,
  quadrantOf,
  type Lang,
  type QuadrantChangeErrorCode,
} from "./model";
import { STORE_STATE, writeQuadrant } from "./sync";

/** 校验未通过时抛出；code 供调用方映射成当前语言的提示。 */
export class QuadrantCommandError extends Error {
  code: QuadrantChangeErrorCode;

  constructor(code: QuadrantChangeErrorCode) {
    super(code);
    this.name = "QuadrantCommandError";
    this.code = code;
  }
}

/** 与 actions.ts 保持一致的中英文错误文案。 */
export function quadrantCommandText(code: QuadrantChangeErrorCode, lang: Lang, taskId: string): string {
  if (lang === "zh") {
    switch (code) {
      case "task-not-found":
        return `找不到事项 ${taskId}，可能已被删除。`;
      case "task-done-or-dropped":
        return "这个事项已经完成或已放弃，不能再改象限。";
      case "task-readonly":
        return "这个事项在只读共享的文件夹里，改不了。";
    }
  }
  switch (code) {
    case "task-not-found":
      return `Task ${taskId} was not found; it may have been deleted.`;
    case "task-done-or-dropped":
      return "This task is done or dropped; its quadrant can't be changed.";
    case "task-readonly":
      return "This task is in a read-only shared folder and can't be changed.";
  }
}

/** 清回待归类：校验事项可改后删除 qd.state 中的象限 key。
 *  返回是否真的发生了变化（原本就在待归类时为 false）。 */
export async function prepareClearToUnsorted(taskId: string): Promise<{ changed: boolean }> {
  const [data, rawState] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE)]);
  const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
  const code = quadrantChangeError(data, task);
  if (code) throw new QuadrantCommandError(code);

  const before = quadrantOf(normalizeState(rawState), taskId);
  const changed = await writeQuadrant(taskId, "none");
  return { changed: changed && before !== null };
}
