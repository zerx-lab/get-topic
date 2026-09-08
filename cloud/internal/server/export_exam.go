package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	// excelize decodes pictures to size them (AutoFit); the decoders are only
	// available once registered via these blank imports.
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"

	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// errExamRoomNotFound is returned by writeExamRoomWorkbook for an unknown,
// soft-deleted or foreign (non-admin caller, other owner) room so the HTTP
// layer can answer 404 instead of 500.
var errExamRoomNotFound = errors.New("exam room not found")

// Sheet names of the exam room workbook. The questions sheet comes first so it
// is what opens by default; each question row links to its page row (and the
// embedded screenshot) on the pages sheet.
const (
	examSheetQuestions = "题目"
	examSheetPages     = "页面"
	examSheetRoom      = "考场"
)

// examScreenshotColumn is the pages-sheet column that holds the embedded
// screenshot; question rows hyperlink into it.
const examScreenshotColumn = 12 // L

// Screenshot cell geometry: Excel caps row height at 409pt. 320pt ≈ 427px tall
// leaves a 16:10 capture ~683px wide, which a 100-character column (~705px)
// holds without clipping; AutoFit scales the picture into the cell keeping
// aspect ratio.
const (
	examScreenshotRowHeight = 320.0
	examScreenshotColWidth  = 100.0
)

var examQuestionTypeLabels = map[string]string{
	"single":   "单选题",
	"multiple": "多选题",
	"judge":    "判断题",
	"fill":     "填空题",
	"short":    "简答题",
	"unknown":  "未知",
}

// writeExamRoomWorkbook fills f with three sheets for roomID: every question
// (with its page context and a link to the screenshot), every submitted page
// (with the screenshot embedded), and the room's own metadata. The workbook is
// self-contained: screenshots are read from storage and embedded rather than
// linked by signed URL, so the file stays valid after URLs expire. A missing
// blob is reported in its cell instead of failing the export.
func writeExamRoomWorkbook(ctx context.Context, db *gorm.DB, store storage.Storage, f *excelize.File, roomID uint64, claims *auth.Claims) error {
	room, err := gorm.G[model.ExamRoom](db).Where("id = ?", roomID).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errExamRoomNotFound
		}
		return err
	}
	if !isAdmin(claims) && room.OwnerID != claims.UserID {
		return errExamRoomNotFound
	}
	reports, err := gorm.G[model.Report](db).Where("exam_room_id = ?", roomID).Order("id ASC").Find(ctx)
	if err != nil {
		return err
	}
	questions, err := gorm.G[model.Question](db).Where("exam_room_id = ?", roomID).Order("report_id ASC, id ASC").Find(ctx)
	if err != nil {
		return err
	}
	files, err := loadReportScreenshotFiles(ctx, db, reports)
	if err != nil {
		return err
	}

	// Pages sheet row index per report, so question rows can link to it.
	pageRow := make(map[uint64]int, len(reports))
	questionCount := make(map[uint64]int64, len(reports))
	for i := range questions {
		questionCount[questions[i].ReportID]++
	}
	reportByID := make(map[uint64]model.Report, len(reports))
	for i := range reports {
		reportByID[reports[i].ID] = reports[i]
		pageRow[reports[i].ID] = i + 2
	}

	if err := f.SetSheetName("Sheet1", examSheetQuestions); err != nil {
		return err
	}
	if _, err := f.NewSheet(examSheetPages); err != nil {
		return err
	}
	if _, err := f.NewSheet(examSheetRoom); err != nil {
		return err
	}

	if err := writeExamQuestionsSheet(f, questions, reportByID, pageRow); err != nil {
		return err
	}
	if err := writeExamPagesSheet(ctx, store, f, reports, files, questionCount); err != nil {
		return err
	}
	writeExamRoomSheet(f, room, len(reports), len(questions))
	return nil
}

// loadReportScreenshotFiles batches the File rows referenced by reports'
// ScreenshotFileID, keyed by file id.
func loadReportScreenshotFiles(ctx context.Context, db *gorm.DB, reports []model.Report) (map[uint64]model.File, error) {
	ids := make([]uint64, 0, len(reports))
	for i := range reports {
		if reports[i].ScreenshotFileID != nil {
			ids = append(ids, *reports[i].ScreenshotFileID)
		}
	}
	out := make(map[uint64]model.File, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := gorm.G[model.File](db).Where("id IN ?", ids).Find(ctx)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		out[rows[i].ID] = rows[i]
	}
	return out, nil
}

func writeExamQuestionsSheet(f *excelize.File, questions []model.Question, reports map[uint64]model.Report, pageRow map[uint64]int) error {
	const sheet = examSheetQuestions
	setRow(f, sheet, 1,
		"题目ID", "页面ID", "题号", "题型", "题干", "选项", "分值", "答案",
		"用户作答", "远程答案", "远程备注", "远程作答时间", "附加信息",
		"页面标题", "页面URL", "截图", "创建时间")

	linkStyle, err := f.NewStyle(&excelize.Style{Font: &excelize.Font{Color: "1265BE", Underline: "single"}})
	if err != nil {
		return err
	}
	const screenshotCol = 16 // P

	for i := range questions {
		q := questions[i]
		rep := reports[q.ReportID]
		row := i + 2

		var remoteAnsweredAt string
		if q.RemoteAnsweredAt != nil {
			remoteAnsweredAt = q.RemoteAnsweredAt.Format(time.RFC3339)
		}
		extra := q.Extra
		if extra == "{}" {
			extra = ""
		}

		setRow(f, sheet, row,
			q.ID, q.ReportID, optionalInt32(q.Index), examQuestionTypeLabel(q.Type), q.Stem,
			formatQuestionOptions(q.Options), optionalFloat(q.Score), optionalString(q.Answer),
			optionalString(q.UserAnswer), optionalString(q.RemoteAnswer), q.RemoteNote, remoteAnsweredAt, extra,
			rep.Title, rep.URL, "", q.CreatedAt.Format(time.RFC3339))

		cell, _ := excelize.CoordinatesToCellName(screenshotCol, row)
		target, hasPage := pageRow[q.ReportID]
		if !hasPage || rep.ScreenshotFileID == nil {
			_ = f.SetCellValue(sheet, cell, "无截图")
			continue
		}
		targetCell, _ := excelize.CoordinatesToCellName(examScreenshotColumn, target)
		display := "查看截图"
		_ = f.SetCellValue(sheet, cell, display)
		if err := f.SetCellHyperLink(sheet, cell, fmt.Sprintf("'%s'!%s", examSheetPages, targetCell), "Location", excelize.HyperlinkOpts{Display: &display}); err != nil {
			return err
		}
		_ = f.SetCellStyle(sheet, cell, cell, linkStyle)
	}
	return nil
}

func writeExamPagesSheet(ctx context.Context, store storage.Storage, f *excelize.File, reports []model.Report, files map[uint64]model.File, questionCount map[uint64]int64) error {
	const sheet = examSheetPages
	setRow(f, sheet, 1,
		"页面ID", "页面标题", "页面URL", "是否答题页", "判定理由", "分析标题", "题目数",
		"截图宽", "截图高", "截图时间", "提交时间", "截图")

	colName, _ := excelize.ColumnNumberToName(examScreenshotColumn)
	if err := f.SetColWidth(sheet, colName, colName, examScreenshotColWidth); err != nil {
		return err
	}

	for i := range reports {
		r := reports[i]
		row := i + 2
		setRow(f, sheet, row,
			r.ID, r.Title, r.URL, r.IsQuizPage, r.Reason, optionalString(r.AnalysisTitle), questionCount[r.ID],
			r.ScreenshotWidth, r.ScreenshotHeight, r.ScreenshotCapturedAt, r.CreatedAt.Format(time.RFC3339), "")

		cell, _ := excelize.CoordinatesToCellName(examScreenshotColumn, row)
		if r.ScreenshotFileID == nil {
			_ = f.SetCellValue(sheet, cell, "无截图")
			continue
		}
		file, ok := files[*r.ScreenshotFileID]
		if !ok {
			_ = f.SetCellValue(sheet, cell, "截图记录缺失")
			continue
		}
		data, err := readBlob(ctx, store, file.Key)
		if err != nil {
			_ = f.SetCellValue(sheet, cell, "截图文件缺失: "+file.Key)
			continue
		}
		if err := f.SetRowHeight(sheet, row, examScreenshotRowHeight); err != nil {
			return err
		}
		if err := f.AddPictureFromBytes(sheet, cell, &excelize.Picture{
			Extension: pictureExtension(file.ContentType),
			File:      data,
			Format: &excelize.GraphicOptions{
				AltText:         fmt.Sprintf("页面 %d 截图", r.ID),
				AutoFit:         true,
				LockAspectRatio: true,
				Positioning:     "oneCell",
			},
		}); err != nil {
			return err
		}
	}
	return nil
}

func writeExamRoomSheet(f *excelize.File, room model.ExamRoom, pages, questions int) {
	const sheet = examSheetRoom
	status := "启用"
	if !room.Status {
		status = "禁用"
	}
	rows := [][2]any{
		{"ID", room.ID},
		{"名称", room.Name},
		{"归属用户", room.OwnerID},
		{"描述", room.Description},
		{"状态", status},
		{"页面数", pages},
		{"题目数", questions},
		{"创建时间", room.CreatedAt.Format(time.RFC3339)},
		{"导出时间", time.Now().Format(time.RFC3339)},
	}
	for i := range rows {
		setRow(f, sheet, i+1, rows[i][0], rows[i][1])
	}
}

// readBlob reads a whole stored object into memory (screenshots are single
// viewport JPEGs, bounded by the plugin's capture size).
func readBlob(ctx context.Context, store storage.Storage, key string) ([]byte, error) {
	rc, _, err := store.Open(ctx, key)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	return io.ReadAll(rc)
}

func pictureExtension(contentType string) string {
	switch contentType {
	case "image/png":
		return ".png"
	case "image/gif":
		return ".gif"
	default:
		return ".jpg"
	}
}

func examQuestionTypeLabel(t string) string {
	if label, ok := examQuestionTypeLabels[t]; ok {
		return label
	}
	return t
}

// formatQuestionOptions renders the stored [{label,text}] JSON as one
// "A. text" entry per line; malformed JSON falls back to the raw string.
func formatQuestionOptions(raw string) string {
	if raw == "" {
		return ""
	}
	var rows []struct {
		Label string `json:"label"`
		Text  string `json:"text"`
	}
	if err := json.Unmarshal([]byte(raw), &rows); err != nil {
		return raw
	}
	lines := make([]string, 0, len(rows))
	for _, row := range rows {
		if row.Label == "" {
			lines = append(lines, row.Text)
			continue
		}
		lines = append(lines, row.Label+". "+row.Text)
	}
	return strings.Join(lines, "\n")
}

// optional* unwrap nullable columns for setRow: nil becomes an empty cell
// rather than the literal "<nil>".
func optionalString(v *string) any {
	if v == nil {
		return ""
	}
	return *v
}

func optionalInt32(v *int32) any {
	if v == nil {
		return ""
	}
	return *v
}

func optionalFloat(v *float64) any {
	if v == nil {
		return ""
	}
	return *v
}
