// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"encoding/json"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

var jsonMarshalForASTFn = json.Marshal

// injectTsgoConvertErr forces nested literal conversion failures in tests.
var injectTsgoConvertErr error

var tsgoConvertCallDepth int

// injectTsgoExtendsErr forces tsgoParseExtends to fail once (tests only).
var injectTsgoExtendsErr error

// tsgoImportExportTopLevelStatementsFn overrides import/export statement iteration in tests.
var tsgoImportExportTopLevelStatementsFn func(source *tsast.SourceFile) []*tsast.Node

func tsgoImportExportTopLevelStatements(source *tsast.SourceFile) []*tsast.Node {
	if source == nil {
		return nil
	}
	if tsgoImportExportTopLevelStatementsFn != nil {
		return tsgoImportExportTopLevelStatementsFn(source)
	}
	return source.Statements.Nodes
}

// tsgoAfterParseSourceHookFn runs on the parsed source file before import/export extraction (tests only).
var tsgoAfterParseSourceHookFn func(source *tsast.SourceFile)
