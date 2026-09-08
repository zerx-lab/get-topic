import { AiError, complete, type AiConfig } from '../ai';
import type { PageSnapshot } from '../page-snapshot';
import { PageAnalysis } from './types';

export * from './types';

export const ANALYZE_SYSTEM_PROMPT = `你是网页题目抽取助手。输入是一个网页的精简 HTML（已去掉脚本、样式与不可见元素；部分可交互元素带有 data-gt="数字" 属性，是稳定的 DOM 定位编号，用于回填答案）。

任务：
1. 判断该页面是否为答题页面：考试、测验、练习、作业、题库浏览等展示题干并带有选项或作答区域的页面。
2. 若是，抽取页面中当前展示的全部题目；页面只展示一道题就只输出一道，不要臆造未展示的题目。

输出严格为一个 JSON 对象，结构如下：
{
  "isQuizPage": boolean,
  "reason": "一句话说明判断依据",
  "title": "试卷或测验名称，没有则为 null",
  "questions": [
    {
      "index": 题号数字，见下方规则；确实无法确定为 null,
      "type": "single" | "multiple" | "judge" | "fill" | "short" | "unknown",
      "stem": "题干原文（完整的问句或描述）",
      "options": [{ "label": "A", "text": "选项原文", "ref": "点击可选中该选项的元素的 data-gt 属性值，没有对应元素或不确定为 null" }],
      "score": 分值数字，没有为 null,
      "answer": "页面已展示的答案，没有为 null",
      "extra": { 页面展示的、与这道题相关的其他所有信息 },
      "ref": "fill/short 题型对应输入框元素的 data-gt 属性值；其他题型或不确定为 null"
    }
  ],
  "navigation": {
    "next": "下一题/下一页按钮（如“下一题”“下一页”“Next”）的 data-gt，没有或不确定为 null",
    "prev": "上一题/上一页按钮（如“上一题”“上一页”“Prev”）的 data-gt，没有或不确定为 null",
    "jumps": [{ "index": "答题卡/题号导航中该项对应的题号数字", "ref": "点击可跳转到该题号的元素的 data-gt 属性值" }]
  }
}

规则：
- 所有文字保留原文，不翻译、不改写、不补充；去掉多余空白。
- index 是该题在整份试卷中的题号（整数），按以下优先级确定：题干前的序号（"1."、"第 3 题"、"3、"、"Q3" 等）> 页面进度提示（"3/50"、"第 3 题 / 共 50 题"）> 答题卡/题号导航中当前高亮/选中项的题号；页面同时展示多道题且均无序号时按出现顺序从 1 编号；只有一道题且以上都找不到才填 null。不要把选项标号或分值当成题号。
- extra 的字段由你根据页面内容决定，有多少放多少、没有就不放：页面展示了什么就必须出现在输出里，宁可多放不可遗漏。常见例子：题干之上的短标题（"title"）、知识点（"topic"）、难度（"difficulty"）、解析（"explanation"）、提示（"hint"）、标签（"tags"）、题干中的图片地址（"images"）、材料/阅读原文（"material"）、子题编号等。键用简短小写英文，值为原文字符串、数字、布尔或字符串数组。
- 不要把 extra 里的内容合并进 stem，也不要因为已放进 extra 就删减 stem。
- 选项 label 使用页面上的标号（A/B/C/1/2/3…）；页面没有标号时按顺序生成 A、B、C…。
- 判断题 type 为 "judge"，选项通常为对/错、正确/错误、是/否。
- ref 字段只能填 HTML 中真实出现的 data-gt 属性值（字符串形式的数字），不确定或页面上没有就填 null，绝不臆造；options[].ref 填可点击选中该选项的元素（input/label/role=radio/role=checkbox/role=option 等）的 data-gt，Question.ref 只对 fill/short 题型填其输入框（input/textarea）的 data-gt。
- navigation.next/prev 填页面上「下一题/上一题」或「Next/Prev」「下一页/上一页」等导航按钮元素的 data-gt，没有对应按钮或不确定填 null；navigation.jumps 列出答题卡/题号导航中每个可点击题号对应元素的 index 与 data-gt，题号或元素不确定的不列入该数组。
- 答题卡、题号导航、进度条、按钮等不是题目，但其中的下一题/上一题按钮与题号跳转元素需按上面的规则填入 navigation。
- 不是答题页面时 questions 为空数组。
- 只输出 JSON，不要输出任何解释、Markdown 代码块或其他文字。`;

/** 去掉模型可能包裹的 Markdown 代码块，再取首尾花括号之间的内容。 */
export function extractJsonObject(text: string): string {
  const unfenced = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new AiError('模型输出中没有 JSON 对象');
  }
  return unfenced.slice(start, end + 1);
}

export function parsePageAnalysis(text: string): PageAnalysis {
  let raw: unknown;
  try {
    raw = JSON.parse(extractJsonObject(text));
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError('模型输出不是合法 JSON');
  }
  const parsed = PageAnalysis.safeParse(raw);
  if (!parsed.success) {
    throw new AiError(`模型输出结构不符：${parsed.error.issues[0]?.message ?? '未知'}`);
  }
  return parsed.data;
}

export function buildAnalyzeUserMessage(snapshot: PageSnapshot): string {
  const note = snapshot.truncated ? '\n（HTML 过长已截断，只分析已给出的部分）' : '';
  return `URL: ${snapshot.url}\n标题: ${snapshot.title}${note}\n\nHTML:\n${snapshot.html}`;
}

/** 判断是否答题页面并抽取题目；一次模型调用完成。 */
export async function analyzePage(
  config: AiConfig,
  snapshot: PageSnapshot,
  signal?: AbortSignal,
): Promise<PageAnalysis> {
  const result = await complete(
    config,
    {
      system: ANALYZE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildAnalyzeUserMessage(snapshot) }],
      temperature: 0,
      json: true,
    },
    signal,
  );
  return parsePageAnalysis(result.text);
}
