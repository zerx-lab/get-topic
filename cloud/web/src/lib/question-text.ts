import type { JsonValue } from "@bufbuild/protobuf";

import type { Question } from "@/gen/zerx/v1/exam_pb";
import type { TranslateFn } from "@/lib/i18n";
import { en } from "@/lib/i18n/locales/en";

// resolvePath walks a dotted key ("questions.type.single") through a plain
// object, mirroring the private `resolve` helper in lib/i18n/index.tsx.
function resolvePath(dict: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object" && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, dict);
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in params ? String(params[key]) : match));
}

// defaultTranslate falls back to the English dictionary when a caller has no
// `t` handy (unit tests, or formatting done outside the I18nProvider tree),
// so this module never hardcodes its own literal strings.
const defaultTranslate: TranslateFn = (key, params) => {
  const value = resolvePath(en, key);
  return typeof value === "string" ? interpolate(value, params) : key;
};

// formatExtraValue renders one google.protobuf.Struct value as plain text;
// arrays join with the locale's list separator, nested objects recurse as
// "key: value" pairs joined the same way.
function formatExtraValue(value: JsonValue, listSeparator: string): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map((item) => formatExtraValue(item, listSeparator)).join(listSeparator);
  }
  if (typeof value === "object") {
    return Object.entries(value)
      .map(([key, v]) => `${key}: ${formatExtraValue(v, listSeparator)}`)
      .join(listSeparator);
  }
  return String(value);
}

// formatQuestionHeader renders the "index / type / score" summary line.
export function formatQuestionHeader(q: Question, t: TranslateFn = defaultTranslate): string {
  return [
    `${t("questions.index")} ${q.index ?? "—"}`,
    t(`questions.type.${q.type}`),
    `${t("questions.score")} ${q.score ?? "—"}`,
  ].join(" · ");
}

// formatQuestionOptions renders one "A. text" line per option for choice
// questions, or a fill-in placeholder when the question has no options
// (fill-in-the-blank / short answer).
export function formatQuestionOptions(q: Question, t: TranslateFn = defaultTranslate): string {
  if (q.options.length > 0) {
    return q.options.map((opt) => `${opt.label}. ${opt.text}`).join("\n");
  }
  return t("live.copy.answerArea");
}

// formatQuestionExtra renders every key of `extra` as "key: value", prefixed
// with a section header; returns "" when there is no extra info to show.
export function formatQuestionExtra(q: Question, t: TranslateFn = defaultTranslate): string {
  const entries = Object.entries(q.extra ?? {});
  if (entries.length === 0) return "";
  const listSeparator = t("live.copy.listSeparator");
  const lines = entries.map(([key, value]) => `${key}: ${formatExtraValue(value as JsonValue, listSeparator)}`);
  return [t("questions.extraSection"), ...lines].join("\n");
}

// formatQuestionText assembles the full copy-all text for one question: the
// header line, the stem, the options (or answer-area placeholder), any extra
// info, and the page-displayed answer when present.
export function formatQuestionText(q: Question, t: TranslateFn = defaultTranslate): string {
  const sections: string[] = [formatQuestionHeader(q, t), q.stem.trim()];

  const optionsBody = formatQuestionOptions(q, t);
  sections.push(q.options.length > 0 ? [t("questions.optionsLabel"), optionsBody].join("\n") : optionsBody);

  const extraBody = formatQuestionExtra(q, t);
  if (extraBody) sections.push(extraBody);

  if (q.answer) {
    sections.push(`${t("questions.answer")}: ${q.answer}`);
  }

  return sections.filter(Boolean).join("\n\n");
}

// formatQuestionFull is formatQuestionText plus the live-answering state:
// what the plugin last observed the user selecting on the page and what the
// operator sent remotely (with its note). Used by the live "copy everything"
// action so nothing the cloud knows about the question is left out.
export function formatQuestionFull(q: Question, t: TranslateFn = defaultTranslate): string {
  const sections: string[] = [formatQuestionText(q, t)];
  sections.push(`${t("live.userAnswerLabel")}: ${q.userAnswer?.trim() || t("live.userAnswerEmpty")}`);
  const remote = q.remoteAnswer?.trim();
  sections.push(`${t("live.remoteAnswerLabel")}: ${remote || t("live.remoteAnswerNone")}`);
  if (q.remoteNote.trim()) sections.push(`${t("live.remoteNoteSent")}: ${q.remoteNote.trim()}`);
  return sections.join("\n");
}

export interface PageContext {
  title: string;
  url?: string;
  capturedAt?: string;
}

// formatQuestionsPage joins every question on a page into one copy-paste
// block, prefixed with the page/exam title and, when known, the source URL
// and capture time; each question carries its live-answering state.
export function formatQuestionsPage(
  questions: Question[],
  page: PageContext,
  t: TranslateFn = defaultTranslate,
): string {
  const header = [
    page.title.trim(),
    page.url ? `${t("questions.pageUrl")}: ${page.url}` : "",
    page.capturedAt ? `${t("questions.capturedAt")}: ${page.capturedAt}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const body = questions.map((q) => formatQuestionFull(q, t)).join("\n\n");
  return [header, body].filter(Boolean).join("\n\n");
}

// getQuestionImages extracts the `extra.images` string array (if present) so
// the UI can offer a "copy image" action per URL.
export function getQuestionImages(q: Question): string[] {
  const raw = q.extra?.images;
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && v.length > 0);
}
