// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/parser/vueparser/vuesfchtmlparser"
	"golang.org/x/net/html"
)

var (
	webOsMkdirTempFn                 = os.MkdirTemp
	webOsReadFileFn                  = os.ReadFile
	webOsStatFn                      = os.Stat
	webFilepathRelFn                 = filepath.Rel
	webJSONMarshalFn                 = json.Marshal
	webRenderVueSfcFromHtmlNodeFn    = vuesfchtmlparser.RenderVueSfcFromHtmlNode
	webGetTemplateImportComponentsFn func(b *WebModuleBuilder, extendsResult *parser.ParserResult) (map[string]*parser.Import, error)
	webAppendNewImportsFn            func(b *WebModuleBuilder, scriptContent string, extendsImports map[string]*parser.Import, currentImports map[string]*parser.Import) (string, error)
	webGetTemplateNodeFn             func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) (*html.Node, error)
	webGetStyleNodesFn               func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) ([]*html.Node, error)
)

func init() {
	webGetTemplateImportComponentsFn = func(b *WebModuleBuilder, extendsResult *parser.ParserResult) (map[string]*parser.Import, error) {
		return b.getTemplateImportComponents(extendsResult)
	}
	webAppendNewImportsFn = func(b *WebModuleBuilder, scriptContent string, extendsImports map[string]*parser.Import, currentImports map[string]*parser.Import) (string, error) {
		return b.appendNewImports(scriptContent, extendsImports, currentImports)
	}
	webGetTemplateNodeFn = func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) (*html.Node, error) {
		return b.getTemplateNode(result, extendsResult)
	}
	webGetStyleNodesFn = func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) ([]*html.Node, error) {
		return b.getStyleNodes(result, extendsResult)
	}
}
