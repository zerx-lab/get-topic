import type { PageAnalysis, QuestionType } from '../analysis';

/** 相对路径中的一步：标签 + 规整后的 class 集合 + 同类兄弟序号（唯一时为 null）。 */
export interface PathStep {
  tag: string;
  cls: string[];
  nth: number | null;
}

/** 相对某根元素的路径；`[]` = 根自身。 */
export type ElementPath = PathStep[];

export type StripKind = 'index' | 'label' | 'score';

/** 文本字段的定位规则：元素相对路径 + 从其 textContent 剥掉的前后缀。 */
export interface TextRule {
  path: ElementPath;
  strip: StripKind[];
}

/** 题号 / 分值的定位规则：在容器或整页内按路径找到元素，再用固定正则取数。 */
export interface NumberRule {
  path: ElementPath;
  scope: 'container' | 'page';
  pattern: 'prefix' | 'progress' | 'score';
}

export interface OptionTemplate {
  /** 容器→选项项；最后一步 nth 固定为 null（全展开）。 */
  item: ElementPath;
  /** 相对 item。 */
  text: TextRule;
  labelMode: 'prefix' | 'element' | 'generated';
  /** labelMode === 'element' 时相对 item。 */
  label: ElementPath | null;
  /** 相对 item；解析到的元素须带 data-gt。 */
  click: ElementPath;
}

export interface QuestionTemplate {
  stem: TextRule;
  options: OptionTemplate | null;
  /** fill/short 输入框，相对容器。 */
  input: ElementPath | null;
  /** 相对容器；文本经 TYPE_WORDS 映射。 */
  typeText: ElementPath | null;
  fallbackType: QuestionType;
  index: { source: 'stem-prefix' } | NumberRule | null;
  score: { source: 'stem-suffix' } | NumberRule | null;
  answer: TextRule | null;
  /** 仅字符串值的 extra 键。 */
  extra: Record<string, TextRule>;
  /** true = 题干元素内 img[src] → extra.images。 */
  images: boolean;
}

export interface NavigationTemplate {
  /** 相对 body，nth 全部具体。 */
  next: ElementPath | null;
  prev: ElementPath | null;
  /** 相对 body，最后一步 nth=null；题号 = 元素文本 parseInt。 */
  jumps: ElementPath | null;
}

export interface PageTemplate {
  version: 1;
  /** body→题目容器；每一步 nth 均为 null（全展开，靠签名过滤）。 */
  container: ElementPath;
  /** skeletonSignature(container)。 */
  signature: string;
  question: QuestionTemplate;
  navigation: NavigationTemplate;
}

/** 云端返回的一条模板（body 已 JSON.parse）。 */
export interface StoredTemplate {
  id: string;
  signature: string;
  body: PageTemplate;
}

export type Extraction =
  | { ok: true; analysis: PageAnalysis; templateId: string }
  | { ok: false; reason: 'no-match' }
  | { ok: false; reason: 'invalid'; templateId: string };
