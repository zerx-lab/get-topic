import { z } from 'zod';

/**
 * 题目结构（插件侧临时定义）。
 * 云端 exam/question proto 定型后以 proto 为准，这里只保留抽取所需的最小字段。
 */
export const QUESTION_TYPES = ['single', 'multiple', 'judge', 'fill', 'short', 'unknown'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QuestionOption = z.object({
  label: z.string(),
  text: z.string(),
});

export const Question = z.object({
  /** 页面上的题号；无法确定为 null。 */
  index: z.number().nullable().default(null),
  type: z.enum(QUESTION_TYPES).catch('unknown'),
  stem: z.string().min(1),
  options: z.array(QuestionOption).default([]),
  score: z.number().nullable().default(null),
  /** 页面已展示的答案（如解析页）；未展示为 null。 */
  answer: z.string().nullable().default(null),
});

export const PageAnalysis = z.object({
  isQuizPage: z.boolean(),
  reason: z.string().default(''),
  /** 试卷/测验名称。 */
  title: z.string().nullable().default(null),
  questions: z.array(Question).default([]),
});

export type QuestionOption = z.infer<typeof QuestionOption>;
export type Question = z.infer<typeof Question>;
export type PageAnalysis = z.infer<typeof PageAnalysis>;
