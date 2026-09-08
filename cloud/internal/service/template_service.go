package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/model"
)

// pageTemplateListLimit bounds how many templates the plugin receives per
// host; templates beyond it (lowest hits) are effectively retired.
const pageTemplateListLimit = 50

// PageTemplateService implements zerxv1connect.PageTemplateServiceHandler:
// plugin-learned page extraction templates shared per site host. List / Save /
// ReportFailure are self-serve; ListAll / Delete are admin-side (Casbin).
type PageTemplateService struct {
	db *gorm.DB
}

var _ zerxv1connect.PageTemplateServiceHandler = (*PageTemplateService)(nil)

// NewPageTemplateService constructs the page template handler.
func NewPageTemplateService(db *gorm.DB) *PageTemplateService {
	return &PageTemplateService{db: db}
}

// ListPageTemplates returns the enabled templates for one host, best-hit
// first, for the plugin to try before falling back to the AI.
func (s *PageTemplateService) ListPageTemplates(ctx context.Context, req *connect.Request[zerxv1.ListPageTemplatesRequest]) (*connect.Response[zerxv1.ListPageTemplatesResponse], error) {
	if _, _, err := caller(ctx); err != nil {
		return nil, err
	}
	rows, err := gorm.G[model.PageTemplate](s.db).
		Where("host = ? AND failures < ?", req.Msg.GetHost(), model.MaxPageTemplateFailures).
		Order("hits DESC, id DESC").
		Limit(pageTemplateListLimit).
		Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.PageTemplate, 0, len(rows))
	for _, t := range rows {
		out = append(out, toProtoPageTemplate(t))
	}

	return connect.NewResponse(&zerxv1.ListPageTemplatesResponse{Templates: out}), nil
}

// SavePageTemplate upserts the template for (host, signature). An identical
// body is a no-op; a different body bumps the version and resets the hit /
// failure counters so a disabled template comes back once re-learned.
func (s *PageTemplateService) SavePageTemplate(ctx context.Context, req *connect.Request[zerxv1.SavePageTemplateRequest]) (*connect.Response[zerxv1.SavePageTemplateResponse], error) {
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	host, sig, body := req.Msg.GetHost(), req.Msg.GetSignature(), req.Msg.GetBody()
	if !strings.HasPrefix(strings.TrimSpace(body), "{") || !json.Valid([]byte(body)) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("body 不是 JSON 对象"))
	}

	var (
		tpl     model.PageTemplate
		created bool
		changed bool
	)
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		err := tx.Where("host = ? AND signature = ?", host, sig).First(&tpl).Error
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			tpl = model.PageTemplate{Host: host, Signature: sig, Body: body, Version: 1, CreatedBy: userID}
			if err := tx.Create(&tpl).Error; err != nil {
				if isDuplicateKeyErr(err) {
					// Concurrent first save: the other writer won; serve its row.
					return tx.Where("host = ? AND signature = ?", host, sig).First(&tpl).Error
				}
				return err
			}
			created = true
			return nil
		case err != nil:
			return err
		case tpl.Body == body:
			return nil
		}
		if err := tx.Model(&model.PageTemplate{}).Where("id = ?", tpl.ID).Updates(map[string]any{
			"body":       body,
			"version":    gorm.Expr("version + 1"),
			"failures":   0,
			"hits":       0,
			"created_by": userID,
		}).Error; err != nil {
			return err
		}
		changed = true
		return tx.Where("id = ?", tpl.ID).First(&tpl).Error
	})
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}
	if created || changed {
		audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
			"id": tpl.ID, "host": tpl.Host, "signature": tpl.Signature, "version": tpl.Version,
		}}))
	}

	return connect.NewResponse(&zerxv1.SavePageTemplateResponse{Template: toProtoPageTemplate(tpl)}), nil
}

// ReportPageTemplateFailure records that the template matched a page's
// structure but produced an invalid extraction; after
// model.MaxPageTemplateFailures reports it stops being served.
func (s *PageTemplateService) ReportPageTemplateFailure(ctx context.Context, req *connect.Request[zerxv1.ReportPageTemplateFailureRequest]) (*connect.Response[zerxv1.ReportPageTemplateFailureResponse], error) {
	if _, _, err := caller(ctx); err != nil {
		return nil, err
	}
	id := req.Msg.GetTemplateId()
	res := s.db.WithContext(ctx).Model(&model.PageTemplate{}).Where("id = ?", id).Update("failures", gorm.Expr("failures + 1"))
	if res.Error != nil {
		return nil, connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("模板不存在"))
	}
	tpl, err := gorm.G[model.PageTemplate](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("模板不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	return connect.NewResponse(&zerxv1.ReportPageTemplateFailureResponse{Disabled: tpl.Disabled()}), nil
}

func (s *PageTemplateService) ListAllPageTemplates(ctx context.Context, req *connect.Request[zerxv1.ListAllPageTemplatesRequest]) (*connect.Response[zerxv1.ListAllPageTemplatesResponse], error) {
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())
	apply := func() gorm.ChainInterface[model.PageTemplate] {
		q := gorm.G[model.PageTemplate](s.db).Where("1 = 1")
		if h := strings.TrimSpace(req.Msg.GetHost()); h != "" {
			q = q.Where("host LIKE ?", "%"+h+"%")
		}
		return q
	}
	total, err := apply().Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	rows, err := apply().Order("updated_at DESC").Limit(ps).Offset(offset).Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.PageTemplate, 0, len(rows))
	for _, t := range rows {
		out = append(out, toProtoPageTemplate(t))
	}

	return connect.NewResponse(&zerxv1.ListAllPageTemplatesResponse{Templates: out, Total: total}), nil
}

// DeletePageTemplate hard-deletes a template; the plugin re-learns it from
// the next AI-analysed page of that host.
func (s *PageTemplateService) DeletePageTemplate(ctx context.Context, req *connect.Request[zerxv1.DeletePageTemplateRequest]) (*connect.Response[zerxv1.DeletePageTemplateResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.PageTemplate](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("模板不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	res := s.db.WithContext(ctx).Where("id = ?", id).Delete(&model.PageTemplate{})
	if res.Error != nil {
		return nil, connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("模板不存在"))
	}
	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{
		"id": old.ID, "host": old.Host, "signature": old.Signature, "version": old.Version,
	}}))

	return connect.NewResponse(&zerxv1.DeletePageTemplateResponse{}), nil
}
