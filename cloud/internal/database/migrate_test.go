package database

import (
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func openTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	return db
}

// TestMigrateSucceedsAndIsIdempotent verifies that Migrate runs on a fresh
// in-memory SQLite and that a second call is a no-op (idempotent).
func TestMigrateSucceedsAndIsIdempotent(t *testing.T) {
	db := openTestDB(t)

	if err := Migrate(db, nil); err != nil {
		t.Fatalf("first Migrate: %v", err)
	}

	// Second run must not fail.
	if err := Migrate(db, nil); err != nil {
		t.Fatalf("second Migrate (idempotency): %v", err)
	}
}

// TestMigrateCreatesUserRolesTable checks that the user_roles table was created
// on a fresh database and that users.role column does NOT exist (it was only
// present in the old schema and is dropped by migration 0003).
func TestMigrateCreatesUserRolesTable(t *testing.T) {
	db := openTestDB(t)

	if err := Migrate(db, nil); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	if !db.Migrator().HasTable("user_roles") {
		t.Error("user_roles table not found after migrate")
	}

	if db.Migrator().HasColumn("users", "role") {
		t.Error("users.role column still exists after migrate (should have been dropped by 0003)")
	}
}

// TestMigrateDropsLegacyExamRoomCode replays 0013 against an exam_rooms table
// that still carries the pre-SaaS `code` column + unique index (the sqlite
// migrator rebuilds the table for DropColumn, which panics when given a table
// name instead of a model).
func TestMigrateDropsLegacyExamRoomCode(t *testing.T) {
	db := openTestDB(t)
	if err := Migrate(db, nil); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	for _, stmt := range []string{
		"ALTER TABLE exam_rooms ADD COLUMN `code` text NOT NULL DEFAULT ''",
		"CREATE UNIQUE INDEX idx_exam_rooms_code ON exam_rooms(code)",
		"INSERT INTO exam_rooms (name, code, status, owner_id) VALUES ('legacy', 'abc', 1, 0)",
		"DELETE FROM migrations WHERE id = '0013_saas_billing'",
	} {
		if err := db.Exec(stmt).Error; err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}

	if err := Migrate(db, nil); err != nil {
		t.Fatalf("re-run Migrate: %v", err)
	}
	if db.Migrator().HasColumn("exam_rooms", "code") {
		t.Error("exam_rooms.code still exists after 0013")
	}
	var n int64
	if err := db.Table("exam_rooms").Where("name = ?", "legacy").Count(&n).Error; err != nil || n != 1 {
		t.Fatalf("legacy row lost: n=%d err=%v", n, err)
	}
}
