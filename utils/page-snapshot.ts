/** 交给 AI 的页面精简表示；由 content script 生成。 */
export interface PageSnapshot {
  url: string;
  title: string;
  /** 去掉脚本/样式/隐藏节点、只保留少量属性的 HTML。 */
  html: string;
  /** 超出 `maxChars` 被截断。 */
  truncated: boolean;
}

export interface SerializeOptions {
  maxChars?: number;
  /** 判定元素是否可见；默认基于布局盒，测试环境可替换。 */
  isVisible?: (el: Element) => boolean;
}

/** 序列化与结构签名都跳过的标签（大写 tagName）。 */
export const SKIP_TAGS: Record<string, true> = {
  SCRIPT: true,
  STYLE: true,
  NOSCRIPT: true,
  TEMPLATE: true,
  SVG: true,
  CANVAS: true,
  VIDEO: true,
  AUDIO: true,
  IFRAME: true,
  LINK: true,
  META: true,
  HEAD: true,
  PATH: true,
};

/** 对识别题目结构有帮助的属性；其余（style、其他 data-*、事件、href）全部丢弃。 */
const KEEP_ATTRS = [
  'id',
  'class',
  'name',
  'type',
  'value',
  'checked',
  'selected',
  'disabled',
  'placeholder',
  'role',
  'for',
  'alt',
  'aria-label',
  'aria-checked',
  'aria-selected',
  /** stampRefs 打的可交互元素编号，抽题结果与远程作答回填靠它定位 DOM。 */
  'data-gt',
] as const;

const VOID_TAGS: Record<string, true> = { input: true, br: true, hr: true, img: true };

const MAX_ATTR_LEN = 80;
const DEFAULT_MAX_CHARS = 80_000;

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

/** 默认可见性判定：有布局盒即可见。 */
export function defaultIsVisible(el: Element): boolean {
  return el.getClientRects().length > 0;
}

/**
 * 把 DOM 序列化为精简 HTML：跳过脚本/媒体/隐藏节点，属性只保留白名单并截断，
 * 文本折叠空白。输出上限 `maxChars`，超出则截断并标记。
 */
export function serializePage(doc: Document, options: SerializeOptions = {}): PageSnapshot {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const isVisible = options.isVisible ?? defaultIsVisible;
  const parts: string[] = [];
  let length = 0;
  let truncated = false;

  const push = (chunk: string): boolean => {
    if (length + chunk.length > maxChars) {
      truncated = true;
      return false;
    }
    parts.push(chunk);
    length += chunk.length;
    return true;
  };

  const walk = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ');
      if (text.trim() === '') return true;
      return push(escapeText(text));
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return true;
    const el = node as Element;
    if (SKIP_TAGS[el.tagName]) return true;
    if (el !== doc.body && !isVisible(el)) return true;

    const tag = el.tagName.toLowerCase();
    let open = `<${tag}`;
    for (const name of KEEP_ATTRS) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      const trimmed = value.length > MAX_ATTR_LEN ? value.slice(0, MAX_ATTR_LEN) : value;
      open += trimmed === '' ? ` ${name}` : ` ${name}="${escapeAttr(trimmed)}"`;
    }
    // 表单控件的当前状态不在 attribute 里，显式补上。
    if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
      if (el.checked && !el.hasAttribute('checked')) open += ' checked';
    } else if (
      (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
      el.value &&
      !el.hasAttribute('value')
    ) {
      open += ` value="${escapeAttr(el.value.slice(0, MAX_ATTR_LEN))}"`;
    }
    open += '>';
    if (!push(open)) return false;

    for (const child of el.childNodes) {
      if (!walk(child)) return false;
    }
    return VOID_TAGS[tag] ? true : push(`</${tag}>`);
  };

  if (doc.body) walk(doc.body);

  return {
    url: doc.location?.href ?? '',
    title: doc.title,
    html: parts.join(''),
    truncated,
  };
}
