import type { QuestionType } from '../agent/types';

/** 一个选项的 label 与其对应可点击元素的 data-gt 锚点；抽题阶段没能定位则为 null。 */
export interface LiveOptionRef {
  label: string;
  ref: string | null;
}

/** session 循环需要的最小题目视图：云端 questionId（提交后才有）+ 抽题时定位到的 DOM 锚点。 */
export interface LiveQuestion {
  questionId: string;
  index: number | null;
  type: QuestionType;
  /** fill/short 输入框的 data-gt；其他题型或未定位为 null。 */
  ref: string | null;
  options: LiveOptionRef[];
}

/** 通过 ref 读到的当前 DOM 状态；选择类看 checked，文本类看 value。 */
export interface RefState {
  checked: boolean;
  value: string;
}

/** 把「data-gt 编号」解析为当前 DOM 状态的抽象；生产环境查真实 DOM，测试环境可传假实现。 */
export type ResolveRef = (ref: string) => RefState | null;

const CHOICE_TYPE_LOOKUP: Record<QuestionType, boolean> = {
  single: true,
  multiple: true,
  judge: true,
  fill: false,
  short: false,
  unknown: false,
};

/** 选择类题型（single/multiple/judge）用 "," 连接选中项 label 编码；fill/short 用输入框原文。 */
export function isChoiceQuestionType(type: QuestionType): boolean {
  return CHOICE_TYPE_LOOKUP[type];
}
