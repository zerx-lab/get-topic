/**
 * 页面解析结果的插件侧类型；与 `cloud/proto/zerx/v1/exam.proto` 的 `PageAnalysis` 1:1 对应
 * （由 `utils/cloud.ts` 的 `fromAnalyzePageResponse` 映射；`optional` 字段映射为 `null`）。
 * 解析由云端完成，插件不再持有 zod schema。
 */
export const QUESTION_TYPES = ['single', 'multiple', 'judge', 'fill', 'short', 'unknown'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface QuestionOption {
  label: string;
  text: string;
  /** 点击可选中该选项的元素（input/label/role=radio 等）的 data-gt；不确定为 null。仅供插件本地定位 DOM。 */
  ref: string | null;
}

/** 页面展示的、核心字段之外的题目信息；键由模型按含义命名，值为原文或数字。 */
export type QuestionExtra = Record<string, string | number | boolean | null | string[]>;

export interface Question {
  /** 页面题号；云端已在识别不到时退化为本页顺序（1 起）。 */
  index: number;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  score: number | null;
  /** 页面已展示的答案（如解析页）；未展示为 null。 */
  answer: string | null;
  extra: QuestionExtra;
  /** fill/short 题型输入框的 data-gt；其他题型或不确定为 null。仅供插件本地定位 DOM。 */
  ref: string | null;
}

/** 答题卡/题号导航中一个可点击题号：题号 + 对应元素的 data-gt。 */
export interface NavigationJump {
  index: number;
  ref: string;
}

/** 页面导航控件：下一题/上一题按钮与答题卡题号跳转；均只记录 data-gt，仅供插件本地定位 DOM。 */
export interface PageNavigation {
  next: string | null;
  prev: string | null;
  jumps: NavigationJump[];
}

export interface PageAnalysis {
  isQuizPage: boolean;
  reason: string;
  /** 试卷/测验名称。 */
  title: string | null;
  questions: Question[];
  navigation: PageNavigation;
}
