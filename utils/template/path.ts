import { normalizeClasses } from './skeleton';
import type { ElementPath, PathStep } from './types';

/** 两步在 tag/cls 上相等（忽略 nth）。 */
export function sameShape(a: PathStep, b: PathStep): boolean {
  if (a.tag !== b.tag || a.cls.length !== b.cls.length) return false;
  for (let i = 0; i < a.cls.length; i += 1) {
    if (a.cls[i] !== b.cls[i]) return false;
  }
  return true;
}

function matchesStep(el: Element, step: PathStep): boolean {
  if (el.tagName.toLowerCase() !== step.tag) return false;
  const cls = normalizeClasses(el);
  if (cls.length !== step.cls.length) return false;
  for (let i = 0; i < cls.length; i += 1) {
    if (cls[i] !== step.cls[i]) return false;
  }
  return true;
}

/** 元素在父元素内的一步：标签 + 规整 class + 同类兄弟序号（只有自己时 null）。 */
export function stepOf(el: Element): PathStep {
  const step: PathStep = { tag: el.tagName.toLowerCase(), cls: normalizeClasses(el), nth: null };
  const parent = el.parentElement;
  if (parent === null) return step;

  let nth = 0;
  let total = 0;
  for (const sib of parent.children) {
    if (!matchesStep(sib, step)) continue;
    if (sib === el) nth = total;
    total += 1;
  }
  step.nth = total > 1 ? nth : null;
  return step;
}

/** 从 `el` 向上到 `root`（不含 root）的路径；`el` 不在 root 内返回 null。 */
export function buildPath(root: Element, el: Element): ElementPath | null {
  const steps: PathStep[] = [];
  let cur: Element | null = el;
  while (cur !== null && cur !== root) {
    steps.push(stepOf(cur));
    cur = cur.parentElement;
  }
  if (cur !== root) return null;
  steps.reverse();
  return steps;
}

/**
 * 逐步展开路径：每步对每个候选取元素子节点中 tag 与 cls 相等的，`nth !== null`
 * 取第 nth 个，否则全部；返回最终候选（DOM 顺序）。`[]` 返回 `[root]`。
 */
export function resolvePath(root: Element, path: ElementPath): Element[] {
  let candidates: Element[] = [root];
  for (const step of path) {
    const next: Element[] = [];
    for (const cand of candidates) {
      let seen = 0;
      for (const child of cand.children) {
        if (!matchesStep(child, step)) continue;
        if (step.nth === null) next.push(child);
        else if (seen === step.nth) {
          next.push(child);
          break;
        }
        seen += 1;
      }
    }
    if (next.length === 0) return [];
    candidates = next;
  }
  return candidates;
}

/** 最后一步 nth 置 null（匹配全部同类兄弟）。 */
export function generalizeLast(path: ElementPath): ElementPath {
  const last = path.at(-1);
  if (last === undefined) return path;
  return [...path.slice(0, -1), { ...last, nth: null }];
}

/** 全部步骤 nth 置 null。 */
export function generalizeAll(path: ElementPath): ElementPath {
  return path.map((s) => ({ ...s, nth: null }));
}

/** 路径序列化为可比较的字符串（学习时校验多个选项项的内部路径一致）。 */
export function pathKey(path: ElementPath): string {
  return path.map((s) => `${s.tag}.${s.cls.join('.')}:${s.nth ?? '*'}`).join('/');
}
