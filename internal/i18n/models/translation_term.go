// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package models

import (
	"database/sql"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
	gormmigrator "gorm.io/gorm/migrator"
)

var translationTermUniqueColumns = []string{"module", "lang", "scope", "src", "kind"}

var translationTermGetIndexes = defaultTranslationTermGetIndexes

func defaultTranslationTermGetIndexes(db *gorm.DB, tableName string) ([]gorm.Index, error) {
	if db == nil {
		return nil, fmt.Errorf("database is nil")
	}
	if db.Config != nil && db.Dialector != nil {
		switch strings.ToLower(strings.TrimSpace(db.Dialector.Name())) {
		case "sqlite":
			// GORM SQLite GetIndexes skips UNIQUE constraints (origin "u") and fails
			// when PRAGMA index_info returns a NULL expression-column name.
			return sqliteTranslationTermGetIndexes(db, tableName)
		case "postgres", "postgresql":
			// GORM Postgres GetIndexes omits constraint-backed unique indexes.
			return postgresTranslationTermGetIndexes(db, tableName)
		}
	}
	if db.Config == nil || db.Dialector == nil {
		return nil, fmt.Errorf("database is nil")
	}
	return db.Migrator().GetIndexes(tableName)
}

var (
	translationTermSQLiteIndexListScan = func(db *gorm.DB, table string, dest any) error {
		return db.Raw(`SELECT name, "unique" AS "unique", origin, partial FROM pragma_index_list(?)`, table).Scan(dest).Error
	}
	translationTermSQLiteIndexInfoScan = func(db *gorm.DB, indexName string, dest any) error {
		return db.Raw(`SELECT name FROM pragma_index_info(?)`, indexName).Scan(dest).Error
	}
	translationTermPostgresIndexScan = func(db *gorm.DB, table string, dest any) error {
		// Include constraint-backed UNIQUE/PK indexes. Keep expression key columns
		// as empty names so a five-column match cannot ignore an extra expression.
		const query = `
SELECT
	ci.relname AS index_name,
	i.indisunique AS is_unique,
	i.indisprimary AS is_primary,
	i.indpred IS NOT NULL AS is_partial,
	a.attname AS column_name,
	k.ord AS column_ord
FROM pg_index i
	JOIN pg_class ct ON ct.oid = i.indrelid
	JOIN pg_class ci ON ci.oid = i.indexrelid
	JOIN pg_namespace n ON n.oid = ct.relnamespace
	JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
	LEFT JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = k.attnum AND a.attnum > 0 AND NOT a.attisdropped
WHERE ct.relkind = 'r'
	AND i.indisvalid
	AND ct.relname = ?
	AND n.nspname = current_schema()
	AND k.ord <= i.indnkeyatts
ORDER BY ci.relname, k.ord`
		return db.Raw(query, table).Scan(dest).Error
	}
)

type translationTermSQLiteIndexListRow struct {
	Name    sql.NullString `gorm:"column:name"`
	Unique  bool           `gorm:"column:unique"`
	Origin  string         `gorm:"column:origin"`
	Partial bool           `gorm:"column:partial"`
}

type translationTermPostgresIndexRow struct {
	IndexName  string         `gorm:"column:index_name"`
	IsUnique   bool           `gorm:"column:is_unique"`
	IsPrimary  bool           `gorm:"column:is_primary"`
	IsPartial  bool           `gorm:"column:is_partial"`
	ColumnName sql.NullString `gorm:"column:column_name"`
	ColumnOrd  int            `gorm:"column:column_ord"`
}

func sqliteTranslationTermGetIndexes(db *gorm.DB, table string) ([]gorm.Index, error) {
	var list []translationTermSQLiteIndexListRow
	if err := translationTermSQLiteIndexListScan(db, table, &list); err != nil {
		return nil, err
	}
	out := make([]gorm.Index, 0, len(list))
	for _, row := range list {
		name := strings.TrimSpace(row.Name.String)
		if !row.Name.Valid || name == "" {
			continue
		}
		var colRows []sql.NullString
		if err := translationTermSQLiteIndexInfoScan(db, name, &colRows); err != nil {
			return nil, err
		}
		cols := make([]string, 0, len(colRows))
		for _, col := range colRows {
			if !col.Valid {
				// Keep expression columns so they cannot be dropped into a false five-column match.
				cols = append(cols, "")
				continue
			}
			cols = append(cols, strings.TrimSpace(col.String))
		}
		origin := strings.ToLower(strings.TrimSpace(row.Origin))
		unique := row.Unique || origin == "u" || origin == "pk"
		option := ""
		if row.Partial {
			option = "partial"
		}
		out = append(out, &gormmigrator.Index{
			TableName:       table,
			NameValue:       name,
			ColumnList:      cols,
			PrimaryKeyValue: sql.NullBool{Bool: origin == "pk", Valid: true},
			UniqueValue:     sql.NullBool{Bool: unique, Valid: true},
			OptionValue:     option,
		})
	}
	return out, nil
}

func postgresTranslationTermGetIndexes(db *gorm.DB, table string) ([]gorm.Index, error) {
	table = strings.TrimSpace(table)
	if table == "" {
		return nil, nil
	}
	var rows []translationTermPostgresIndexRow
	if err := translationTermPostgresIndexScan(db, table, &rows); err != nil {
		return nil, err
	}
	type agg struct {
		unique  bool
		primary bool
		partial bool
		cols    []string
	}
	order := make([]string, 0)
	byName := map[string]*agg{}
	for _, row := range rows {
		name := strings.TrimSpace(row.IndexName)
		if name == "" {
			continue
		}
		a := byName[name]
		if a == nil {
			a = &agg{unique: row.IsUnique, primary: row.IsPrimary, partial: row.IsPartial}
			byName[name] = a
			order = append(order, name)
		} else {
			a.unique = a.unique || row.IsUnique
			a.primary = a.primary || row.IsPrimary
			a.partial = a.partial || row.IsPartial
		}
		col := ""
		if row.ColumnName.Valid {
			col = strings.TrimSpace(row.ColumnName.String)
		}
		a.cols = append(a.cols, col)
	}
	out := make([]gorm.Index, 0, len(order))
	for _, name := range order {
		a := byName[name]
		option := ""
		if a.partial {
			option = "partial"
		}
		out = append(out, &gormmigrator.Index{
			TableName:       table,
			NameValue:       name,
			ColumnList:      append([]string(nil), a.cols...),
			PrimaryKeyValue: sql.NullBool{Bool: a.primary, Valid: true},
			UniqueValue:     sql.NullBool{Bool: a.unique || a.primary, Valid: true},
			OptionValue:     option,
		})
	}
	return out, nil
}

const (
	// KindLiteral is the default term kind (source literal; ≠ programming type).
	KindLiteral = "literal"

	// SourcePackaged is set when the term comes from module PO import.
	SourcePackaged = "packaged"
	// SourceOverride is set when the term Value was edited online (standard List/Form).
	SourceOverride = "override"

	coreApplication = "core"

	// TranslationTermUniqueIndexLogicalName is the model uniqueIndex token.
	// SchemaPlan rewrites it to TranslationTermUniqueIndexName(table).
	TranslationTermUniqueIndexLogicalName = "uq_translation_term_key"
)

// NormalizeKind returns a known kind or KindLiteral when empty/unknown-blank.
func NormalizeKind(kind string) string {
	kind = strings.TrimSpace(kind)
	if kind == "" {
		return KindLiteral
	}
	return kind
}

// TranslationTerm is the per-application terminology storage row.
// Physical table name is {application}_translation_term (see TranslationTermTableName).
// The application module schema owns create/add-column; Go maps existing rows and does DML.
type TranslationTerm struct {
	meta.BaseModel `gorm:"embedded"`

	Application string `gorm:"column:application;type:varchar(255);not null;index"`
	Module      string `gorm:"column:module;type:varchar(255);not null;index"`
	Lang        string `gorm:"column:lang;type:varchar(32);not null;index"`
	Scope       string `gorm:"column:scope;type:varchar(512);not null;index"`
	Src         string `gorm:"column:src;type:text;not null"`
	Value       string `gorm:"column:value;type:text"`
	Kind        string `gorm:"column:kind;type:varchar(64);not null;default:literal;index"`
	Source      string `gorm:"column:source;type:varchar(32);not null;default:packaged"`
	Comments    string `gorm:"column:comments;type:text"`
}

// ValidApplicationIdentifier reports whether application is safe to use in
// physical table/index names interpolated into DDL (alnum + underscore).
func ValidApplicationIdentifier(application string) bool {
	application = strings.TrimSpace(application)
	if application == "" {
		return false
	}
	for _, r := range application {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '_':
		default:
			return false
		}
	}
	return true
}

// TranslationTermTableName returns {application}_translation_term.
func TranslationTermTableName(application string) string {
	return strings.TrimSpace(application) + "_translation_term"
}

// IsTranslationTermTable reports whether table is a per-application terminology table.
func IsTranslationTermTable(table string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(table)), "_translation_term")
}

// TranslationTermUniqueIndexName returns the physical unique index for table.
func TranslationTermUniqueIndexName(tableName string) string {
	return "uq_" + tableName + "_key"
}

// MigrateTranslationTermTable AutoMigrates {application}_translation_term and
// ensures the unique index. Test fixtures use this helper; production import
// and lifecycle terminology must not call it.
func MigrateTranslationTermTable(runtimeScope scope.Scope, application string) error {
	application = strings.TrimSpace(application)
	if application == "" {
		return nil
	}
	if !ValidApplicationIdentifier(application) {
		return fmt.Errorf("invalid application name: %q", application)
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return nil
	}

	tableName := TranslationTermTableName(application)
	db := runtimeScope.Session().Table(tableName)
	if err := db.AutoMigrate(&TranslationTerm{}); err != nil {
		return fmt.Errorf("migrate %s: %w", tableName, err)
	}
	if err := EnsureTranslationTermUniqueIndex(runtimeScope.Session().DB, tableName); err != nil {
		return fmt.Errorf("migrate %s unique index: %w", tableName, err)
	}
	return nil
}

// RequireTranslationTermTable fails when the terminology table or unique key is missing.
// Callers must complete the application module schema first; this check never issues DDL.
func RequireTranslationTermTable(runtimeScope scope.Scope, application string) error {
	application = strings.TrimSpace(application)
	if application == "" {
		return nil
	}
	if !ValidApplicationIdentifier(application) {
		return fmt.Errorf("invalid application name: %q", application)
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return fmt.Errorf("import po: missing runtime session")
	}
	tableName := TranslationTermTableName(application)
	migrator := runtimeScope.Session().Migrator()
	if !migrator.HasTable(tableName) {
		return fmt.Errorf("%s is missing; complete the %s module schema first", tableName, application)
	}
	ok, err := translationTermUniqueIndexPresent(runtimeScope.Session().DB, tableName)
	if err != nil {
		return fmt.Errorf("inspect %s unique index: %w", tableName, err)
	}
	if !ok {
		return fmt.Errorf("%s unique index on (module, lang, scope, src, kind) is missing; complete the %s module schema first", tableName, application)
	}
	return nil
}

// EnsureTranslationTermUniqueIndex creates uq_{table}_key when absent.
// Schema migrate and test fixtures use this; packaged import must only check.
func EnsureTranslationTermUniqueIndex(db *gorm.DB, tableName string) error {
	if db == nil {
		return fmt.Errorf("database is nil")
	}
	tableName = strings.TrimSpace(tableName)
	if tableName == "" {
		return nil
	}
	indexName := TranslationTermUniqueIndexName(tableName)
	ok, err := translationTermUniqueIndexPresent(db, tableName)
	if err != nil {
		return err
	}
	if ok {
		return nil
	}
	sql := createUniqueIndexSQL(db.Dialector.Name(), tableName, indexName)
	return db.Exec(sql).Error
}

func translationTermUniqueIndexPresent(db *gorm.DB, tableName string) (bool, error) {
	if db == nil {
		return false, fmt.Errorf("database is nil")
	}
	indexes, err := translationTermGetIndexes(db, tableName)
	if err != nil {
		return false, err
	}
	for _, idx := range indexes {
		if idx == nil {
			continue
		}
		unique, ok := idx.Unique()
		if !ok || !unique {
			continue
		}
		if !uniqueIndexColumnsMatch(idx.Columns(), translationTermUniqueColumns) {
			continue
		}
		partial, err := translationTermIndexIsPartial(db, tableName, idx.Name(), idx.Option())
		if err != nil {
			return false, err
		}
		if partial {
			continue
		}
		return true, nil
	}
	return false, nil
}

func translationTermIndexIsPartial(db *gorm.DB, tableName, indexName, option string) (bool, error) {
	if translationTermIndexOptionIsPartial(option) {
		return true, nil
	}
	if db == nil || db.Config == nil || db.Dialector == nil {
		return false, nil
	}
	tableName = strings.TrimSpace(tableName)
	indexName = strings.TrimSpace(indexName)
	if tableName == "" || indexName == "" {
		return false, nil
	}
	switch strings.ToLower(strings.TrimSpace(db.Dialector.Name())) {
	case "sqlite":
		var partial bool
		err := db.Raw(`SELECT partial FROM pragma_index_list(?) WHERE name = ?`, tableName, indexName).Scan(&partial).Error
		return partial, err
	case "postgres", "postgresql":
		var partial bool
		err := db.Raw(`
SELECT i.indpred IS NOT NULL
FROM pg_index i
JOIN pg_class idx ON idx.oid = i.indexrelid
JOIN pg_class tbl ON tbl.oid = i.indrelid
JOIN pg_namespace n ON n.oid = tbl.relnamespace
WHERE tbl.relname = ? AND idx.relname = ? AND n.nspname = current_schema()`, tableName, indexName).Scan(&partial).Error
		return partial, err
	default:
		return false, nil
	}
}

func translationTermIndexOptionIsPartial(option string) bool {
	opt := strings.ToUpper(strings.TrimSpace(option))
	return opt == "PARTIAL" || strings.HasPrefix(opt, "WHERE ") || strings.Contains(opt, " WHERE ")
}

func uniqueIndexColumnsMatch(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range want {
		if !strings.EqualFold(strings.TrimSpace(got[i]), want[i]) {
			return false
		}
	}
	return true
}

func createUniqueIndexSQL(dialect, tableName, indexName string) string {
	cols := "module, lang, scope, src, kind"
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "postgres":
		return fmt.Sprintf(`CREATE UNIQUE INDEX "%s" ON "%s" (%s)`, indexName, tableName, cols)
	case "mysql":
		mysqlCols := "module(64), lang, scope(255), src(255), kind"
		return fmt.Sprintf("CREATE UNIQUE INDEX `%s` ON `%s` (%s)", indexName, tableName, mysqlCols)
	default: // sqlite and others
		return fmt.Sprintf("CREATE UNIQUE INDEX `%s` ON `%s` (%s)", indexName, tableName, cols)
	}
}
