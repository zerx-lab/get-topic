package service

import (
	"context"
	"errors"
	"slices"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/model"
)

// Row-level ownership for the exam domain. Every exam room belongs to the
// user who created it; non-admin callers only ever see their own rooms (and
// the reports / questions / live sessions inside them). Admins see all.
//
// List-style queries do not use a generic helper: non-admin handlers add
//
//	Where("exam_room_id IN (?)", db.Model(&model.ExamRoom{}).Select("id").Where("owner_id = ?", userID))
//
// inline so the scoping stays visible at the call site.

// roomNotFound / sessionNotFound are the shared "not yours or missing"
// errors: ownership failures reuse the NotFound wording so callers cannot
// probe for the existence of other users' rows.
func roomNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
}

func sessionNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
}

// caller returns the authenticated user id and whether it holds the admin
// role; a context without claims is Unauthenticated.
func caller(ctx context.Context) (userID uint64, admin bool, err error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return 0, false, connect.NewError(connect.CodeUnauthenticated, errors.New("unauthenticated"))
	}

	return claims.UserID, slices.Contains(claims.Roles, model.RoleAdmin), nil
}

// loadOwnedRoom reads an exam room the caller may access: it must exist and,
// for non-admins, be owned by the caller. Status is not checked.
func loadOwnedRoom(ctx context.Context, db *gorm.DB, id uint64) (model.ExamRoom, error) {
	userID, admin, err := caller(ctx)
	if err != nil {
		return model.ExamRoom{}, err
	}
	room, err := gorm.G[model.ExamRoom](db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.ExamRoom{}, roomNotFound()
		}

		return model.ExamRoom{}, connect.NewError(connect.CodeInternal, err)
	}
	if !admin && room.OwnerID != userID {
		return model.ExamRoom{}, roomNotFound()
	}

	return room, nil
}

// requireEnabledRoom is loadOwnedRoom plus the "room is enabled" check used
// by everything the plugin does (analysis, live sessions).
func requireEnabledRoom(ctx context.Context, db *gorm.DB, id uint64) (model.ExamRoom, error) {
	room, err := loadOwnedRoom(ctx, db, id)
	if err != nil {
		return model.ExamRoom{}, err
	}
	if !room.Status {
		return model.ExamRoom{}, connect.NewError(connect.CodeFailedPrecondition, errors.New("考场已禁用"))
	}

	return room, nil
}

// loadOwnedSession reads a live session whose exam room the caller may
// access; any failure collapses to NotFound.
func loadOwnedSession(ctx context.Context, db *gorm.DB, id uint64) (model.LiveSession, error) {
	sess, err := gorm.G[model.LiveSession](db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.LiveSession{}, sessionNotFound()
		}

		return model.LiveSession{}, connect.NewError(connect.CodeInternal, err)
	}
	if _, err := loadOwnedRoom(ctx, db, sess.ExamRoomID); err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return model.LiveSession{}, sessionNotFound()
		}

		return model.LiveSession{}, err
	}

	return sess, nil
}

// ownedRoomIDs is the subquery non-admin list handlers use to scope by
// exam_room_id.
func ownedRoomIDs(db *gorm.DB, userID uint64) *gorm.DB {
	return db.Model(&model.ExamRoom{}).Select("id").Where("owner_id = ?", userID)
}

// unscoped is a gorm.G Scopes hook that lifts the soft-delete filter (the
// generics API has no Unscoped()). Used by the admin trash / purge paths.
func unscoped(st *gorm.Statement) { st.Unscoped = true }
