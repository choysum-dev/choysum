// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"encoding/json"
	"os"
	"path/filepath"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/parser/vueparser"
	"github.com/choysum-dev/choysum/internal/parser/vueparser/vuesfchtmlparser"
	"github.com/choysum-dev/choysum/pkg/meta"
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
	webReparseXPathScriptFn          func(b *WebModuleBuilder, pathAlias map[string]string, virtualPath, scriptContent string) (*parser.ParserResult, error)
	webWorkspaceGeneratedAPITargetsFn func(modulesPath, appName, defaultChoysumPath string) (string, string, string, error)
	findUiResourcesByIDsForRelationsFn func(b *WebModuleBuilder, moduleResourceIDs []string) ([]*meta.UiResource, error)
	findGlobalMetaModelsForUiDepsFn    func(b *WebModuleBuilder) ([]*meta.Model, error)
	findMetaServicesForUiDepsFn        func(b *WebModuleBuilder, modelIDs []string) ([]*meta.Service, error)
	findModuleUiResourcesByNamesFn     func(b *WebModuleBuilder, moduleID string, names []string) ([]*meta.UiResource, error)
	findModuleUiResourcesByModuleFn    func(b *WebModuleBuilder, moduleID string) ([]*meta.UiResource, error)
	webGetNewExtendsFn                 func(b *WebModuleBuilder, buildResult *module.BuildResult, component *meta.Component) (*meta.Component, error)
	findInstalledApplicationsForEntryImportsFn func(b *WebModuleBuilder) ([]*meta.Application, error)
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
	webReparseXPathScriptFn = func(b *WebModuleBuilder, pathAlias map[string]string, virtualPath, scriptContent string) (*parser.ParserResult, error) {
		vueParser := vueparser.NewVueParser(b.runtimeScope, b.module)
		wrapped := "<template><div/></template>\n<script lang=\"ts\">\n" + scriptContent + "\n</script>\n"
		return vueParser.Parse(pathAlias, virtualPath, wrapped)
	}
	webWorkspaceGeneratedAPITargetsFn = modulegenerator.WorkspaceGeneratedAPITargets
	findUiResourcesByIDsForRelationsFn = func(b *WebModuleBuilder, moduleResourceIDs []string) ([]*meta.UiResource, error) {
		rows := make([]*meta.UiResource, 0)
		if result := b.runtimeScope.Session().
			Model(&meta.UiResource{}).
			Where("id IN ?", moduleResourceIDs).
			Find(&rows); result.Error != nil {
			return nil, result.Error
		}
		return rows, nil
	}
	findGlobalMetaModelsForUiDepsFn = func(b *WebModuleBuilder) ([]*meta.Model, error) {
		models := make([]*meta.Model, 0)
		if result := b.runtimeScope.Session().
			Model(&meta.Model{}).
			Select("id", "application", "name", "module_id").
			Where("(module_id IS NULL OR module_id = '')").
			Find(&models); result.Error != nil {
			return nil, result.Error
		}
		return models, nil
	}
	findMetaServicesForUiDepsFn = func(b *WebModuleBuilder, modelIDs []string) ([]*meta.Service, error) {
		services := make([]*meta.Service, 0)
		if result := b.runtimeScope.Session().
			Model(&meta.Service{}).
			Select("model_id", "name").
			Where("model_id in ?", modelIDs).
			Find(&services); result.Error != nil {
			return nil, result.Error
		}
		return services, nil
	}
	findModuleUiResourcesByNamesFn = func(b *WebModuleBuilder, moduleID string, names []string) ([]*meta.UiResource, error) {
		rows := make([]*meta.UiResource, 0)
		if result := b.runtimeScope.Session().
			Model(&meta.UiResource{}).
			Where("module_id = ?", moduleID).
			Where("name IN ?", names).
			Find(&rows); result.Error != nil {
			return nil, result.Error
		}
		return rows, nil
	}
	findModuleUiResourcesByModuleFn = func(b *WebModuleBuilder, moduleID string) ([]*meta.UiResource, error) {
		rows := make([]*meta.UiResource, 0)
		if result := b.runtimeScope.Session().
			Model(&meta.UiResource{}).
			Where("module_id = ?", moduleID).
			Find(&rows); result.Error != nil {
			return nil, result.Error
		}
		return rows, nil
	}
	webGetNewExtendsFn = func(b *WebModuleBuilder, buildResult *module.BuildResult, component *meta.Component) (*meta.Component, error) {
		return b.getNewExtends(buildResult, component)
	}
	findInstalledApplicationsForEntryImportsFn = func(b *WebModuleBuilder) ([]*meta.Application, error) {
		installApplications := make([]*meta.Application, 0)
		if result := b.runtimeScope.Session().Order("id DESC").Find(&installApplications); result.Error != nil {
			return nil, result.Error
		}
		return installApplications, nil
	}
}
