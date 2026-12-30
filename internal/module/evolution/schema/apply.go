// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"fmt"
	"reflect"
	"strings"
	"unicode"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/ettle/strcase"
	"gorm.io/gorm"
)

// Overridable for tests that need to force post-AddColumn index failures.
var ensureIndexesForColumnFn = ensureIndexesForColumn

// Overridable so tests can force terminology unique-index ensure failures.
var ensureTranslationTermUniqueIndexFn = func(db *gorm.DB, table string) error {
	return i18nmodels.EnsureTranslationTermUniqueIndex(db, table)
}

// Overridable so tests can force DropIndex failures without a broken migrator.
var dropIndexFn = func(db *gorm.DB, table, indexName, dialect string) error {
	return helperExec(db, dropIndexSQL(dialect, table, indexName))
}

// columnNeedsIndex reports whether ensureIndexesForColumn should run for col.
func columnNeedsIndex(col ColumnSpec) bool {
	return col.Indexed || col.Unique || col.UniqueIndex || len(col.UniqueIndexNames) > 0
}

// applyPlan executes Auto ops only (caller must Validate first).
func applyPlan(runtimeScope scope.Scope, dialect string, plan SchemaPlan) error {
	if runtimeScope == nil || runtimeScope.Session() == nil || runtimeScope.Session().DB == nil {
		return fmt.Errorf("runtime scope is nil")
	}
	db := runtimeScope.Session()
	if db.Config == nil {
		return fmt.Errorf("runtime scope session config is nil")
	}
	for _, op := range plan.Ops {
		if op.Safety != SafetyAuto {
			continue
		}
		switch op.Kind {
		case OpCreateTable, OpCreateJoinTable:
			cols := op.Columns
			if dialect == "mysql" && i18nmodels.IsTranslationTermTable(op.Table) {
				cols = withoutTranslationTermUniqueIndexTags(op.Table, op.Columns)
			}
			inst, err := structForCreateTable(op.Table, cols, dialect)
			if err != nil {
				return fmt.Errorf("build %s struct %s: %w", op.Kind, op.Table, err)
			}
			if err := db.Table(op.Table).Migrator().CreateTable(inst); err != nil {
				return fmt.Errorf("%s %s: %w", op.Kind, op.Table, err)
			}
			if i18nmodels.IsTranslationTermTable(op.Table) {
				if err := ensureTranslationTermUniqueIndexFn(db.DB, op.Table); err != nil {
					return fmt.Errorf("ensure %s unique index: %w", op.Table, err)
				}
			}
			if op.Kind == OpCreateJoinTable {
				for _, col := range op.Columns {
					if !columnNeedsIndex(col) {
						continue
					}
					if err := ensureIndexesForColumnFn(db.DB, op.Table, col, dialect); err != nil {
						return fmt.Errorf("ensure join table index %s.%s: %w", op.Table, col.Name, err)
					}
				}
			}
		case OpAddColumn:
			if op.Column == nil {
				return fmt.Errorf("add_column missing column for table %s", op.Table)
			}
			inst, err := structForAddColumn(op.Table, *op.Column, dialect)
			if err != nil {
				return fmt.Errorf("build add_column struct %s.%s: %w", op.Table, op.Column.Name, err)
			}
			fieldName := exportIdent(op.Column.FieldName)
			if err := db.Table(op.Table).Migrator().AddColumn(inst, fieldName); err != nil {
				return fmt.Errorf("add column %s.%s: %w", op.Table, op.Column.Name, err)
			}
			// Indexes are applied via separate OpAddIndex ops (with populated-table safety).
		case OpAlterColumn:
			if op.Column == nil {
				return fmt.Errorf("alter_column missing column for table %s", op.Table)
			}
			if !strings.Contains(strings.ToLower(op.Detail), "widen size") {
				return fmt.Errorf("alter_column %s.%s is not an auto widen (%s)", op.Table, op.Column.Name, op.Detail)
			}
			if err := applyAlterColumnWiden(db.DB, op.Table, *op.Column, dialect); err != nil {
				return fmt.Errorf("alter column %s.%s: %w", op.Table, op.Column.Name, err)
			}
		case OpAddIndex:
			if op.Column == nil {
				return fmt.Errorf("add_index missing column for table %s", op.Table)
			}
			col := *op.Column
			// Ordinary per-column indexes must not create the composite terminology
			// key; that unique is applied by its own deferred OpAddIndex.
			if i18nmodels.IsTranslationTermTable(op.Table) &&
				!strings.EqualFold(strings.TrimSpace(op.IndexName), i18nmodels.TranslationTermUniqueIndexName(op.Table)) {
				col = stripTranslationTermUniqueIndex(op.Table, col)
			}
			if err := ensureIndexesForColumnFn(db.DB, op.Table, col, dialect); err != nil {
				return fmt.Errorf("add index on %s.%s: %w", op.Table, op.Column.Name, err)
			}
		case OpEnsureCheck:
			expr := strings.TrimSpace(op.CheckExpr)
			name := strings.TrimSpace(op.CheckName)
			if expr == "" || name == "" {
				return fmt.Errorf("ensure_check missing name/expr for table %s", op.Table)
			}
			// Only rewrite the chk_ constraint prefix; table/column names may contain "chk_".
			if strings.HasPrefix(name, "chk_") {
				legacy := "ck_" + strings.TrimPrefix(name, "chk_")
				_ = dropCheckConstraintBestEffort(db.DB, dialect, op.Table, legacy)
			}
			if err := ensureCheckConstraint(db.DB, dialect, op.Table, name, expr); err != nil {
				return fmt.Errorf("ensure check %s on %s: %w", name, op.Table, err)
			}
		case OpRenameColumn:
			if op.Column == nil {
				return fmt.Errorf("rename_column missing column for table %s", op.Table)
			}
			fromName := strings.TrimSpace(op.FromName)
			if fromName == "" {
				return fmt.Errorf("rename_column missing from name for table %s", op.Table)
			}
			if err := renameColumn(db.DB, op.Table, fromName, *op.Column, dialect); err != nil {
				return fmt.Errorf("rename column %s.%s → %s: %w", op.Table, fromName, op.Column.Name, err)
			}
		default:
			// Never apply drop/manual here.
		}
	}
	return nil
}

// applyAlterColumnWiden applies Auto varchar/char size increases.
// PostgreSQL uses ALTER COLUMN TYPE so a size-only GORM field cannot DROP NOT NULL
// or DEFAULT. Other dialects use GORM AlterColumn with a size-only payload, except
// MySQL/SQL Server where MODIFY COLUMN rewrites the whole definition.
func applyAlterColumnWiden(db *gorm.DB, table string, col ColumnSpec, dialect string) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	if isPostgresDialect(dialect) {
		return applyPostgresWidenSize(db, table, col)
	}
	sizeOnly := widenColumnSpec(col, dialect)
	inst, err := structForAddColumn(table, sizeOnly, dialect)
	if err != nil {
		return err
	}
	fieldName := exportIdent(col.FieldName)
	if err := db.Table(table).Migrator().AlterColumn(inst, fieldName); err != nil {
		return err
	}
	return nil
}

func isPostgresDialect(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "postgres", "postgresql":
		return true
	default:
		return false
	}
}

// applyPostgresWidenSize changes varchar/char length only. PostgreSQL TYPE keeps
// the live NOT NULL and DEFAULT clauses.
func applyPostgresWidenSize(db *gorm.DB, table string, col ColumnSpec) error {
	sql, err := postgresWidenColumnSQL(table, col)
	if err != nil {
		return err
	}
	return helperExec(db, sql)
}

func postgresWidenColumnSQL(table string, col ColumnSpec) (string, error) {
	table = strings.TrimSpace(table)
	name := strings.TrimSpace(col.Name)
	if table == "" || name == "" {
		return "", fmt.Errorf("widen requires table and column names")
	}
	if col.Size == nil || *col.Size <= 0 {
		return "", fmt.Errorf("widen %s.%s requires a positive size", table, name)
	}
	typeTag := buildColumnTypeTagFromSpec("postgres", col)
	sqlType := strings.TrimPrefix(typeTag, "type:")
	if sqlType == "" || sqlType == typeTag || !validPostgresWidenType(sqlType) {
		return "", fmt.Errorf("widen %s.%s has unsupported type %q", table, name, col.PhysicalType)
	}
	qTable := quoteIdent("postgres", table)
	qCol := quoteIdent("postgres", name)
	return fmt.Sprintf("ALTER TABLE %s ALTER COLUMN %s TYPE %s USING %s::%s", qTable, qCol, sqlType, qCol, sqlType), nil
}

func validPostgresWidenType(sqlType string) bool {
	for _, prefix := range []string{"varchar(", "char("} {
		if !strings.HasPrefix(sqlType, prefix) || !strings.HasSuffix(sqlType, ")") {
			continue
		}
		size := sqlType[len(prefix) : len(sqlType)-1]
		if size == "" {
			return false
		}
		for _, ch := range size {
			if ch < '0' || ch > '9' {
				return false
			}
		}
		return size != "0"
	}
	return false
}

func renameColumn(db *gorm.DB, table, fromCol string, to ColumnSpec, dialect string) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	fromCol = strings.TrimSpace(fromCol)
	if fromCol == "" || strings.TrimSpace(to.Name) == "" {
		return fmt.Errorf("rename requires from and to column names")
	}
	if strings.TrimSpace(to.FieldName) == "" {
		to.FieldName = to.Name
	}
	inst, err := structForAddColumn(table, to, dialect)
	if err != nil {
		return fmt.Errorf("build rename struct %s.%s: %w", table, to.Name, err)
	}
	toField := exportIdent(to.FieldName)
	if err := db.Table(table).Migrator().RenameColumn(inst, fromCol, toField); err != nil {
		return err
	}
	return nil
}

// widenColumnSpec builds the AlterColumn payload. MySQL/SQL Server MODIFY COLUMN
// rewrites the full definition, so nullability/default must be preserved there.
func widenColumnSpec(col ColumnSpec, dialect string) ColumnSpec {
	sizeOnly := ColumnSpec{
		Name:         col.Name,
		FieldName:    col.FieldName,
		PhysicalType: col.PhysicalType,
		Size:         col.Size,
	}
	if dialect == "mysql" || dialect == "sqlserver" {
		sizeOnly.NotNull = col.NotNull
		sizeOnly.Default = col.Default
	}
	return sizeOnly
}

// ensureIndexesForDesired creates missing ordinary/unique indexes for desired columns.
// CreateTable already creates indexes from tags; this covers AddColumn and existing columns.
func ensureIndexesForDesired(db *gorm.DB, desired DesiredSchema, dialect string) error {
	if db == nil {
		return nil
	}
	for table, cols := range desired.Tables {
		for _, col := range cols {
			if err := ensureIndexesForColumn(db, table, col, dialect); err != nil {
				return err
			}
		}
	}
	return nil
}

func withoutTranslationTermUniqueIndexTags(table string, cols []ColumnSpec) []ColumnSpec {
	out := make([]ColumnSpec, len(cols))
	copy(out, cols)
	for i := range out {
		out[i] = stripTranslationTermUniqueIndex(table, out[i])
	}
	return out
}

func columnHasTranslationTermUnique(table string, col ColumnSpec) bool {
	if !i18nmodels.IsTranslationTermTable(table) {
		return false
	}
	physical := i18nmodels.TranslationTermUniqueIndexName(table)
	for _, name := range col.UniqueIndexNames {
		if strings.EqualFold(name, physical) || strings.EqualFold(name, i18nmodels.TranslationTermUniqueIndexLogicalName) {
			return true
		}
	}
	return false
}

func stripTranslationTermUniqueIndex(table string, col ColumnSpec) ColumnSpec {
	physical := i18nmodels.TranslationTermUniqueIndexName(table)
	kept := make([]string, 0, len(col.UniqueIndexNames))
	matched := false
	for _, name := range col.UniqueIndexNames {
		if strings.EqualFold(name, physical) || strings.EqualFold(name, i18nmodels.TranslationTermUniqueIndexLogicalName) {
			matched = true
			continue
		}
		kept = append(kept, name)
	}
	if !matched {
		return col
	}
	col.UniqueIndexNames = kept
	if len(kept) == 0 {
		col.UniqueIndex = false
	}
	return col
}

func ensureIndexesForColumn(db *gorm.DB, table string, col ColumnSpec, dialect string) error {
	if db == nil {
		return nil
	}
	if columnHasTranslationTermUnique(table, col) {
		if err := ensureTranslationTermUniqueIndexFn(db, table); err != nil {
			return err
		}
		col = stripTranslationTermUniqueIndex(table, col)
		if !col.Indexed && !col.UniqueIndex && !col.Unique {
			return nil
		}
	}
	if col.Trigram || strings.EqualFold(col.IndexName, translatedTrigramIndexKind) {
		return nil
	}
	if !col.Indexed && !col.UniqueIndex && !col.Unique {
		return nil
	}
	col = indexPlanColumn(col)
	inst, err := structForAddColumn(table, col, dialect)
	if err != nil {
		return fmt.Errorf("build index struct %s.%s: %w", table, col.Name, err)
	}
	mig := db.Table(table).Migrator()
	for _, cand := range indexLookupCandidates(col) {
		if mig.HasIndex(inst, cand.Name) {
			if !cand.Unique {
				continue
			}
			// cand.Name may be a field export (Code) while the live index uses idx_table_col.
			liveName, unique, found, err := liveIndexUniqueInfo(db, table, cand.Name, col.Name)
			if err != nil {
				return err
			}
			if found && unique {
				continue
			}
			if found && !unique {
				// Drop by physical live name with dialect SQL. GORM postgres DropIndex
				// emits CURRENT_SCHEMA placeholders that some servers reject (SQLSTATE 42601).
				// Do not fall back to cand.Name (field export): that name usually does not
				// exist as a live index and must not be guessed for DROP INDEX.
				if liveName == "" {
					return fmt.Errorf("cannot drop non-unique index on %s.%s: live index name is empty", table, col.Name)
				}
				if err := dropIndexFn(db, table, liveName, dialect); err != nil {
					return fmt.Errorf("drop non-unique index %s on %s.%s: %w", liveName, table, col.Name, err)
				}
			}
			if !found {
				// HasIndex via schema tags but GetIndexes has no listable match.
				// SQLite hides unique-constraint indexes (origin "u"); only that case
				// is safe to treat as satisfied. Other dialects must not skip.
				if dialect != "sqlite" {
					return fmt.Errorf("unique index %s required on %s.%s but no listable live index matched", cand.Name, table, col.Name)
				}
				continue
			}
		}
		if err := mig.CreateIndex(inst, cand.Name); err != nil {
			return fmt.Errorf("create index %s on %s.%s: %w", cand.Name, table, col.Name, err)
		}
	}
	return nil
}

// liveIndexUniqueInfo reports the physical name and uniqueness of a live index matching
// indexName (or single-column colName). found is false when no listable index matches.
// Partial unique indexes are treated as non-unique so apply can replace them with a
// full unique index. When both unique and non-unique indexes match, the unique one
// is preferred.
func liveIndexUniqueInfo(db *gorm.DB, table, indexName, colName string) (name string, unique, found bool, err error) {
	indexes, err := getIndexes(db, table)
	if err != nil {
		return "", false, false, fmt.Errorf("inspect indexes for %s: %w", table, err)
	}
	var firstName string
	foundAny := false
	for _, idx := range indexes {
		if idx == nil || !liveIndexMatches(idx, indexName, colName) {
			continue
		}
		n := strings.TrimSpace(idx.Name())
		if !foundAny {
			firstName = n
			foundAny = true
		}
		if u, ok := idx.Unique(); ok && u && !indexLooksPartial(idx) {
			return n, true, true, nil
		}
	}
	if foundAny {
		return firstName, false, true, nil
	}
	return "", false, false, nil
}

// liveIndexUnique reports whether a live index matching indexName (or single-column colName) is unique.
func liveIndexUnique(db *gorm.DB, table, indexName, colName string) (bool, error) {
	_, unique, found, err := liveIndexUniqueInfo(db, table, indexName, colName)
	if err != nil {
		return false, err
	}
	if !found {
		return false, nil
	}
	return unique, nil
}

// liveIndexMatches is true when idx's name equals indexName, or it is a single-column
// index on colName / indexName (field-export lookups often differ from physical index names).
func liveIndexMatches(idx gorm.Index, indexName, colName string) bool {
	indexName = strings.TrimSpace(indexName)
	colName = strings.TrimSpace(colName)
	if indexName != "" && strings.EqualFold(strings.TrimSpace(idx.Name()), indexName) {
		return true
	}
	cols := idx.Columns()
	if len(cols) != 1 {
		return false
	}
	c := strings.TrimSpace(cols[0])
	if c == "" {
		return false
	}
	if colName != "" && strings.EqualFold(c, colName) {
		return true
	}
	return indexName != "" && strings.EqualFold(c, indexName)
}

type indexNameCandidate struct {
	Name   string
	Unique bool
}

// indexLookupCandidates returns Migrator.HasIndex/CreateIndex names with per-name uniqueness.
func indexLookupCandidates(col ColumnSpec) []indexNameCandidate {
	type entry struct {
		name   string
		unique bool
	}
	order := make([]string, 0, 4)
	byName := map[string]*entry{}
	add := func(name string, unique bool) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		if prev, ok := byName[name]; ok {
			if unique {
				prev.unique = true
			}
			return
		}
		byName[name] = &entry{name: name, unique: unique}
		order = append(order, name)
	}
	if col.Indexed {
		if col.IndexName != "" && !strings.EqualFold(col.IndexName, translatedTrigramIndexKind) {
			add(col.IndexName, false)
		} else {
			add(exportIdent(col.FieldName), false)
		}
	}
	if col.UniqueIndex || col.Unique {
		if len(col.UniqueIndexNames) > 0 {
			for _, name := range col.UniqueIndexNames {
				add(name, true)
			}
		} else {
			add(exportIdent(col.FieldName), true)
		}
	}
	out := make([]indexNameCandidate, 0, len(order))
	for _, name := range order {
		e := byName[name]
		out = append(out, indexNameCandidate{Name: e.name, Unique: e.unique})
	}
	return out
}

// indexLookupNames returns names suitable for Migrator.HasIndex/CreateIndex LookIndex.
func indexLookupNames(col ColumnSpec) []string {
	cands := indexLookupCandidates(col)
	names := make([]string, 0, len(cands))
	for _, cand := range cands {
		names = append(names, cand.Name)
	}
	return names
}

func structForCreateTable(table string, cols []ColumnSpec, dialect string) (any, error) {
	fields := make([]reflect.StructField, 0, len(cols))
	seen := map[string]struct{}{}
	for _, col := range cols {
		sf, err := structFieldForColumn(col, dialect)
		if err != nil {
			return nil, err
		}
		name := sf.Name
		if _, ok := seen[name]; ok {
			return nil, fmt.Errorf("duplicate exported field %s on table %s", name, table)
		}
		seen[name] = struct{}{}
		fields = append(fields, sf)
	}
	if len(fields) == 0 {
		return nil, fmt.Errorf("create_table %s has no columns", table)
	}
	typ := reflect.StructOf(fields)
	return reflect.New(typ).Interface(), nil
}

func structForAddColumn(table string, col ColumnSpec, dialect string) (any, error) {
	sf, err := structFieldForColumn(col, dialect)
	if err != nil {
		return nil, err
	}
	typ := reflect.StructOf([]reflect.StructField{sf})
	_ = table
	return reflect.New(typ).Interface(), nil
}

func structFieldForColumn(col ColumnSpec, dialect string) (reflect.StructField, error) {
	dv := getDefaultValue(col.PhysicalType)
	if dv == nil {
		return reflect.StructField{}, fmt.Errorf("unsupported physical type %q for column %s", col.PhysicalType, col.Name)
	}
	gormParts := make([]string, 0, 8)
	gormParts = append(gormParts, "column:"+col.Name)
	typeTag := buildColumnTypeTagFromSpec(dialect, col)
	if typeTag != "" {
		gormParts = append(gormParts, typeTag)
	}
	addStandardTagsFromSpec(&gormParts, col)
	jsonName := col.Name
	if jsonName == "" {
		jsonName = strcase.ToSnake(col.FieldName)
	}
	tag := fmt.Sprintf(`gorm:"%s" json:"%s"`, strings.Join(gormParts, ";"), jsonName)
	return reflect.StructField{
		Name: exportIdent(col.FieldName),
		Type: reflect.TypeOf(dv),
		Tag:  reflect.StructTag(tag),
	}, nil
}

func buildColumnTypeTagFromSpec(dialect string, col ColumnSpec) string {
	metaMap := map[string]interface{}{}
	if col.Size != nil {
		metaMap["size"] = *col.Size
	}
	return buildColumnTypeTag(dialect, col.PhysicalType, metaMap)
}

func addStandardTagsFromSpec(tags *[]string, col ColumnSpec) {
	if col.PrimaryKey {
		*tags = append(*tags, "primaryKey")
	}
	if col.NotNull {
		*tags = append(*tags, "not null")
	}
	if col.Unique {
		*tags = append(*tags, "unique")
	}
	if col.Indexed {
		if col.IndexName != "" && !strings.EqualFold(col.IndexName, translatedTrigramIndexKind) {
			*tags = append(*tags, fmt.Sprintf("index:%s", col.IndexName))
		} else if !col.Trigram {
			*tags = append(*tags, "index")
		}
	}
	if col.UniqueIndex {
		if len(col.UniqueIndexNames) > 0 {
			for _, name := range col.UniqueIndexNames {
				*tags = append(*tags, fmt.Sprintf("uniqueIndex:%s", name))
			}
		} else {
			*tags = append(*tags, "uniqueIndex")
		}
	}
	if col.Default != nil {
		trimmed := strings.TrimSpace(*col.Default)
		if trimmed != "" && !isJSFunctionDefaultLiteral(trimmed) {
			*tags = append(*tags, fmt.Sprintf("default:%s", normalizeDefaultStringLiteral(trimmed)))
		}
	}
	if expr := strings.TrimSpace(col.CheckExpr); expr != "" {
		normalized := normalizeCheckExpr(expr)
		if normalized != "" {
			// Force default naming chk_<table>_<column> (same as OpEnsureCheck).
			*tags = append(*tags, "check:,"+normalized)
		}
	}
	// OpEnsureCheck applies CHECK via ALTER on postgres/mysql/sqlserver. SQLite cannot
	// ALTER TABLE ADD CONSTRAINT; new tables get CHECK from the gorm tag above.
}

// exportIdent returns a valid exported Go identifier for reflect.StructOf.
func exportIdent(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return "Col"
	}
	sanitized := make([]rune, 0, len(name))
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			sanitized = append(sanitized, r)
		}
	}
	if len(sanitized) == 0 {
		return "Col"
	}
	// Must start with an uppercase letter (exported); prefix when first rune is not a letter.
	if !unicode.IsLetter(sanitized[0]) {
		sanitized = append([]rune{'F'}, sanitized...)
	} else {
		sanitized[0] = unicode.ToUpper(sanitized[0])
	}
	return string(sanitized)
}
