import { z } from 'zod';

/**
 * 题目结构（插件侧临时定义）。
 * 云端 exam/question proto 定型后以 proto 为准，这里只保留抽取所需的最小字段。
 */
export const QUESTION_TYPES = ['single', 'multiple', 'judge', 'fill', 'short', 'unknown'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** 模型偶尔用 null 表示“没有”，对必填字符串一律折成空串。 */
const looseString = z.string().nullable().transform((v) => v ?? '');

export const QuestionOption = z.object({
  label: looseString,
  text: looseString,
  /** 点击可选中该选项的元素（input/label/role=radio 等）的 data-gt；不确定为 null。仅供插件本地定位 DOM，不上传云端。 */
  ref: z.string().nullable().default(null),
});

/** 页面展示的、核心字段之外的题目信息；键由模型按含义命名，值为原文或数字。 */
export const QuestionExtra = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]),
);

/** 模型原始输出；index 为 null 时由 PageAnalysis 按页面顺序补齐。 */
const RawQuestion = z.object({
  /** 页面上的题号；模型无法确定为 null。 */
  index: z.number().nullable().default(null),
  type: z.enum(QUESTION_TYPES).catch('unknown'),
  stem: z.string().min(1),
  options: z.array(QuestionOption).default([]),
  score: z.number().nullable().default(null),
  /** 页面已展示的答案（如解析页）；未展示为 null。 */
  answer: z.string().nullable().default(null),
  /** 页面有什么就放什么：标题、知识点、难度、解析、提示、图片地址……不同页面字段集合不同。 */
  extra: QuestionExtra.default({}),
  /** fill/short 题型输入框的 data-gt；其他题型或不确定为 null。仅供插件本地定位 DOM，不上传云端。 */
  ref: z.string().nullable().default(null),
});

/** 答题卡/题号导航中一个可点击题号：题号 + 对应元素的 data-gt。 */
export const NavigationJump = z.object({
  index: z.number(),
  /** 点击可跳转到该题号的元素的 data-gt；仅供插件本地定位 DOM，不上传云端。 */
  ref: z.string(),
});

/** 页面导航控件：下一题/上一题按钮与答题卡题号跳转；均只记录 data-gt，仅供插件本地定位 DOM，不上传云端。 */
export const PageNavigation = z.object({
  /** 下一题/下一页按钮的 data-gt；没有或不确定为 null。 */
  next: z.string().nullable().default(null),
  /** 上一题/上一页按钮的 data-gt；没有或不确定为 null。 */
  prev: z.string().nullable().default(null),
  /** 答题卡/题号导航中每个可点击题号；模型给出 ref 为 null 或题号非数字的条目直接丢弃。 */
  jumps: z
    .array(z.object({ index: z.number().nullable(), ref: z.string().nullable() }))
    .default([])
    .transform((items) =>
      items.flatMap((j): NavigationJump[] => (j.index !== null && j.ref ? [{ index: j.index, ref: j.ref }] : [])),
    ),
});

export const PageAnalysis = z.object({
  isQuizPage: z.boolean(),
  reason: looseString.default(''),
  /** 试卷/测验名称。 */
  title: z.string().nullable().default(null),
  /** 题号：模型识别到的页面题号；识别不到时退化为该题在本页的顺序（1 起），保证顺序总是可用。 */
  questions: z
    .array(RawQuestion)
    .default([])
    .transform((items) => items.map((q, i) => ({ ...q, index: q.index ?? i + 1 }))),
  navigation: PageNavigation.default({ next: null, prev: null, jumps: [] }),
});

export type QuestionOption = z.infer<typeof QuestionOption>;
export type Question = z.infer<typeof PageAnalysis>['questions'][number];
export type NavigationJump = z.infer<typeof NavigationJump>;
export type PageNavigation = z.infer<typeof PageNavigation>;
export type PageAnalysis = z.infer<typeof PageAnalysis>;
