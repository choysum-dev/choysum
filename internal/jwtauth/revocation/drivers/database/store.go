// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/jwtauth/revocation"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

var databaseRevocationCleanupInterval = 1 * time.Hour

var databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
	return migrator.HasTable(tableName)
}

var databaseRevokeTokenCountRevoked = func(db *gorm.DB, tableName, tokenID string) (int64, error) {
	var revokedCount int64
	checkQuery := fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE token_id = ? AND revoked = true", tableName)
	if err := db.Raw(checkQuery, tokenID).Scan(&revokedCount).Error; err != nil {
		return 0, err
	}
	return revokedCount, nil
}

func (s *DatabaseStore) withDB(ctx context.Context, fn func(db *gorm.DB) error) error {
	if s == nil || s.runtimeScope == nil {
		return autherrors.NewAuthError(autherrors.ErrRevocationStoreFailed, "revocation store is not initialized")
	}
	if ctx == nil {
		ctx = s.ctx
	}

	// Preferred: reuse the scope-bound DB handle when ctx or scope already carries
	// one so auth_token writes stay on the active transaction/connection.
	if db, ok := scope.DBForScope(ctx, s.runtimeScope); ok {
		return fn(db)
	}

	txRoot := s.runtimeScope.WithContext(ctx)
	return txRoot.Transactor().Required(ctx, func(txScope scope.Scope, tx scope.Transaction) error {
		sess := tx.Session()
		if sess == nil || sess.DB == nil {
			return autherrors.NewAuthError(autherrors.ErrRevocationStoreFailed, "database session is unavailable")
		}
		db := sess.DB.WithContext(ctx)
		return fn(db)
	})
}

// DatabaseStore persists revoked tokens in a database.
type DatabaseStore struct {
	runtimeScope scope.Scope
	tableName    string
	ctx          context.Context
	cancel       context.CancelFunc
}

// revokedTokenRecord is the revocation-store view of auth_token.
//
// Column names, types, and nullability must match auth.Token + BaseModel
// DesiredSchema. The JWT store may create this table when it is missing so
// the authenticator can start before the auth module migrator runs. Once the
// table exists, column changes belong to the schema migrator.
type revokedTokenRecord struct {
	ID               string         `gorm:"column:id;type:char(20);primaryKey"`
	CreatedAt        time.Time      `gorm:"column:created_at;index"`
	UpdatedAt        time.Time      `gorm:"column:updated_at;index"`
	DeletedAt        gorm.DeletedAt `gorm:"column:deleted_at;index"`
	CreatedUid       string         `gorm:"column:created_uid;type:char(20);index"`
	UpdatedUid       string         `gorm:"column:updated_uid;type:char(20);index"`
	DeletedUid       string         `gorm:"column:deleted_uid;type:char(20);index"`
	UserID           string         `gorm:"column:user_id;type:char(20);index"`
	TokenID          string         `gorm:"column:token_id;type:varchar(36);not null;uniqueIndex"`
	TokenType        string         `gorm:"column:token_type;type:varchar(16);not null;index"`
	Revoked          bool           `gorm:"column:revoked;index"`
	RevokedAt        time.Time      `gorm:"column:revoked_at;index"`
	RevocationReason string         `gorm:"column:revocation_reason;type:varchar(255)"`
	ExpiresAt        time.Time      `gorm:"column:expires_at;not null;index"`
	Metadata         datatypes.JSON `gorm:"column:metadata"`
}

func (revokedTokenRecord) TableName() string {
	return "auth_token"
}

// revocationInsertColumns is the write projection for RevokeToken inserts.
// Creation still uses the full revokedTokenRecord schema; inserts omit unused
// audit UID columns and metadata so older auth_token tables remain writable.
var revocationInsertColumns = []string{
	"ID",
	"CreatedAt",
	"UpdatedAt",
	"DeletedAt",
	"UserID",
	"TokenID",
	"TokenType",
	"Revoked",
	"RevokedAt",
	"RevocationReason",
	"ExpiresAt",
}

// authTokenStoreColumns are the columns revocation reads and writes need.
// Audit UID columns and metadata stay optional so older tables remain usable.
var authTokenStoreColumns = []string{
	"id",
	"created_at",
	"updated_at",
	"deleted_at",
	"user_id",
	"token_id",
	"token_type",
	"revoked",
	"revoked_at",
	"revocation_reason",
	"expires_at",
}

func createAuthTokenTableIfMissing(session *scope.Session, tableName string) error {
	if session == nil {
		return fmt.Errorf("database session is unavailable")
	}
	migrator := session.Migrator()
	if databaseStoreTableExists(migrator, tableName) {
		return nil
	}
	// CreateTable, unlike AutoMigrate, does not alter a table that appears
	// between the existence check and DDL.
	if err := migrator.CreateTable(&revokedTokenRecord{}); err != nil {
		if databaseStoreTableExists(migrator, tableName) && authTokenHasTokenIDUniqueIndex(session, tableName) {
			return nil
		}
		return err
	}
	return nil
}

func authTokenHasTokenIDUniqueIndex(session *scope.Session, tableName string) bool {
	if session == nil || session.DB == nil {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(authTokenDialectName(session.DB))) {
	case "sqlite", "sqlite3":
		// GORM GetIndexes omits UNIQUE-constraint indexes and does not report partial indexes.
		return authTokenSQLiteHasTokenIDUnique(session.DB, tableName)
	case "postgres", "postgresql":
		// GORM GetIndexes reports unique indexes without whether they are partial.
		return authTokenPostgresHasTokenIDUnique(session.DB, tableName)
	default:
		migrator := session.Migrator()
		indexes, err := migrator.GetIndexes(tableName)
		if err != nil {
			indexes, err = migrator.GetIndexes(&revokedTokenRecord{})
		}
		return err == nil && authTokenIndexesHaveTokenIDUnique(indexes)
	}
}

func authTokenIndexesHaveTokenIDUnique(indexes []gorm.Index) bool {
	for _, idx := range indexes {
		if idx == nil {
			continue
		}
		unique, ok := idx.Unique()
		if !ok || !unique {
			continue
		}
		cols := idx.Columns()
		if len(cols) == 1 && strings.EqualFold(strings.TrimSpace(cols[0]), "token_id") {
			return true
		}
	}
	return false
}

func authTokenSQLiteHasTokenIDUnique(db *gorm.DB, tableName string) bool {
	if db == nil {
		return false
	}
	type indexListRow struct {
		Name    string
		Unique  int
		Origin  string
		Partial int
	}
	var rows []indexListRow
	if err := db.Raw(`SELECT name, "unique" AS "unique", origin, partial FROM pragma_index_list(?)`, tableName).Scan(&rows).Error; err != nil {
		return false
	}
	for _, row := range rows {
		if row.Partial != 0 {
			continue
		}
		origin := strings.ToLower(strings.TrimSpace(row.Origin))
		if row.Unique == 0 && origin != "u" && origin != "pk" {
			continue
		}
		var cols []string
		_ = db.Raw(`SELECT name FROM pragma_index_info(?)`, row.Name).Scan(&cols).Error
		if len(cols) == 1 && strings.EqualFold(strings.TrimSpace(cols[0]), "token_id") {
			return true
		}
	}
	return false
}

type authTokenIndexColumn struct {
	IndexName  string `gorm:"column:index_name"`
	ColumnName string `gorm:"column:column_name"`
}

func defaultAuthTokenPostgresUniqueColumns(db *gorm.DB, tableName string) ([]authTokenIndexColumn, error) {
	var rows []authTokenIndexColumn
	err := db.Raw(`
SELECT ci.relname AS index_name, a.attname AS column_name
FROM pg_index i
JOIN pg_class t ON t.oid = i.indrelid
JOIN pg_class ci ON ci.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (i.indkey)
WHERE t.relname = ?
  AND n.nspname = current_schema()
  AND i.indisunique
  AND i.indpred IS NULL
  AND a.attnum > 0
`, tableName).Scan(&rows).Error
	return rows, err
}

func authTokenPostgresHasTokenIDUnique(db *gorm.DB, tableName string) bool {
	if db == nil {
		return false
	}
	rows, err := authTokenPostgresUniqueColumns(db, tableName)
	if err != nil {
		return false
	}
	return authTokenIndexColumnsHaveTokenIDUnique(rows)
}

func authTokenIndexColumnsHaveTokenIDUnique(rows []authTokenIndexColumn) bool {
	byIndex := make(map[string][]string, len(rows))
	for _, row := range rows {
		byIndex[row.IndexName] = append(byIndex[row.IndexName], row.ColumnName)
	}
	for _, cols := range byIndex {
		if len(cols) == 1 && strings.EqualFold(strings.TrimSpace(cols[0]), "token_id") {
			return true
		}
	}
	return false
}

func ensureAuthTokenStoreColumns(session *scope.Session, tableName string) error {
	if session == nil {
		return fmt.Errorf("database session is unavailable")
	}
	migrator := session.Migrator()
	for _, column := range authTokenStoreColumns {
		if !migrator.HasColumn(tableName, column) {
			return fmt.Errorf("auth_token.%s is required for revocation reads and writes", column)
		}
	}
	return nil
}

func (r *revokedTokenRecord) BeforeCreate(_ *gorm.DB) error {
	if strings.TrimSpace(r.ID) == "" {
		r.ID = xid.New().String()
	}
	now := time.Now()
	if r.CreatedAt.IsZero() {
		r.CreatedAt = now
	}
	if r.UpdatedAt.IsZero() {
		r.UpdatedAt = now
	}
	return nil
}

// NewDatabaseStore creates a database-backed revocation store.
func NewDatabaseStore(runtimeScope scope.Scope) (revocation.Store, error) {
	// Create the background context.
	ctx, cancel := context.WithCancel(runtimeScope.Context())

	// Table name shared with the token model.
	tableName := "auth_token"

	// Create the store.
	store := &DatabaseStore{
		runtimeScope: runtimeScope,
		tableName:    tableName,
		ctx:          ctx,
		cancel:       cancel,
	}

	// Create auth_token when missing, then apply transition compatibility repair.
	txRoot := runtimeScope.WithContext(runtimeScope.Context())
	if err := txRoot.Transactor().RequiresNew(txRoot.Context(), func(txScope scope.Scope, _ scope.Transaction) error {
		migrator := txScope.Session().Migrator()
		// Create auth_token only when it is missing. An existing table is owned
		// by the schema migrator; the store must not AutoMigrate column changes.
		if err := createAuthTokenTableIfMissing(txScope.Session(), tableName); err != nil {
			return autherrors.WrapAuthError(err, autherrors.ErrRevocationStoreFailed, "failed to create revocation store table")
		}
		if !databaseStoreTableExists(migrator, tableName) {
			return autherrors.NewAuthError(autherrors.ErrRevocationStoreFailed, "failed to create revocation store table")
		}
		// Transition repair for databases created before DesiredSchema owned auth_token.
		if err := ensureAuthTokenSchemaCompatibility(txScope.Session().DB, tableName); err != nil {
			return autherrors.WrapAuthError(err, autherrors.ErrRevocationStoreFailed, "failed to repair revocation store schema")
		}
		if err := ensureAuthTokenStoreColumns(txScope.Session(), tableName); err != nil {
			return autherrors.WrapAuthError(err, autherrors.ErrRevocationStoreFailed, "revocation store table is missing required columns")
		}
		return nil
	}); err != nil {
		cancel()
		return nil, err
	}

	// Start the background cleanup task.
	go store.backgroundCleanup()

	return store, nil
}

// IsRevoked reports whether the token has been revoked.
func (s *DatabaseStore) IsRevoked(ctx context.Context, tokenID string) (bool, error) {
	if !revocation.IsValidTokenID(tokenID) {
		return false, autherrors.NewAuthError(autherrors.ErrInvalidTokenID, "token ID cannot be empty")
	}
	if ctx == nil {
		ctx = s.ctx
	}

	var revoked bool
	err := s.withDB(ctx, func(db *gorm.DB) error {
		// Query whether the token has been revoked.
		var count int64
		query := fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE token_id = ? AND revoked = true", s.tableName)
		result := db.Raw(query, tokenID).Scan(&count)
		if result.Error != nil {
			return autherrors.WrapAuthError(result.Error, autherrors.ErrRevocationStoreFailed, "failed to query token state")
		}
		revoked = count > 0
		return nil
	})

	return revoked, err
}

// RevokeToken revokes a token.
// It uses a reduced-query path to minimize database round trips.
func (s *DatabaseStore) RevokeToken(ctx context.Context, tokenID string, userID string, tokenType auth.TokenType, expiresAt time.Time, reason string) error {
	if !revocation.IsValidTokenID(tokenID) {
		return autherrors.NewAuthError(autherrors.ErrInvalidTokenID, "token ID cannot be empty")
	}
	if !revocation.IsValidUserID(userID) {
		return autherrors.NewAuthError(autherrors.ErrInvalidUserID, "user ID cannot be empty")
	}
	if ctx == nil {
		ctx = s.ctx
	}

	return s.withDB(ctx, func(db *gorm.DB) error {
		// Try updating the token state directly and inspect affected rows.
		now := time.Now()
		updateQuery := fmt.Sprintf(`
            UPDATE %s 
            SET revoked = true, revoked_at = ?, revocation_reason = ? 
            WHERE token_id = ? AND revoked = false
        `, s.tableName)

		result := db.Exec(updateQuery, now, reason, tokenID)
		if result.Error != nil {
			return autherrors.WrapAuthError(result.Error, autherrors.ErrRevocationStoreFailed, "failed to revoke token")
		}

		// Affected rows indicate the token existed and is now revoked.
		if result.RowsAffected > 0 {
			return nil
		}

		// No rows were updated, so the token may be missing or already revoked.
		// Check whether the token has already been revoked.
		revokedCount, err := databaseRevokeTokenCountRevoked(db, s.tableName, tokenID)
		if err != nil {
			return autherrors.WrapAuthError(err, autherrors.ErrRevocationStoreFailed, "failed to check token state")
		}

		if revokedCount > 0 {
			// The token has already been revoked.
			return autherrors.NewAuthError(autherrors.ErrTokenAlreadyRevoked,
				fmt.Sprintf("token %s has been revoked", tokenID))
		}

		// The token does not exist yet, so create a revocation record.
		// Write only the columns this path sets. Existing tables may predate
		// the audit UID columns, and AutoMigrate is not used to add them.
		err = db.Table(s.tableName).Select(revocationInsertColumns).Create(&revokedTokenRecord{
			UserID:           userID,
			TokenID:          tokenID,
			TokenType:        string(tokenType),
			Revoked:          true,
			RevokedAt:        now,
			RevocationReason: reason,
			ExpiresAt:        expiresAt,
		}).Error

		if err != nil {
			return autherrors.WrapAuthError(err, autherrors.ErrRevocationStoreFailed, "failed to create revocation record")
		}

		return nil
	})
}

func ensureAuthTokenSchemaCompatibility(db *gorm.DB, tableName string) error {
	if db == nil {
		return nil
	}

	columnTypes, err := authTokenColumnTypes(db, tableName)
	if err != nil {
		return err
	}

	mismatch := authTokenSchemaMismatch(columnTypes)
	if !mismatch {
		return nil
	}

	rowCount, err := authTokenTableCount(db, tableName)
	if err != nil {
		return err
	}
	if rowCount == 0 {
		if err := authTokenLockTable(db, tableName); err != nil {
			return err
		}
		// Recheck after the write lock so a concurrent insert cannot be dropped.
		rowCount, err = authTokenTableCount(db, tableName)
		if err != nil {
			return err
		}
		if rowCount == 0 {
			return authTokenDropAndRecreate(db, tableName)
		}
	}

	if dialect := authTokenDialectName(db); dialect != "postgres" {
		return fmt.Errorf("auth_token schema is incompatible with Desired on %s and the table is not empty (rows=%d): manual migration required", dialect, rowCount)
	}

	quotedTable := fmt.Sprintf("\"%s\"", tableName)
	byName := columnTypesByName(columnTypes)

	if col, ok := byName["id"]; ok && authTokenIDNeedsTypeRepair(col.DatabaseTypeName()) {
		if err := authTokenExecSQL(db, fmt.Sprintf("ALTER TABLE %s ALTER COLUMN id DROP DEFAULT", quotedTable)); err != nil {
			return err
		}
		if err := authTokenExecSQL(db, fmt.Sprintf("ALTER TABLE %s ALTER COLUMN id TYPE char(20) USING id::text", quotedTable)); err != nil {
			return err
		}
	}
	if col, ok := byName["user_id"]; ok && authTokenIDNeedsTypeRepair(col.DatabaseTypeName()) {
		if err := authTokenExecSQL(db, fmt.Sprintf("ALTER TABLE %s ALTER COLUMN user_id DROP DEFAULT", quotedTable)); err != nil {
			return err
		}
		if err := authTokenExecSQL(db, fmt.Sprintf("ALTER TABLE %s ALTER COLUMN user_id TYPE char(20) USING user_id::text", quotedTable)); err != nil {
			return err
		}
	}
	for _, name := range []string{"token_id", "token_type", "expires_at"} {
		col, ok := byName[name]
		if !ok {
			continue
		}
		nullable, ok := col.Nullable()
		if !ok || !nullable {
			continue
		}
		nulls, err := authTokenNullCount(db, tableName, name)
		if err != nil {
			return err
		}
		if nulls > 0 {
			return fmt.Errorf("auth_token.%s is nullable with %d NULL row(s); cannot tighten to NOT NULL automatically", name, nulls)
		}
		if err := authTokenExecSQL(db, fmt.Sprintf("ALTER TABLE %s ALTER COLUMN %s SET NOT NULL", quotedTable, name)); err != nil {
			return err
		}
	}

	repaired, err := authTokenColumnTypes(db, tableName)
	if err != nil {
		return err
	}
	if authTokenSchemaMismatch(repaired) {
		return fmt.Errorf("auth_token schema remains incompatible with Desired after postgres repair")
	}
	return nil
}

// Production defaults for auth_token compatibility helpers. Package vars below
// point here so tests can override dialect-specific branches without a live
// postgres server while still covering these bodies.
func defaultAuthTokenDialectName(db *gorm.DB) string {
	return db.Dialector.Name()
}

func defaultAuthTokenColumnTypes(db *gorm.DB, table string) ([]gorm.ColumnType, error) {
	return db.Migrator().ColumnTypes(table)
}

func defaultAuthTokenTableCount(db *gorm.DB, table string) (int64, error) {
	var n int64
	err := db.Table(table).Count(&n).Error
	return n, err
}

func defaultAuthTokenNullCount(db *gorm.DB, table, column string) (int64, error) {
	var n int64
	err := db.Table(table).Where(column + " IS NULL").Count(&n).Error
	return n, err
}

func defaultAuthTokenDropAndRecreate(db *gorm.DB, tableName string) error {
	if err := db.Migrator().DropTable(tableName); err != nil {
		return err
	}
	return db.AutoMigrate(&revokedTokenRecord{})
}

func defaultAuthTokenExecSQL(db *gorm.DB, sql string) error {
	return db.Exec(sql).Error
}

func defaultAuthTokenLockTable(db *gorm.DB, tableName string) error {
	if db == nil {
		return nil
	}
	switch authTokenDialectName(db) {
	case "postgres", "postgresql":
		return authTokenExecSQL(db, fmt.Sprintf(`LOCK TABLE "%s" IN ACCESS EXCLUSIVE MODE`, tableName))
	default:
		// A no-op UPDATE still takes a write lock on SQLite and similar engines.
		return authTokenExecSQL(db, fmt.Sprintf("UPDATE %s SET id = id WHERE 0", tableName))
	}
}

var (
	authTokenDialectName           = defaultAuthTokenDialectName
	authTokenColumnTypes           = defaultAuthTokenColumnTypes
	authTokenTableCount            = defaultAuthTokenTableCount
	authTokenNullCount             = defaultAuthTokenNullCount
	authTokenDropAndRecreate       = defaultAuthTokenDropAndRecreate
	authTokenExecSQL               = defaultAuthTokenExecSQL
	authTokenLockTable             = defaultAuthTokenLockTable
	authTokenPostgresUniqueColumns = defaultAuthTokenPostgresUniqueColumns
)

func columnTypesByName(columnTypes []gorm.ColumnType) map[string]gorm.ColumnType {
	byName := make(map[string]gorm.ColumnType, len(columnTypes))
	for _, col := range columnTypes {
		byName[strings.ToLower(col.Name())] = col
	}
	return byName
}

// authTokenSchemaMismatch reports whether live auth_token columns diverge from
// revokedTokenRecord / auth.Token Desired in ways that produce guarded alters.
func authTokenSchemaMismatch(columnTypes []gorm.ColumnType) bool {
	byName := columnTypesByName(columnTypes)
	for _, name := range []string{"id", "user_id"} {
		col, ok := byName[name]
		if !ok {
			continue
		}
		if authTokenIDNeedsTypeRepair(col.DatabaseTypeName()) {
			return true
		}
	}
	for _, name := range []string{"token_id", "token_type", "expires_at"} {
		col, ok := byName[name]
		if !ok {
			continue
		}
		if nullable, ok := col.Nullable(); ok && nullable {
			return true
		}
	}
	return false
}

// authTokenIDNeedsTypeRepair reports id/user_id types that are not Desired char.
func authTokenIDNeedsTypeRepair(raw string) bool {
	if isVarcharDBType(raw) {
		return true
	}
	return isIntegerLikeDBType(raw)
}

func isIntegerLikeDBType(raw string) bool {
	dbType := strings.ToLower(strings.TrimSpace(raw))
	if dbType == "" {
		return false
	}
	if i := strings.IndexByte(dbType, '('); i >= 0 {
		dbType = strings.TrimSpace(dbType[:i])
	}
	switch dbType {
	case "int", "integer", "int2", "int4", "int8", "smallint", "bigint",
		"serial", "bigserial", "smallserial", "numeric", "decimal":
		return true
	default:
		return false
	}
}

func isVarcharDBType(raw string) bool {
	dbType := strings.ToLower(strings.TrimSpace(raw))
	if dbType == "" {
		return false
	}
	if strings.HasPrefix(dbType, "character varying") || strings.Contains(dbType, "character varying") {
		return true
	}
	// Strip length: varchar(20) → varchar. Avoid matching "char" inside "varchar".
	base := dbType
	if i := strings.IndexByte(base, '('); i >= 0 {
		base = strings.TrimSpace(base[:i])
	}
	return base == "varchar"
}

func (s *DatabaseStore) RevokeAllUserTokens(ctx context.Context, userID string, exceptTokenID string, reason string) (int, error) {
	if !revocation.IsValidUserID(userID) {
		return 0, autherrors.NewAuthError(autherrors.ErrInvalidUserID, "user ID cannot be empty")
	}
	if ctx == nil {
		ctx = s.ctx
	}

	// Use the default revocation reason when none is provided.
	if reason == "" {
		reason = "bulk revocation"
	}

	var count int64
	err := s.withDB(ctx, func(db *gorm.DB) error {
		var query string
		var result *gorm.DB
		now := time.Now()

		// Build the query conditions.
		if exceptTokenID == "" {
			query = fmt.Sprintf(`
                UPDATE %s 
                SET revoked = true, revoked_at = ?, revocation_reason = ? 
                WHERE user_id = ? AND revoked = false
            `, s.tableName)
			result = db.Exec(query, now, reason, userID)
		} else {
			query = fmt.Sprintf(`
                UPDATE %s 
                SET revoked = true, revoked_at = ?, revocation_reason = ? 
                WHERE user_id = ? AND token_id != ? AND revoked = false
            `, s.tableName)
			result = db.Exec(query, now, reason, userID, exceptTokenID)
		}

		if result.Error != nil {
			return autherrors.WrapAuthError(result.Error, autherrors.ErrRevocationStoreFailed, "failed to revoke user tokens")
		}

		count = result.RowsAffected
		return nil
	})

	if err != nil {
		return 0, err
	}

	return int(count), nil
}

// CleanExpired marks expired token records as revoked.
func (s *DatabaseStore) CleanExpired(ctx context.Context) (int, error) {
	var count int64
	if ctx == nil {
		ctx = s.ctx
	}

	err := s.withDB(ctx, func(db *gorm.DB) error {
		// Mark expired tokens that are not yet flagged as revoked.
		query := fmt.Sprintf(`
            UPDATE %s 
            SET revoked = true, revoked_at = ?, revocation_reason = ? 
            WHERE expires_at < ? AND revoked = false
        `, s.tableName)

		result := db.Exec(query, time.Now(), "token expired", time.Now())
		if result.Error != nil {
			return autherrors.WrapAuthError(result.Error, autherrors.ErrTokenCleanupFailed, "failed to clean expired tokens")
		}

		count = result.RowsAffected
		return nil
	})

	if err != nil {
		return 0, err
	}

	return int(count), nil
}

// Close closes the store and releases its resources.
func (s *DatabaseStore) Close() error {
	s.cancel() // Stop the background cleanup task.
	return nil
}

// backgroundCleanup periodically cleans expired records.
func (s *DatabaseStore) backgroundCleanup() {
	ticker := time.NewTicker(databaseRevocationCleanupInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			if _, err := s.CleanExpired(s.ctx); err != nil {
				// Logging could be added here, but cleanup should keep running.
				// log.Printf("failed to clean expired tokens from database store: %v", err)
			}
		case <-s.ctx.Done():
			return
		}
	}
}
