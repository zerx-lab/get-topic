package service

import (
	"context"
	"errors"
	"strings"
	"time"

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
// remove report screenshots when a room is purged.
func NewExamRoomService(db *gorm.DB, store storage.Storage) *ExamRoomService {
	return &ExamRoomService{db: db, store: store}
}

func (s *ExamRoomService) ListExamRooms(ctx context.Context, req *connect.Request[zerxv1.ListExamRoomsRequest]) (*connect.Response[zerxv1.ListExamRoomsResponse], error) {
	userID, admin, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())

	ownerFilter := req.Msg.GetOwnerId()
	trash := admin && req.Msg.GetDeleted()
	apply := func() gorm.ChainInterface[model.ExamRoom] {
		q := gorm.G[model.ExamRoom](s.db).Where("1 = 1")
		if trash {
			q = q.Scopes(unscoped).Where("deleted_at IS NOT NULL")
		}
		if !admin {
			q = q.Where("owner_id = ?", userID)
		} else if ownerFilter != 0 {
			q = q.Where("owner_id = ?", ownerFilter)
		}
		if kw := req.Msg.GetKeyword(); kw != "" {
			q = q.Where("name LIKE ?", "%"+kw+"%")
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
	ownerIDs := make([]uint64, 0, len(rooms))
	for _, r := range rooms {
		ids = append(ids, r.ID)
		ownerIDs = append(ownerIDs, r.OwnerID)
	}
	counts, err := questionCountsByRoom(ctx, s.db, ids, trash)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	ownerNames, err := userNamesByID(ctx, s.db, ownerIDs)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := make([]*zerxv1.ExamRoom, 0, len(rooms))
	for _, r := range rooms {
		pr := toProtoExamRoom(r, counts[r.ID])
		pr.OwnerName = ownerNames[r.OwnerID]
		out = append(out, pr)
	}

	return connect.NewResponse(&zerxv1.ListExamRoomsResponse{ExamRooms: out, Total: total}), nil
}

// userNamesByID resolves display names for userIDs in one query; missing or
// zero ids are simply absent from the result.
func userNamesByID(ctx context.Context, db *gorm.DB, userIDs []uint64) (map[uint64]string, error) {
	names := make(map[uint64]string, len(userIDs))
	if len(userIDs) == 0 {
		return names, nil
	}
	users, err := gorm.G[model.User](db).Select("id", "name").Where("id IN ?", userIDs).Find(ctx)
	if err != nil {
		return nil, err
	}
	for _, u := range users {
		names[u.ID] = u.Name
	}
	return names, nil
}

// questionCountsByRoom batches a single COUNT(id) GROUP BY exam_room_id query
// for roomIDs, avoiding one query per room. includeDeleted counts soft-deleted
// questions too (what a purge would remove) for the admin trash view.
func questionCountsByRoom(ctx context.Context, db *gorm.DB, roomIDs []uint64, includeDeleted bool) (map[uint64]int64, error) {
	counts := make(map[uint64]int64, len(roomIDs))
	if len(roomIDs) == 0 {
		return counts, nil
	}

	var rows []struct {
		ExamRoomID uint64
		N          int64
	}
	liveOnly := "deleted_at IS NULL AND "
	if includeDeleted {
		liveOnly = ""
	}
	err := db.WithContext(ctx).Raw(
		"SELECT exam_room_id, COUNT(id) AS n FROM questions WHERE "+liveOnly+"exam_room_id IN ? GROUP BY exam_room_id",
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
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	r := model.ExamRoom{
		Name:        req.Msg.GetName(),
		Description: req.Msg.GetDescription(),
		Status:      req.Msg.GetStatus(),
		OwnerID:     userID,
	}
	if err := gorm.G[model.ExamRoom](s.db).Create(ctx, &r); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{"id": r.ID, "name": r.Name, "owner_id": r.OwnerID, "status": r.Status}}))
	return connect.NewResponse(toProtoExamRoom(r, 0)), nil
}

func (s *ExamRoomService) UpdateExamRoom(ctx context.Context, req *connect.Request[zerxv1.UpdateExamRoomRequest]) (*connect.Response[zerxv1.ExamRoom], error) {
	id := req.Msg.GetId()
	old, err := loadOwnedRoom(ctx, s.db, id)
	if err != nil {
		return nil, err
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

// DeleteExamRoom soft-deletes the room and every report / question /
// screenshot file submitted into it and hard-deletes its live sessions
// (transient connection state), all in one transaction. Nothing is removed
// from blob storage: the room stays recoverable until an admin purges it.
func (s *ExamRoomService) DeleteExamRoom(ctx context.Context, req *connect.Request[zerxv1.DeleteExamRoomRequest]) (*connect.Response[zerxv1.DeleteExamRoomResponse], error) {
	id := req.Msg.GetId()
	old, err := loadOwnedRoom(ctx, s.db, id)
	if err != nil {
		return nil, err
	}

	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("id IN (?)", roomScreenshotFileIDs(tx, id)).Delete(&model.File{}).Error; err != nil {
			return err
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
		return nil, roomNotFound()
	}
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "name": old.Name, "owner_id": old.OwnerID}}))
	return connect.NewResponse(&zerxv1.DeleteExamRoomResponse{}), nil
}

// roomScreenshotFileIDs is the subquery selecting the screenshot file ids of
// every report in roomID. It inherits db's scoping (call it on an Unscoped db
// to include soft-deleted reports).
func roomScreenshotFileIDs(db *gorm.DB, roomID uint64) *gorm.DB {
	return db.Model(&model.Report{}).Select("screenshot_file_id").Where("exam_room_id = ? AND screenshot_file_id IS NOT NULL", roomID)
}

// RestoreExamRoom un-deletes a soft-deleted room and the reports / questions /
// screenshot file rows that DeleteExamRoom removed alongside it. Those rows
// were stamped inside the room's delete transaction, so they are identified by
// a deleted_at within one second before the room's own: rows the owner had
// trashed individually earlier stay in the trash. Live sessions were
// hard-deleted and are not recreated. Authorization is Casbin (admin only).
func (s *ExamRoomService) RestoreExamRoom(ctx context.Context, req *connect.Request[zerxv1.RestoreExamRoomRequest]) (*connect.Response[zerxv1.RestoreExamRoomResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.ExamRoom](s.db).Scopes(unscoped).Where("id = ? AND deleted_at IS NOT NULL", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, roomNotFound()
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	hi := old.DeletedAt.Time
	lo := hi.Add(-time.Second)

	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		cascade := func(m any, where string, args ...any) error {
			return tx.Unscoped().Model(m).Where(where, args...).Where("deleted_at BETWEEN ? AND ?", lo, hi).Update("deleted_at", nil).Error
		}
		if err := cascade(&model.File{}, "id IN (?)", roomScreenshotFileIDs(tx.Unscoped(), id)); err != nil {
			return err
		}
		if err := cascade(&model.Question{}, "exam_room_id = ?", id); err != nil {
			return err
		}
		if err := cascade(&model.Report{}, "exam_room_id = ?", id); err != nil {
			return err
		}
		return tx.Unscoped().Model(&model.ExamRoom{}).Where("id = ?", id).Update("deleted_at", nil).Error
	})
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{"id": old.ID, "name": old.Name, "owner_id": old.OwnerID, "deleted_at": hi}}))
	return connect.NewResponse(&zerxv1.RestoreExamRoomResponse{}), nil
}

// PurgeExamRoom hard-deletes a room — live or already soft-deleted — with its
// reports, questions, live sessions and screenshot file rows in one
// transaction, then removes the screenshot blobs. Blob removal happens after
// commit and is best-effort: a stale blob is harmless, whereas a File row
// pointing at a missing blob is not. Authorization is Casbin (admin only).
func (s *ExamRoomService) PurgeExamRoom(ctx context.Context, req *connect.Request[zerxv1.PurgeExamRoomRequest]) (*connect.Response[zerxv1.PurgeExamRoomResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.ExamRoom](s.db).Scopes(unscoped).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, roomNotFound()
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	var blobKeys []string
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var files []model.File
		if err := tx.Unscoped().Where("id IN (?)", roomScreenshotFileIDs(tx.Unscoped(), id)).Find(&files).Error; err != nil {
			return err
		}
		if len(files) > 0 {
			fileIDs := make([]uint64, 0, len(files))
			blobKeys = make([]string, 0, len(files))
			for i := range files {
				fileIDs = append(fileIDs, files[i].ID)
				blobKeys = append(blobKeys, files[i].Key)
			}
			if err := tx.Unscoped().Where("id IN ?", fileIDs).Delete(&model.File{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Unscoped().Where("exam_room_id = ?", id).Delete(&model.Question{}).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Where("exam_room_id = ?", id).Delete(&model.Report{}).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Where("exam_room_id = ?", id).Delete(&model.LiveSession{}).Error; err != nil {
			return err
		}
		return tx.Unscoped().Where("id = ?", id).Delete(&model.ExamRoom{}).Error
	})
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}
	for _, key := range blobKeys {
		_ = s.store.Delete(ctx, key) // best-effort; the DB rows are already gone
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "name": old.Name, "owner_id": old.OwnerID, "was_deleted": old.DeletedAt.Valid}}))
	return connect.NewResponse(&zerxv1.PurgeExamRoomResponse{}), nil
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
