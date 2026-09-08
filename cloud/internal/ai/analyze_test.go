package ai

import (
	"errors"
	"testing"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
)

func mustParse(t *testing.T, text string) *zerxv1.PageAnalysis {
	t.Helper()
	a, err := ParseAnalysis(text)
	if err != nil {
		t.Fatalf("ParseAnalysis: %v", err)
	}

	return a
}

func TestParseAnalysisFencedJSONFillsDefaults(t *testing.T) {
	a := mustParse(t, "```json\n{\"isQuizPage\": true, \"questions\": [{\"stem\": \"1+1=?\", \"type\": \"single\", \"options\": [{\"label\":\"A\",\"text\":\"2\"}], \"extra\": {\"title\": \"算术\", \"tags\": [\"加法\"], \"difficulty\": 1}}]}\n```")
	if !a.IsQuizPage || a.Title != nil || a.Reason != "" {
		t.Fatalf("header: quiz=%v title=%v reason=%q", a.IsQuizPage, a.Title, a.Reason)
	}
	if len(a.Questions) != 1 {
		t.Fatalf("questions: %d", len(a.Questions))
	}
	q := a.Questions[0]
	if q.GetIndex() != 1 || q.Type != "single" || q.Stem != "1+1=?" || q.Score != nil || q.Answer != nil || q.Ref != nil {
		t.Fatalf("question: %+v", q)
	}
	if len(q.Options) != 1 || q.Options[0].Label != "A" || q.Options[0].Text != "2" || q.Options[0].Ref != nil {
		t.Fatalf("options: %+v", q.Options)
	}
	extra := q.Extra.AsMap()
	if extra["title"] != "算术" || extra["difficulty"] != float64(1) {
		t.Fatalf("extra: %v", extra)
	}
	if tags, ok := extra["tags"].([]any); !ok || len(tags) != 1 || tags[0] != "加法" {
		t.Fatalf("tags: %v", extra["tags"])
	}
}

func TestParseAnalysisDefaultsExtraToEmpty(t *testing.T) {
	a := mustParse(t, `{"isQuizPage": true, "questions": [{"stem": "x"}]}`)
	if a.Questions[0].Extra == nil || len(a.Questions[0].Extra.Fields) != 0 {
		t.Fatalf("extra: %v", a.Questions[0].Extra)
	}
}

func TestParseAnalysisBackfillsIndexByPageOrder(t *testing.T) {
	a := mustParse(t, `{"isQuizPage": true, "questions": [{"stem": "a"}, {"stem": "b", "index": 7}, {"stem": "c", "index": null}]}`)
	got := []int32{a.Questions[0].GetIndex(), a.Questions[1].GetIndex(), a.Questions[2].GetIndex()}
	if got[0] != 1 || got[1] != 7 || got[2] != 3 {
		t.Fatalf("indexes: %v", got)
	}
}

func TestParseAnalysisToleratesProseAndUnknownType(t *testing.T) {
	a := mustParse(t, `结果如下：{"isQuizPage": false, "reason": "商品页", "questions": [{"stem":"x","type":"essay"}]} 完毕`)
	if a.IsQuizPage || a.Reason != "商品页" || a.Questions[0].Type != "unknown" {
		t.Fatalf("got quiz=%v reason=%q type=%q", a.IsQuizPage, a.Reason, a.Questions[0].Type)
	}
}

func TestParseAnalysisRejectsBadOutput(t *testing.T) {
	for _, text := range []string{
		"抱歉，无法分析",
		`{"questions": []}`,
		`{"isQuizPage": true, "questions": [{"stem": ""}]}`,
		`{"isQuizPage": true, "questions": [{"stem": "x", "extra": {"k": {"nested": 1}}}]}`,
		`{"isQuizPage": true, "questions": [}`,
	} {
		if _, err := ParseAnalysis(text); !errors.Is(err, ErrBadOutput) {
			t.Fatalf("%q: want ErrBadOutput, got %v", text, err)
		}
	}
}

func TestExtractJSONObjectOutermostBraces(t *testing.T) {
	got, err := ExtractJSONObject(`a {"x": {"y": 1}} b`)
	if err != nil || got != `{"x": {"y": 1}}` {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestParseAnalysisNavigationDefaults(t *testing.T) {
	a := mustParse(t, `{"isQuizPage": true, "questions": [{"stem": "x"}]}`)
	if a.Navigation == nil || a.Navigation.Next != nil || a.Navigation.Prev != nil || len(a.Navigation.Jumps) != 0 {
		t.Fatalf("navigation: %+v", a.Navigation)
	}
}

func TestParseAnalysisNavigationRefs(t *testing.T) {
	a := mustParse(t, `{"isQuizPage": true, "questions": [{"stem": "x"}], "navigation": {"next": "12", "prev": null, "jumps": [{"index": 2, "ref": "20"}, {"index": null, "ref": "9"}, {"index": 3, "ref": null}]}}`)
	n := a.Navigation
	if n.GetNext() != "12" || n.Prev != nil || len(n.Jumps) != 1 || n.Jumps[0].Index != 2 || n.Jumps[0].Ref != "20" {
		t.Fatalf("navigation: %+v", n)
	}
}
