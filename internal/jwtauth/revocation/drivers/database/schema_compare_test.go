// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"
	"unicode"

	"github.com/ettle/strcase"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

type authTokenColumn struct {
	Name    string
	Type    string
	NotNull bool
}

func TestRevokedTokenRecordMatchesAuthTokenSchema(t *testing.T) {
	recordCols := revokedTokenRecordColumns(t)
	tokenCols := authTokenDesiredColumns(t)

	if diff := compareAuthTokenColumns(recordCols, tokenCols); diff != "" {
		t.Fatalf("revokedTokenRecord and auth.Token schema differ:\n%s", diff)
	}

	tokenSrc := readRepoFile(t, filepath.Join("modules", "auth", "service", "models", "token.ts"))
	if !tokenFieldIsUnique(tokenSrc, "TokenId") {
		t.Fatal("auth.Token.TokenId must stay unique so token_id uniqueness matches revokedTokenRecord")
	}
	tokenIDField, ok := reflect.TypeOf(revokedTokenRecord{}).FieldByName("TokenID")
	if !ok {
		t.Fatal("revokedTokenRecord is missing TokenID")
	}
	if !gormTagHas(tokenIDField.Tag.Get("gorm"), "uniqueIndex") && !gormTagHas(tokenIDField.Tag.Get("gorm"), "unique") {
		t.Fatal("revokedTokenRecord.TokenID must declare a unique index")
	}
}

func revokedTokenRecordColumns(t *testing.T) map[string]authTokenColumn {
	t.Helper()
	rt := reflect.TypeOf(revokedTokenRecord{})
	out := make(map[string]authTokenColumn, rt.NumField())
	for i := 0; i < rt.NumField(); i++ {
		field := rt.Field(i)
		tag := field.Tag.Get("gorm")
		name := gormTagValue(tag, "column")
		if name == "" {
			t.Fatalf("revokedTokenRecord.%s is missing a gorm column tag", field.Name)
		}
		colType := gormTagValue(tag, "type")
		if colType == "" {
			colType = inferredGormColumnType(field.Type)
		}
		notNull := gormTagHas(tag, "not null") || gormTagHas(tag, "primaryKey") || gormTagHas(tag, "primarykey")
		out[strings.ToLower(name)] = authTokenColumn{
			Name:    strings.ToLower(name),
			Type:    normalizeAuthTokenType(colType),
			NotNull: notNull,
		}
	}
	return out
}

func authTokenDesiredColumns(t *testing.T) map[string]authTokenColumn {
	t.Helper()
	baseSrc := readRepoFile(t, filepath.Join("modules", "core", "service", "orm", "model", "model.ts"))
	tokenSrc := readRepoFile(t, filepath.Join("modules", "auth", "service", "models", "token.ts"))

	cols := parsePersistedModelColumns(t, baseSrc)
	for name, col := range parsePersistedModelColumns(t, tokenSrc) {
		cols[name] = col
	}
	for name := range parseVirtualModelColumns(tokenSrc) {
		delete(cols, name)
	}
	for name := range parseVirtualModelColumns(baseSrc) {
		if _, overridden := parseModelFieldNames(tokenSrc)[name]; !overridden {
			delete(cols, name)
		}
	}
	if len(cols) == 0 {
		t.Fatal("expected persisted auth.Token columns")
	}
	return cols
}

func compareAuthTokenColumns(record, token map[string]authTokenColumn) string {
	names := make([]string, 0, len(record)+len(token))
	seen := make(map[string]struct{}, len(record)+len(token))
	for name := range record {
		seen[name] = struct{}{}
		names = append(names, name)
	}
	for name := range token {
		if _, ok := seen[name]; !ok {
			names = append(names, name)
		}
	}
	sort.Strings(names)

	var b strings.Builder
	for _, name := range names {
		left, leftOK := record[name]
		right, rightOK := token[name]
		switch {
		case !leftOK:
			fmt.Fprintf(&b, "- missing on revokedTokenRecord: %s %s notNull=%v\n", right.Name, right.Type, right.NotNull)
		case !rightOK:
			fmt.Fprintf(&b, "- extra on revokedTokenRecord: %s %s notNull=%v\n", left.Name, left.Type, left.NotNull)
		case left.Type != right.Type || left.NotNull != right.NotNull:
			fmt.Fprintf(&b, "- %s: record %s notNull=%v, auth.Token %s notNull=%v\n", name, left.Type, left.NotNull, right.Type, right.NotNull)
		}
	}
	return b.String()
}

func parsePersistedModelColumns(t *testing.T, src string) map[string]authTokenColumn {
	t.Helper()
	virtual := parseVirtualModelColumns(src)
	out := make(map[string]authTokenColumn)
	for _, field := range parseModelFields(t, src) {
		if _, skip := virtual[field.column]; skip {
			continue
		}
		if field.fieldType == "OneToMany" || field.fieldType == "ManyToMany" {
			continue
		}
		out[field.column] = authTokenColumn{
			Name:    field.column,
			Type:    physicalAuthTokenType(field.fieldType, field.size),
			NotNull: field.notNull || field.primaryKey,
		}
	}
	return out
}

type parsedModelField struct {
	name       string
	column     string
	fieldType  string
	size       int
	notNull    bool
	primaryKey bool
}

func parseModelFields(t *testing.T, src string) []parsedModelField {
	t.Helper()
	var fields []parsedModelField
	searchFrom := 0
	for {
		idx := strings.Index(src[searchFrom:], "@Field(")
		if idx < 0 {
			return fields
		}
		idx += searchFrom
		open := strings.Index(src[idx:], "{")
		if open < 0 {
			t.Fatalf("unterminated @Field decorator near offset %d", idx)
		}
		open += idx
		close, ok := matchingBrace(src, open)
		if !ok {
			t.Fatalf("unterminated @Field options near offset %d", idx)
		}
		options := src[open : close+1]
		name := fieldNameAfterDecorator(src[close+1:])
		if name == "" {
			t.Fatalf("missing field name after @Field near offset %d", idx)
		}
		fieldType := decoratorStringOption(options, "type")
		if fieldType == "" {
			t.Fatalf("@Field %s is missing type", name)
		}
		fields = append(fields, parsedModelField{
			name:       name,
			column:     strings.ToLower(strcase.ToSnake(name)),
			fieldType:  fieldType,
			size:       decoratorIntOption(options, "size"),
			notNull:    decoratorBoolOption(options, "notNull"),
			primaryKey: decoratorBoolOption(options, "primaryKey"),
		})
		searchFrom = close + 1
	}
}

func tokenFieldIsUnique(src, fieldName string) bool {
	searchFrom := 0
	for {
		idx := strings.Index(src[searchFrom:], "@Field(")
		if idx < 0 {
			return false
		}
		idx += searchFrom
		open := strings.Index(src[idx:], "{")
		if open < 0 {
			return false
		}
		open += idx
		close, ok := matchingBrace(src, open)
		if !ok {
			return false
		}
		if fieldNameAfterDecorator(src[close+1:]) == fieldName {
			return decoratorBoolOption(src[open:close+1], "unique")
		}
		searchFrom = close + 1
	}
}

func parseModelFieldNames(src string) map[string]struct{} {
	names := make(map[string]struct{})
	searchFrom := 0
	for {
		idx := strings.Index(src[searchFrom:], "@Field(")
		if idx < 0 {
			return names
		}
		idx += searchFrom
		open := strings.Index(src[idx:], "{")
		if open < 0 {
			return names
		}
		open += idx
		close, ok := matchingBrace(src, open)
		if !ok {
			return names
		}
		if name := fieldNameAfterDecorator(src[close+1:]); name != "" {
			names[strings.ToLower(strcase.ToSnake(name))] = struct{}{}
		}
		searchFrom = close + 1
	}
}

func parseVirtualModelColumns(src string) map[string]struct{} {
	out := make(map[string]struct{})
	re := regexp.MustCompile(`@(?:SqlCompute|Compute)(?:<[^>]+>)?\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]`)
	for _, match := range re.FindAllStringSubmatch(src, -1) {
		out[strings.ToLower(strcase.ToSnake(match[1]))] = struct{}{}
	}
	return out
}

func matchingBrace(src string, open int) (int, bool) {
	depth := 0
	inStr := byte(0)
	escaped := false
	for i := open; i < len(src); i++ {
		ch := src[i]
		if inStr != 0 {
			if escaped {
				escaped = false
				continue
			}
			if ch == '\\' {
				escaped = true
				continue
			}
			if ch == inStr {
				inStr = 0
			}
			continue
		}
		switch ch {
		case '\'', '"', '`':
			inStr = ch
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return i, true
			}
		}
	}
	return 0, false
}

func fieldNameAfterDecorator(src string) string {
	src = strings.TrimLeftFunc(src, unicode.IsSpace)
	for strings.HasPrefix(src, "//") || strings.HasPrefix(src, "/*") || strings.HasPrefix(src, ")") {
		if strings.HasPrefix(src, ")") {
			src = strings.TrimLeftFunc(src[1:], unicode.IsSpace)
			continue
		}
		if strings.HasPrefix(src, "//") {
			if nl := strings.IndexByte(src, '\n'); nl >= 0 {
				src = strings.TrimLeftFunc(src[nl+1:], unicode.IsSpace)
				continue
			}
			return ""
		}
		if end := strings.Index(src, "*/"); end >= 0 {
			src = strings.TrimLeftFunc(src[end+2:], unicode.IsSpace)
			continue
		}
		return ""
	}
	for _, prefix := range []string{"public ", "private ", "protected ", "readonly "} {
		if strings.HasPrefix(src, prefix) {
			src = strings.TrimLeftFunc(strings.TrimPrefix(src, prefix), unicode.IsSpace)
		}
	}
	if strings.HasPrefix(src, "readonly ") {
		src = strings.TrimLeftFunc(strings.TrimPrefix(src, "readonly "), unicode.IsSpace)
	}
	end := 0
	for end < len(src) {
		r := rune(src[end])
		if end == 0 && !unicode.IsLetter(r) && r != '_' {
			return ""
		}
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' {
			break
		}
		end++
	}
	return src[:end]
}

func decoratorStringOption(options, key string) string {
	re := regexp.MustCompile(key + `\s*:\s*['"]([^'"]+)['"]`)
	match := re.FindStringSubmatch(options)
	if len(match) != 2 {
		return ""
	}
	return match[1]
}

func decoratorIntOption(options, key string) int {
	re := regexp.MustCompile(key + `\s*:\s*(\d+)`)
	match := re.FindStringSubmatch(options)
	if len(match) != 2 {
		return 0
	}
	var n int
	fmt.Sscanf(match[1], "%d", &n)
	return n
}

func decoratorBoolOption(options, key string) bool {
	re := regexp.MustCompile(key + `\s*:\s*true`)
	return re.MatchString(options)
}

func physicalAuthTokenType(fieldType string, size int) string {
	switch fieldType {
	case "selection":
		fieldType = "varchar"
	case "ManyToOne", "ManyToOneId", "Reference":
		fieldType = "char"
		if size == 0 {
			size = 20
		}
	case "boolean", "bool":
		return "boolean"
	case "jsonobject", "json":
		return "jsonobject"
	}
	if size > 0 && (fieldType == "char" || fieldType == "varchar") {
		return fmt.Sprintf("%s(%d)", fieldType, size)
	}
	if fieldType == "varchar" {
		return "varchar(255)"
	}
	return fieldType
}

func inferredGormColumnType(t reflect.Type) string {
	switch t {
	case reflect.TypeOf(time.Time{}), reflect.TypeOf(gorm.DeletedAt{}):
		return "datetime"
	case reflect.TypeOf(false):
		return "boolean"
	case reflect.TypeOf(datatypes.JSON{}):
		return "jsonobject"
	default:
		return t.String()
	}
}

func normalizeAuthTokenType(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, " ", "")
	switch s {
	case "bool":
		return "boolean"
	case "json", "jsonb":
		return "jsonobject"
	default:
		return s
	}
}

func gormTagValue(tag, key string) string {
	for _, part := range strings.Split(tag, ";") {
		part = strings.TrimSpace(part)
		if strings.HasPrefix(strings.ToLower(part), strings.ToLower(key)+":") {
			return strings.TrimSpace(part[len(key)+1:])
		}
	}
	return ""
}

func gormTagHas(tag, key string) bool {
	for _, part := range strings.Split(tag, ";") {
		if strings.EqualFold(strings.TrimSpace(part), key) {
			return true
		}
	}
	return false
}

func readRepoFile(t *testing.T, rel string) string {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "..", ".."))
	path := filepath.Join(root, rel)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(data)
}
