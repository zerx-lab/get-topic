package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// ExamRoomService implements zerxv1connect.ExamRoomServiceHandler.
type ExamRoomService struct {
	db    *gorm.DB
	store storage.Storage
}

var _ zerxv1connect.ExamRoomServiceHandler = (*ExamRoomService)(nil)

// NewExamRoomService constructs the exam room handler. store is used to
// remove report screenshots when a room is deleted.
func NewExamRoomService(db *gorm.DB, store storage.Storage) *ExamRoomService {
	return &ExamRoomService{db: db, store: store}
}

// examCodeMaxAttempts bounds retries when a freshly generated code collides
// with an existing one (astronomically unlikely at 120 bits of entropy, but
// cheap to guard against).
const examCodeMaxAttempts = 3

func (s *ExamRoomService) ListExamRooms(ctx context.Context, req *connect.Request[zerxv1.ListExamRoomsRequest]) (*connect.Response[zerxv1.ListExamRoomsResponse], error) {
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())

	apply := func() gorm.ChainInterface[model.ExamRoom] {
		q := gorm.G[model.ExamRoom](s.db).Where("1 = 1")
		if kw := req.Msg.GetKeyword(); kw != "" {
			like := "%" + kw + "%"
			q = q.Where("name LIKE ? OR code LIKE ?", like, like)
		}
		return q
	}

	total, err := apply().Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	rooms, err := apply().Order("id DESC").Limit(ps).Offset(offset).Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	ids := make([]uint64, 0, len(rooms))
	for _, r := range rooms {
		ids = append(ids, r.ID)
	}
	counts, err := questionCountsByRoom(ctx, s.db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := make([]*zerxv1.ExamRoom, 0, len(rooms))
	for _, r := range rooms {
		out = append(out, toProtoExamRoom(r, counts[r.ID]))
	}

	return connect.NewResponse(&zerxv1.ListExamRoomsResponse{ExamRooms: out, Total: total}), nil
}

// questionCountsByRoom batches a single COUNT(id) GROUP BY exam_room_id query
// for roomIDs, avoiding one query per room.
func questionCountsByRoom(ctx context.Context, db *gorm.DB, roomIDs []uint64) (map[uint64]int64, error) {
	counts := make(map[uint64]int64, len(roomIDs))
	if len(roomIDs) == 0 {
		return counts, nil
	}

	var rows []struct {
		ExamRoomID uint64
		N          int64
	}
	err := db.WithContext(ctx).Raw(
		"SELECT exam_room_id, COUNT(id) AS n FROM questions WHERE deleted_at IS NULL AND exam_room_id IN ? GROUP BY exam_room_id",
		roomIDs,
	).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		counts[row.ExamRoomID] = row.N
	}

	return counts, nil
}

func (s *ExamRoomService) CreateExamRoom(ctx context.Context, req *connect.Request[zerxv1.CreateExamRoomRequest]) (*connect.Response[zerxv1.ExamRoom], error) {
	r := model.ExamRoom{
		Name:        req.Msg.GetName(),
		Description: req.Msg.GetDescription(),
		Status:      req.Msg.GetStatus(),
	}

	var createErr error
	for range examCodeMaxAttempts {
		code, err := model.NewExamCode()
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		r.Code = code
		createErr = gorm.G[model.ExamRoom](s.db).Create(ctx, &r)
		if createErr == nil {
			break
		}
		if !isDuplicateKeyErr(createErr) {
			return nil, connect.NewError(connect.CodeInternal, createErr)
		}
	}
	if createErr != nil {
		return nil, connect.NewError(connect.CodeInternal, fmt.Errorf("generate unique exam code: %w", createErr))
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{"id": r.ID, "name": r.Name, "code": r.Code, "status": r.Status}}))
	return connect.NewResponse(toProtoExamRoom(r, 0)), nil
}

func (s *ExamRoomService) UpdateExamRoom(ctx context.Context, req *connect.Request[zerxv1.UpdateExamRoomRequest]) (*connect.Response[zerxv1.ExamRoom], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	updates := map[string]any{
		"name":        req.Msg.GetName(),
		"description": req.Msg.GetDescription(),
		"status":      req.Msg.GetStatus(),
	}
	if err := s.db.WithContext(ctx).Model(&model.ExamRoom{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	r, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	count, err := gorm.G[model.Question](s.db).Where("exam_room_id = ?", id).Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{
		"before": map[string]any{"id": old.ID, "name": old.Name, "description": old.Description, "status": old.Status},
		"after":  map[string]any{"id": r.ID, "name": r.Name, "description": r.Description, "status": r.Status},
	}))
	return connect.NewResponse(toProtoExamRoom(r, count)), nil
}

// DeleteExamRoom soft-deletes the room and every report/question submitted
// into it, hard-deletes its live sessions, and removes the reports'
// screenshot files, all in the same transaction. Blob removal from storage
// happens after commit and is best-effort: a stale blob is harmless, whereas
// a File row pointing at a missing blob is not.
func (s *ExamRoomService) DeleteExamRoom(ctx context.Context, req *connect.Request[zerxv1.DeleteExamRoomRequest]) (*connect.Response[zerxv1.DeleteExamRoomResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	var blobKeys []string
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var files []model.File
		if err := tx.Where("id IN (?)",
			tx.Model(&model.Report{}).Select("screenshot_file_id").Where("exam_room_id = ? AND screenshot_file_id IS NOT NULL", id),
		).Find(&files).Error; err != nil {
			return err
		}
		if len(files) > 0 {
			fileIDs := make([]uint64, 0, len(files))
			blobKeys = make([]string, 0, len(files))
			for i := range files {
				fileIDs = append(fileIDs, files[i].ID)
				blobKeys = append(blobKeys, files[i].Key)
			}
			if err := tx.Where("id IN ?", fileIDs).Delete(&model.File{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("exam_room_id = ?", id).Delete(&model.Question{}).Error; err != nil {
			return err
		}
		if err := tx.Where("exam_room_id = ?", id).Delete(&model.Report{}).Error; err != nil {
			return err
		}
		if err := tx.Where("exam_room_id = ?", id).Delete(&model.LiveSession{}).Error; err != nil {
			return err
		}
		res := tx.Where("id = ?", id).Delete(&model.ExamRoom{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}

		return nil
	})
	if errors.Is(txErr, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
	}
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}
	for _, key := range blobKeys {
		_ = s.store.Delete(ctx, key) // best-effort; the DB rows are already gone
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "name": old.Name, "code": old.Code}}))
	return connect.NewResponse(&zerxv1.DeleteExamRoomResponse{}), nil
}

func (s *ExamRoomService) CheckExamRoom(ctx context.Context, req *connect.Request[zerxv1.CheckExamRoomRequest]) (*connect.Response[zerxv1.CheckExamRoomResponse], error) {
	r, err := findExamRoomByCode(ctx, s.db, req.Msg.GetCode())
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(&zerxv1.CheckExamRoomResponse{Name: r.Name}), nil
}

// findExamRoomByCode looks up an exam room by its plugin-facing code and
// enforces the shared CheckExamRoom / SubmitReport error semantics: unknown
// code -> NotFound, disabled room -> FailedPrecondition.
func findExamRoomByCode(ctx context.Context, db *gorm.DB, code string) (model.ExamRoom, error) {
	r, err := gorm.G[model.ExamRoom](db).Where("code = ?", code).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.ExamRoom{}, connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
		}
		return model.ExamRoom{}, connect.NewError(connect.CodeInternal, err)
	}
	if !r.Status {
		return model.ExamRoom{}, connect.NewError(connect.CodeFailedPrecondition, errors.New("exam room disabled"))
	}

	return r, nil
}

// isDuplicateKeyErr reports whether err looks like a unique-constraint
// violation, portably across sqlite/postgres/mysql (none of which are
// wired through gorm's TranslateError option here).
func isDuplicateKeyErr(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, gorm.ErrDuplicatedKey) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique constraint") ||
		strings.Contains(msg, "duplicate key") ||
		strings.Contains(msg, "duplicate entry")
}
