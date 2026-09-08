import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { QuestionSchema, type Question } from "@/gen/zerx/v1/exam_pb";
import { formatQuestionExtra, formatQuestionText, getQuestionImages } from "@/lib/question-text";

function makeQuestion(overrides: Partial<Question>): Question {
  return create(QuestionSchema, {
    id: 1n,
    examRoomId: 1n,
    reportId: 1n,
    index: 1,
    type: "single",
    stem: "stem",
    options: [],
    examRoomName: "room",
    pageUrl: "https://example.com/quiz",
    pageTitle: "Quiz",
    createdAt: "2026-01-01T00:00:00Z",
    remoteNote: "",
    remoteAnsweredAt: "",
    ...overrides,
  });
}

describe("formatQuestionText", () => {
  it("renders a single-choice question with its options", () => {
    const q = makeQuestion({
      index: 3,
      type: "single",
      score: 5,
      stem: "What is 1 + 1?",
      options: [
        { $typeName: "zerx.v1.QuestionOption", label: "A", text: "1" },
        { $typeName: "zerx.v1.QuestionOption", label: "B", text: "2" },
      ],
    });

    const text = formatQuestionText(q);

    expect(text).toContain("3");
    expect(text).toContain("Single choice");
    expect(text).toContain("5");
    expect(text).toContain("What is 1 + 1?");
    expect(text).toContain("A. 1");
    expect(text).toContain("B. 2");
    expect(text).not.toContain("____");
  });

  it("renders a fill-in-the-blank question with an answer-area placeholder when there are no options", () => {
    const q = makeQuestion({
      type: "fill",
      stem: "The capital of France is ____.",
      options: [],
    });

    const text = formatQuestionText(q);

    expect(text).toContain("The capital of France is ____.");
    expect(text).toContain("Answer area: ____");
    expect(text).not.toMatch(/^A\. /m);
  });

  it("joins array-valued extra fields with the list separator", () => {
    const q = makeQuestion({
      extra: { difficulty: "easy", tags: ["algebra", "arithmetic"] },
    });

    const extra = formatQuestionExtra(q);

    expect(extra).toContain("difficulty: easy");
    expect(extra).toContain("tags: algebra, arithmetic");
  });

  it("includes extra.images in the copy-all text and exposes them via getQuestionImages", () => {
    const images = ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"];
    const q = makeQuestion({ extra: { images } });

    const text = formatQuestionText(q);

    expect(text).toContain(`images: ${images.join(", ")}`);
    expect(getQuestionImages(q)).toEqual(images);
  });

  it("returns an empty array when extra.images is absent or not an array of strings", () => {
    expect(getQuestionImages(makeQuestion({}))).toEqual([]);
    expect(getQuestionImages(makeQuestion({ extra: { images: "not-an-array" } }))).toEqual([]);
  });

  it("appends the page-displayed answer when present", () => {
    const q = makeQuestion({ answer: "B" });

    expect(formatQuestionText(q)).toContain("Answer: B");
  });
});
