// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webplugin

import (
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/parser"
)

var (
	osStatFn                = os.Stat
	osRemoveFn              = os.Remove
	filepathWalkFn          = filepath.Walk
	finalizeParserResultsFn       func(*WebPlugin, []*parser.ParserResult) error
	findVueComponentFinalChildFn = parser.FindVueComponentFinalChild
)

func init() {
	resetWebpluginCoverageHookDefaults()
}

func resetWebpluginCoverageHookDefaults() {
	osStatFn = os.Stat
	osRemoveFn = os.Remove
	filepathWalkFn = filepath.Walk
	finalizeParserResultsFn = func(p *WebPlugin, results []*parser.ParserResult) error {
		return p.replaceModuleSpecReferenceIdent(results)
	}
	findVueComponentFinalChildFn = parser.FindVueComponentFinalChild
}