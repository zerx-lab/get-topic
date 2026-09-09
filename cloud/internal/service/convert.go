// Package service implements the connectRPC handlers, translating between proto
// messages and the data layer. Authorization is enforced by the Casbin
// interceptor (admin bypasses); handlers carry no role checks.
package service

import (
	"encoding/json"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
)

// toProtoUser maps a data-layer user to its public proto representation
// (password hash intentionally omitted).
func toProtoUser(u model.User, roles []string, totpEnabled bool, m *media.Media) *zerxv1.User {
	return &zerxv1.User{
		Id:           u.ID,
		Email:        u.Email,
		Name:         u.Name,
		Roles:        roles,
		CreatedAt:    u.CreatedAt.Format(time.RFC3339),
		Nickname:     u.Nickname,
		Avatar:       m.ResolveAvatar(u.Avatar),
		Phone:        u.Phone,
		Status:       u.Status,
		TotpEnabled:  totpEnabled,
		BalanceCents: u.BalanceCents,
	}
}

// toProtoSession maps a session row to its proto representation.
func toProtoSession(s model.UserSession) *zerxv1.Session {
	return &zerxv1.Session{
		Id:         s.ID,
		UserId:     s.UserID,
		Ip:         s.IP,
		UserAgent:  s.UserAgent,
		CreatedAt:  s.CreatedAt.Format(time.RFC3339),
		LastSeenAt: s.LastSeenAt.Format(time.RFC3339),
	}
}

// toProtoRole maps a role row to its proto representation.
func toProtoRole(r model.Role) *zerxv1.Role {
	return &zerxv1.Role{
		Id:          r.ID,
		Code:        r.Code,
		Name:        r.Name,
		Description: r.Description,
		Builtin:     r.Builtin,
		Sort:        int32(r.Sort),
		CreatedAt:   r.CreatedAt.Format(time.RFC3339),
	}
}

// toProtoMenuButton maps a button row to its proto representation.
func toProtoMenuButton(b model.MenuButton) *zerxv1.MenuButton {
	return &zerxv1.MenuButton{
		Id:     b.ID,
		MenuId: b.MenuID,
		Code:   b.Code,
		Name:   b.Name,
	}
}

// toProtoMenu maps a menu row to its proto representation with the given
// buttons (children are filled by buildMenuTree).
func toProtoMenu(m model.Menu, buttons []*zerxv1.MenuButton) *zerxv1.Menu {
	return &zerxv1.Menu{
		Id:        m.ID,
		ParentId:  m.ParentID,
		Path:      m.Path,
		Name:      m.Name,
		Component: m.Component,
		Title:     m.Title,
		Icon:      m.Icon,
		Sort:      int32(m.Sort),
		Hidden:    m.Hidden,
		Buttons:   buttons,
		CreatedAt: m.CreatedAt.Format(time.RFC3339),
	}
}

// buildMenuTree assembles a nested menu tree rooted at parentID from a flat,
// sorted slice of menus and their buttons.
func buildMenuTree(menus []model.Menu, buttons []model.MenuButton, parentID uint64) []*zerxv1.Menu {
	buttonsByMenu := make(map[uint64][]*zerxv1.MenuButton)
	for i := range buttons {
		buttonsByMenu[buttons[i].MenuID] = append(buttonsByMenu[buttons[i].MenuID], toProtoMenuButton(buttons[i]))
	}

	var build func(parent uint64) []*zerxv1.Menu
	build = func(parent uint64) []*zerxv1.Menu {
		var out []*zerxv1.Menu
		for i := range menus {
			if menus[i].ParentID != parent {
				continue
			}
			node := toProtoMenu(menus[i], buttonsByMenu[menus[i].ID])
			node.Children = build(menus[i].ID)
			out = append(out, node)
		}

		return out
	}

	return build(parentID)
}

// toProtoAPI maps an API catalog row to its proto representation.
func toProtoAPI(a model.API) *zerxv1.Api {
	return &zerxv1.Api{
		Id:          a.ID,
		Procedure:   a.Procedure,
		Service:     a.Service,
		Method:      a.Method,
		Description: a.Description,
		Group:       a.Group,
		CreatedAt:   a.CreatedAt.Format(time.RFC3339),
	}
}

// toProtoDict maps a dictionary row to its proto representation.
func toProtoDict(d model.Dictionary) *zerxv1.Dict {
	return &zerxv1.Dict{
		Id:          d.ID,
		Type:        d.Type,
		Name:        d.Name,
		Description: d.Description,
		Status:      d.Status,
		CreatedAt:   d.CreatedAt.Format(time.RFC3339),
	}
}

// toProtoDictItem maps a dictionary item row to its proto representation.
func toProtoDictItem(i model.DictionaryItem) *zerxv1.DictItem {
	return &zerxv1.DictItem{
		Id:     i.ID,
		DictId: i.DictID,
		Label:  i.Label,
		Value:  i.Value,
		Sort:   int32(i.Sort),
		Status: i.Status,
	}
}

// toProtoSysParam maps a system parameter row to its proto representation.
func toProtoSysParam(p model.SysParam) *zerxv1.SysParam {
	return &zerxv1.SysParam{
		Id:          p.ID,
		Key:         p.Key,
		Name:        p.Name,
		Value:       p.Value,
		Description: p.Description,
		CreatedAt:   p.CreatedAt.Format(time.RFC3339),
	}
}

// toProtoFile maps a file row to its proto representation.
func toProtoFile(f model.File, m *media.Media) *zerxv1.File {
	return &zerxv1.File{
		Id:          f.ID,
		Name:        f.Name,
		Key:         f.Key,
		Url:         m.ResolveFile(f.Key, f.Visibility),
		Size:        f.Size,
		ContentType: f.ContentType,
		UploadedBy:  f.UploadedBy,
		CreatedAt:   f.CreatedAt.Format(time.RFC3339),
		Visibility:  f.Visibility,
	}
}

// toProtoOperationLog maps an operation log row to its proto representation.
func toProtoOperationLog(o model.OperationLog) *zerxv1.OperationLog {
	return &zerxv1.OperationLog{
		Id:        o.ID,
		UserId:    o.UserID,
		UserEmail: o.UserEmail,
		Procedure: o.Procedure,
		Method:    o.Method,
		Ip:        o.IP,
		UserAgent: o.UserAgent,
		LatencyMs: o.LatencyMS,
		Status:    o.Status,
		Error:     o.Error,
		Stack:     o.Stack,
		CreatedAt: o.CreatedAt.Format(time.RFC3339),
		Detail:    o.Detail,
	}
}

// toProtoLoginLog maps a login log row to its proto representation.
func toProtoLoginLog(l model.LoginLog) *zerxv1.LoginLog {
	return &zerxv1.LoginLog{
		Id:        l.ID,
		UserId:    l.UserID,
		Email:     l.Email,
		Ip:        l.IP,
		UserAgent: l.UserAgent,
		Success:   l.Success,
		Error:     l.Error,
		CreatedAt: l.CreatedAt.Format(time.RFC3339),
	}
}

// normalizePage clamps page/pageSize to sane bounds and returns 1-based page
// plus the SQL offset.
func normalizePage(page, pageSize int32) (p, ps, offset int) {
	p = int(page)
	if p < 1 {
		p = 1
	}
	ps = int(pageSize)
	if ps < 1 || ps > maxPageSize {
		ps = defaultPageSize
	}

	return p, ps, (p - 1) * ps
}

// toProtoExamRoom maps an exam room row to its proto representation. count is
// the room's (non-deleted) question count, batched by the caller.
func toProtoExamRoom(r model.ExamRoom, count int64) *zerxv1.ExamRoom {
	out := &zerxv1.ExamRoom{
		Id:            r.ID,
		Name:          r.Name,
		Description:   r.Description,
		Status:        r.Status,
		QuestionCount: count,
		CreatedAt:     r.CreatedAt.Format(time.RFC3339),
		UpdatedAt:     r.UpdatedAt.Format(time.RFC3339),
		OwnerId:       r.OwnerID,
	}
	if r.DeletedAt.Valid {
		out.DeletedAt = r.DeletedAt.Time.Format(time.RFC3339)
	}
	return out
}

// optionalTime formats a nullable timestamp as RFC3339 ("" when nil).
func optionalTime(t *time.Time) string {
	if t == nil {
		return ""
	}

	return t.Format(time.RFC3339)
}

func toProtoTransaction(t model.BalanceTransaction) *zerxv1.BalanceTransaction {
	return &zerxv1.BalanceTransaction{
		Id:                t.ID,
		UserId:            t.UserID,
		AmountCents:       t.AmountCents,
		BalanceAfterCents: t.BalanceAfter,
		Kind:              t.Kind,
		RefId:             t.RefID,
		Note:              t.Note,
		OperatorId:        t.OperatorID,
		CreatedAt:         t.CreatedAt.Format(time.RFC3339),
	}
}

func toProtoRedeemCode(c model.RedeemCode) *zerxv1.RedeemCode {
	out := &zerxv1.RedeemCode{
		Id:          c.ID,
		Code:        c.Code,
		AmountCents: c.AmountCents,
		Batch:       c.Batch,
		RedeemedAt:  optionalTime(c.RedeemedAt),
		ExpiresAt:   optionalTime(c.ExpiresAt),
		CreatedAt:   c.CreatedAt.Format(time.RFC3339),
	}
	if c.RedeemedBy != nil {
		out.RedeemedBy = *c.RedeemedBy
	}

	return out
}

func toProtoPageTemplate(t model.PageTemplate) *zerxv1.PageTemplate {
	return &zerxv1.PageTemplate{
		Id:        t.ID,
		Host:      t.Host,
		Signature: t.Signature,
		Body:      t.Body,
		Version:   t.Version,
		CreatedBy: t.CreatedBy,
		Hits:      t.Hits,
		Failures:  t.Failures,
		Disabled:  t.Disabled(),
		CreatedAt: t.CreatedAt.Format(time.RFC3339),
		UpdatedAt: t.UpdatedAt.Format(time.RFC3339),
		LastHitAt: optionalTime(t.LastHitAt),
	}
}

func toProtoPlan(p model.Plan) *zerxv1.Plan {
	return &zerxv1.Plan{
		Id:          p.ID,
		Name:        p.Name,
		Description: p.Description,
		PriceCents:  p.PriceCents,
		CreditCents: p.CreditCents,
		Sort:        p.Sort,
		Enabled:     p.Enabled,
		CreatedAt:   p.CreatedAt.Format(time.RFC3339),
		UpdatedAt:   p.UpdatedAt.Format(time.RFC3339),
	}
}

// toProtoPaymentOrder maps a payment order row to its proto representation.
// UserName/UserEmail are left empty; the admin-only ListPaymentOrders caller
// fills them in from a batched user lookup.
func toProtoPaymentOrder(o model.PaymentOrder) *zerxv1.PaymentOrder {
	return &zerxv1.PaymentOrder{
		Id:              o.ID,
		UserId:          o.UserID,
		BizOrderNo:      o.BizOrderNo,
		OutTradeNo:      o.OutTradeNo,
		PlanId:          o.PlanID,
		PlanName:        o.PlanName,
		Subject:         o.Subject,
		AmountCents:     o.AmountCents,
		CreditCents:     o.CreditCents,
		Status:          o.Status,
		CodeUrl:         o.CodeURL,
		ProviderTradeNo: o.ProviderTradeNo,
		PaidAt:          optionalTime(o.PaidAt),
		CreatedAt:       o.CreatedAt.Format(time.RFC3339),
	}
}

// toProtoReport maps a report row to its proto representation. f is the
// screenshot's file row (nil when the report has no screenshot); count is the
// report's question count, batched by the caller.
func toProtoReport(r model.Report, f *model.File, count int64, m *media.Media) *zerxv1.Report {
	out := &zerxv1.Report{
		Id:            r.ID,
		ExamRoomId:    r.ExamRoomID,
		Url:           r.URL,
		Title:         r.Title,
		IsQuizPage:    r.IsQuizPage,
		Reason:        r.Reason,
		QuestionCount: count,
		CreatedAt:     r.CreatedAt.Format(time.RFC3339),
	}
	if r.AnalysisTitle != nil {
		out.AnalysisTitle = r.AnalysisTitle
	}
	if r.TemplateID != nil {
		out.TemplateId = *r.TemplateID
	}
	if f != nil {
		out.Screenshot = &zerxv1.Screenshot{
			Url:        m.ResolveFile(f.Key, f.Visibility),
			MimeType:   f.ContentType,
			Width:      int32(r.ScreenshotWidth),
			Height:     int32(r.ScreenshotHeight),
			CapturedAt: r.ScreenshotCapturedAt,
		}
	}

	var jumpIndexes []int32
	_ = json.Unmarshal([]byte(r.NavJumpIndexes), &jumpIndexes)
	out.Navigation = &zerxv1.NavigationInput{
		HasNext:     r.NavHasNext,
		HasPrev:     r.NavHasPrev,
		JumpIndexes: jumpIndexes,
	}

	return out
}

// questionOptionJSON is the JSON shape stored in Question.Options
// ([]questionOptionJSON marshaled as an array of {label,text} objects).
type questionOptionJSON struct {
	Label string `json:"label"`
	Text  string `json:"text"`
}

// toProtoQuestion maps a question row to its proto representation, filling
// the denormalized exam_room_name/page_url/page_title the caller looked up.
func toProtoQuestion(q model.Question, roomName, pageURL, pageTitle string) *zerxv1.Question {
	out := &zerxv1.Question{
		Id:           q.ID,
		ExamRoomId:   q.ExamRoomID,
		ReportId:     q.ReportID,
		Type:         q.Type,
		Stem:         q.Stem,
		ExamRoomName: roomName,
		PageUrl:      pageURL,
		PageTitle:    pageTitle,
		CreatedAt:    q.CreatedAt.Format(time.RFC3339),
	}
	if q.Index != nil {
		out.Index = q.Index
	}
	if q.Score != nil {
		out.Score = q.Score
	}
	if q.Answer != nil {
		out.Answer = q.Answer
	}
	if q.UserAnswer != nil {
		out.UserAnswer = q.UserAnswer
	}
	if q.RemoteAnswer != nil {
		out.RemoteAnswer = q.RemoteAnswer
	}
	out.RemoteNote = q.RemoteNote
	if q.RemoteAnsweredAt != nil {
		out.RemoteAnsweredAt = q.RemoteAnsweredAt.Format(time.RFC3339)
	}
	if q.DeletedAt.Valid {
		out.DeletedAt = q.DeletedAt.Time.Format(time.RFC3339)
	}

	var rows []questionOptionJSON
	if q.Options != "" {
		_ = json.Unmarshal([]byte(q.Options), &rows)
	}
	out.Options = make([]*zerxv1.QuestionOption, 0, len(rows))
	for _, row := range rows {
		out.Options = append(out.Options, &zerxv1.QuestionOption{Label: row.Label, Text: row.Text})
	}

	extra := &structpb.Struct{}
	if q.Extra != "" {
		if err := protojson.Unmarshal([]byte(q.Extra), extra); err != nil {
			extra = &structpb.Struct{}
		}
	}
	out.Extra = extra

	return out
}

// toProtoLiveSession maps a live session row to its proto representation.
// online is computed by the caller against the liveOnlineWindow heartbeat cutoff.
func toProtoLiveSession(s model.LiveSession, online bool) *zerxv1.LiveSession {
	out := &zerxv1.LiveSession{
		Id:          s.ID,
		ExamRoomId:  s.ExamRoomID,
		ClientLabel: s.ClientLabel,
		PageUrl:     s.PageURL,
		PageTitle:   s.PageTitle,
		Assisting:   s.Assisting,
		Online:      online,
		LastSeenAt:  s.LastSeenAt.Format(time.RFC3339),
		CreatedAt:   s.CreatedAt.Format(time.RFC3339),
	}
	if s.CurrentReportID != nil {
		out.CurrentReportId = *s.CurrentReportID
	}
	if s.NavSeq > s.NavAckSeq {
		out.PendingNav = &zerxv1.LiveNav{Seq: s.NavSeq, Kind: s.NavKind, Index: s.NavIndex}
	}

	return out
}
