package ai

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"google.golang.org/protobuf/types/known/structpb"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
)

// SystemPrompt is the page-analysis instruction (moved verbatim from the
// plugin's former utils/agent/index.ts ANALYZE_SYSTEM_PROMPT).
const SystemPrompt = `你是网页题目抽取助手。输入是一个网页的精简 HTML（已去掉脚本、样式与不可见元素；部分可交互元素带有 data-gt="数字" 属性，是稳定的 DOM 定位编号，用于回填答案）。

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
- navigation.next/prev 填页面上「下一题/上一题」或「Next/Prev」「下一页/上一页」等导航按钮元素的 data-gt，没有对应按钮或不确定填 null；navigation.jumps 必须完整列出答题卡/题号导航中全部可点击题号对应元素的 index 与 data-gt（即使有上百个也逐个列出，不要省略、不要只列部分、不要用省略号），题号或元素不确定的不列入该数组；页面没有答题卡/题号导航时 jumps 为空数组。
- 答题卡、题号导航、进度条、按钮等不是题目，但其中的下一题/上一题按钮与题号跳转元素需按上面的规则填入 navigation。
- 不是答题页面时 questions 为空数组。
- 只输出 JSON，不要输出任何解释、Markdown 代码块或其他文字。`

// UserMessage builds the user turn from the plugin's page snapshot.
func UserMessage(url, title, html string, truncated bool) string {
	note := ""
	if truncated {
		note = "\n（HTML 过长已截断，只分析已给出的部分）"
	}

	return fmt.Sprintf("URL: %s\n标题: %s%s\n\nHTML:\n%s", url, title, note, html)
}

// ErrBadOutput marks model output that cannot be turned into a PageAnalysis.
var ErrBadOutput = errors.New("bad model output")

// thinkBlock matches inline chain-of-thought some backends (vLLM without a
// reasoning parser, Kimi) leave in content; its braces would derail the
// first-'{' / last-'}' scan below.
var thinkBlock = regexp.MustCompile(`(?s)<think>.*?</think>`)

// ExtractJSONObject strips inline <think> blocks and an optional Markdown
// fence, then returns the text between the first '{' and the last '}'.
func ExtractJSONObject(text string) (string, error) {
	s := strings.TrimSpace(thinkBlock.ReplaceAllString(text, ""))
	if strings.HasPrefix(s, "```") {
		s = strings.TrimPrefix(s, "```")
		if lower := strings.ToLower(s); strings.HasPrefix(lower, "json") {
			s = s[len("json"):]
		}
	}
	s = strings.TrimSuffix(strings.TrimSpace(s), "```")
	start := strings.IndexByte(s, '{')
	end := strings.LastIndexByte(s, '}')
	if start == -1 || end == -1 || end < start {
		return "", fmt.Errorf("%w: 模型输出中没有 JSON 对象", ErrBadOutput)
	}

	return s[start : end+1], nil
}

// questionTypes are the accepted QuestionInput.type values; anything else
// degrades to "unknown".
var questionTypes = map[string]bool{
	"single": true, "multiple": true, "judge": true, "fill": true, "short": true, "unknown": true,
}

type rawOption struct {
	Label *string `json:"label"`
	Text  *string `json:"text"`
	Ref   *string `json:"ref"`
}

type rawJump struct {
	Index *float64 `json:"index"`
	Ref   *string  `json:"ref"`
}

type rawNavigation struct {
	Next  *string   `json:"next"`
	Prev  *string   `json:"prev"`
	Jumps []rawJump `json:"jumps"`
}

type rawQuestion struct {
	Index   *float64                   `json:"index"`
	Type    *string                    `json:"type"`
	Stem    *string                    `json:"stem"`
	Options []rawOption                `json:"options"`
	Score   *float64                   `json:"score"`
	Answer  *string                    `json:"answer"`
	Extra   map[string]json.RawMessage `json:"extra"`
	Ref     *string                    `json:"ref"`
}

type rawAnalysis struct {
	IsQuizPage *bool          `json:"isQuizPage"`
	Reason     *string        `json:"reason"`
	Title      *string        `json:"title"`
	Questions  []rawQuestion  `json:"questions"`
	Navigation *rawNavigation `json:"navigation"`
}

// ParseAnalysis turns raw model text into a PageAnalysis with the same lenient
// normalisation the plugin's zod schema used to apply (see utils/analysis.ts).
func ParseAnalysis(text string) (*zerxv1.PageAnalysis, error) {
	obj, err := ExtractJSONObject(text)
	if err != nil {
		return nil, err
	}
	var raw rawAnalysis
	if err := json.Unmarshal([]byte(obj), &raw); err != nil {
		return nil, fmt.Errorf("%w: 模型输出不是合法 JSON", ErrBadOutput)
	}
	if raw.IsQuizPage == nil {
		return nil, fmt.Errorf("%w: 缺少 isQuizPage", ErrBadOutput)
	}
	out := &zerxv1.PageAnalysis{
		IsQuizPage: *raw.IsQuizPage,
		Reason:     deref(raw.Reason),
		Title:      raw.Title,
		Questions:  make([]*zerxv1.QuestionInput, 0, len(raw.Questions)),
		Navigation: &zerxv1.PageNavigation{Jumps: []*zerxv1.NavigationJump{}},
	}
	for i, q := range raw.Questions {
		if q.Stem == nil || *q.Stem == "" {
			return nil, fmt.Errorf("%w: 第 %d 题缺少 stem", ErrBadOutput, i+1)
		}
		typ := deref(q.Type)
		if !questionTypes[typ] {
			typ = "unknown"
		}
		index := int32(i + 1)
		if q.Index != nil {
			index = int32(*q.Index)
		}
		extra, err := toExtra(q.Extra)
		if err != nil {
			return nil, fmt.Errorf("%w: 第 %d 题 extra: %s", ErrBadOutput, i+1, err.Error())
		}
		options := make([]*zerxv1.QuestionOption, 0, len(q.Options))
		for _, o := range q.Options {
			options = append(options, &zerxv1.QuestionOption{Label: deref(o.Label), Text: deref(o.Text), Ref: o.Ref})
		}
		out.Questions = append(out.Questions, &zerxv1.QuestionInput{
			Index:   &index,
			Type:    typ,
			Stem:    *q.Stem,
			Options: options,
			Score:   q.Score,
			Answer:  q.Answer,
			Extra:   extra,
			Ref:     q.Ref,
		})
	}
	if raw.Navigation != nil {
		out.Navigation.Next = raw.Navigation.Next
		out.Navigation.Prev = raw.Navigation.Prev
		for _, j := range raw.Navigation.Jumps {
			if j.Index == nil || j.Ref == nil || *j.Ref == "" {
				continue
			}
			out.Navigation.Jumps = append(out.Navigation.Jumps, &zerxv1.NavigationJump{Index: int32(*j.Index), Ref: *j.Ref})
		}
	}

	return out, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}

	return *s
}

// toExtra validates extra values (string | number | bool | null | string[])
// and converts them to a Struct.
func toExtra(raw map[string]json.RawMessage) (*structpb.Struct, error) {
	fields := make(map[string]any, len(raw))
	for k, v := range raw {
		var val any
		if err := json.Unmarshal(v, &val); err != nil {
			return nil, err
		}
		switch x := val.(type) {
		case nil, string, float64, bool:
			fields[k] = x
		case []any:
			for _, item := range x {
				if _, ok := item.(string); !ok {
					return nil, fmt.Errorf("键 %q 的数组元素不是字符串", k)
				}
			}
			fields[k] = x
		default:
			return nil, fmt.Errorf("键 %q 的值类型不支持", k)
		}
	}

	return structpb.NewStruct(fields)
}
