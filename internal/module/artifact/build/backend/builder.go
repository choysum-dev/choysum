// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	internalbackendplugin "github.com/choysum-dev/choysum/internal/esbplugins/backendplugin"
	"github.com/choysum-dev/choysum/internal/esmresolver"
	"github.com/choysum-dev/choysum/internal/module/artifact/build/injectappmodel"
	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/parser/backendtsparser"
	"github.com/choysum-dev/choysum/internal/persistence/sqliteretry"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

type ModuleBuilder struct {
	runtimeScope   scope.Scope
	runtimeOptions runtimeOptions
	jsExecutor     jsexecutor.ScriptExecutor
	module         *meta.Module
	entryPoint     string
	buildPlugin    esbplugins.EsbPlugin
	prebuildPlugin esbplugins.EsbPlugin
	publishDist    bool

	// Optional override for dist output file name (default: index.js).
	outFileName string

	// Optional override for esbuild IIFE global name (default: module.ApplicationStr).
	globalName string

	// Optional override for pipeline-managed staging.
	distAppDirOverride string

	// Cached parser and path alias for refresh reparsing.
	tsParser        parser.Parser
	tsParserFactory func(scope.Scope, *meta.Module) parser.Parser
	tsPathAlias     map[string]string

	// Cached entry-point imports reused across prebuild/build in one builder run.
	entryPointImportsCacheValid bool
	entryPointImportsCache      []string

	// injectRegistry is the shared Spec/claim catalog (nil ⇒ DefaultRegistry).
	injectRegistry *injectappmodel.Registry
	// injectSession holds per-build Decide plans and inject paths.
	injectSession *injectappmodel.Session
}

func pathWithinModuleRoot(path string, root string) bool {
	return esbplugins.PathWithinRoot(path, root)
}

func (b *ModuleBuilder) bindRuntimeState(ctx context.Context) func() {
	if b == nil || b.runtimeScope == nil || ctx == nil {
		return func() {}
	}
	runtimeCtx := ctx
	if _, ok := scope.TransactionFromContext(runtimeCtx); !ok {
		if inheritedTx, ok := scope.TransactionFromContext(b.runtimeScope.Context()); ok && inheritedTx != nil {
			runtimeCtx = scope.ContextWithTransaction(runtimeCtx, inheritedTx)
		}
	}
	runtimeScope := b.runtimeScope.WithContext(runtimeCtx)
	if runtimeScope == nil {
		return func() {}
	}
	prevScope := b.runtimeScope
	prevParser := b.tsParser
	prevAlias := b.tsPathAlias
	prevEntryImportsValid := b.entryPointImportsCacheValid
	prevEntryImports := b.entryPointImportsCache
	b.runtimeScope = runtimeScope
	b.tsPathAlias = nil
	b.entryPointImportsCacheValid = false
	b.entryPointImportsCache = nil
	if b.tsParserFactory != nil {
		b.tsParser = b.tsParserFactory(b.runtimeScope, b.module)
	}
	return func() {
		b.runtimeScope = prevScope
		b.tsParser = prevParser
		b.tsPathAlias = prevAlias
		b.entryPointImportsCacheValid = prevEntryImportsValid
		b.entryPointImportsCache = prevEntryImports
	}
}

func (b *ModuleBuilder) buildOptions(prebuild bool) *api.BuildOptions {
	runtimeOptions := b.resolvedRuntimeOptions()
	modules_path := runtimeOptions.modulesPath
	dist_path := runtimeOptions.distPath
	tsconfigPath := filepath.Join(modules_path, ".", "tsconfig.json")
	if err := esmresolver.UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		if b.runtimeScope != nil {
			b.runtimeScope.Logger().Warn("backend build: ensure modules tsconfig failed", "path", tsconfigPath, "error", err)
		}
	}
	outName := strings.TrimSpace(b.outFileName)
	if outName == "" {
		outName = "index.js"
	}
	outFile := filepath.Join(dist_path, "apps", b.module.ApplicationStr, outName)
	if b.distAppDirOverride != "" {
		outFile = filepath.Join(b.distAppDirOverride, outName)
	}

	buildOptions := api.BuildOptions{
		EntryPoints: []string{b.entryPoint},
		Outfile:     outFile,
		Tsconfig:    tsconfigPath,
		Loader: map[string]api.Loader{
			".proto": api.LoaderText,
		},
		Format:     api.FormatIIFE,
		GlobalName: b.globalName,
		Platform:   api.PlatformBrowser,
		Bundle:     true,
		Write:      true,
		Metafile:   false,
	}

	backendEnv := map[string]any{}
	for k, v := range runtimeOptions.backendEnv {
		backendEnv[k] = v
	}

	backendEnv["CHOYSUM_GRPC_AUTHENTICATION_ENABLED"] = runtimeOptions.grpcAuthentication
	backendEnv["CHOYSUM_GRPC_METHOD_ACCESS_ENABLED"] = runtimeOptions.grpcMethodAccess
	backendEnv["CHOYSUM_GRPC_RECORD_RULE_ENABLED"] = runtimeOptions.grpcRecordRule
	backendEnv["CHOYSUM_GRPC_COMPANY_FILTER_ENABLED"] = runtimeOptions.grpcCompanyFilter
	backendEnv["CHOYSUM_GRPC_FIELD_RULE_ENABLED"] = runtimeOptions.grpcFieldRule
	backendEnv["CHOYSUM_AUTHZ_DECISION_LOG"] = runtimeOptions.authzDecisionLog
	backendEnv["CHOYSUM_AUTHZ_DECISION_AUDIT_ENABLED"] = runtimeOptions.authzDecisionAudit
	if runtimeOptions.taskDefaultMaxAttempt > 0 {
		backendEnv["CHOYSUM_TASK_DEFAULT_MAX_ATTEMPTS"] = runtimeOptions.taskDefaultMaxAttempt
	}

	jsonBackendEnv, err := json.Marshal(backendEnv)
	if err != nil {
		jsonBackendEnv = []byte("{}")
		b.runtimeScope.Logger().Warn("backend env marshal failed", "error", err)
	}

	buildOptions.Define = map[string]string{
		"import.meta.env": string(jsonBackendEnv),
	}

	// skip if no application string, like the choysum module
	if b.module.ApplicationStr == "" {
		buildOptions.Write = false
	}

	if runtimeOptions.compileSourceMap {
		buildOptions.Sourcemap = api.SourceMapInline
	} else {
		buildOptions.Sourcemap = api.SourceMapNone
	}

	buildOptions.MinifyWhitespace = runtimeOptions.compileMinify
	buildOptions.MinifyIdentifiers = runtimeOptions.compileMinify
	buildOptions.MinifySyntax = runtimeOptions.compileMinify

	if runtimeOptions.compileTreeShaking {
		buildOptions.TreeShaking = api.TreeShakingTrue
	} else {
		buildOptions.TreeShaking = api.TreeShakingFalse
	}

	imports := b.entryPointImports()
	// WithEntryPointImports replaces plugin EntryPointImports — always pass the
	// full set here. Include inject paths on prebuild too so injectModelApplication
	// can rewrite Content before the build pass that emits dist JS.
	if sess := b.injectSession; sess != nil {
		if extra := sess.AllInjectPaths(); len(extra) > 0 {
			imports = append(append([]string(nil), imports...), extra...)
		}
	}
	esbOpts := []esbplugins.EsbPluginOptions{
		esbplugins.WithEntryPointImports(imports),
	}

	if prebuild {
		basePlugins := b.prebuildPlugin.DefinePlugins(b.runtimeScope, b.jsExecutor, b.module, esbOpts...)
		// Prepend the ESM resolver so bare imports are intercepted before
		// other plugins process them.
		resolverOpts := []esmresolver.Option{
			esmresolver.WithCacheDir(runtimeOptions.defaultChoysumPath),
			esmresolver.WithTarget("es2020"),
			esmresolver.WithModulePath(b.module.Path),
			esmresolver.WithModuleName(b.module.Name),
			esmresolver.WithApplicationName(b.module.ApplicationStr),
		}
		if b.runtimeScope != nil {
			resolverOpts = append(resolverOpts, esmresolver.WithLogger(b.runtimeScope.Logger()))
		}
		if upstream := strings.TrimSpace(runtimeOptions.esmUpstreamURL); upstream != "" {
			resolverOpts = append(resolverOpts, esmresolver.WithUpstream(upstream))
		}
		resolverOpts = b.appendExactPinsFromPackageJSON(resolverOpts)
		buildOptions.Plugins = append([]api.Plugin{esmresolver.New(resolverOpts...).Plugin()}, basePlugins...)
		buildOptions.Write = false
	} else {
		basePlugins := b.buildPlugin.DefinePlugins(b.runtimeScope, b.jsExecutor, b.module, esbOpts...)
		// Prepend the ESM resolver so bare imports are intercepted before
		// other plugins process them.
		resolverOpts := []esmresolver.Option{
			esmresolver.WithCacheDir(runtimeOptions.defaultChoysumPath),
			esmresolver.WithTarget("es2020"),
			esmresolver.WithModulePath(b.module.Path),
			esmresolver.WithModuleName(b.module.Name),
			esmresolver.WithApplicationName(b.module.ApplicationStr),
		}
		if b.runtimeScope != nil {
			resolverOpts = append(resolverOpts, esmresolver.WithLogger(b.runtimeScope.Logger()))
		}
		if upstream := strings.TrimSpace(runtimeOptions.esmUpstreamURL); upstream != "" {
			resolverOpts = append(resolverOpts, esmresolver.WithUpstream(upstream))
		}
		resolverOpts = b.appendExactPinsFromPackageJSON(resolverOpts)
		buildOptions.Plugins = append([]api.Plugin{esmresolver.New(resolverOpts...).Plugin()}, basePlugins...)
		// Do not let esbuild write directly to dist; we publish outputs atomically.
		buildOptions.Write = false
	}

	return &buildOptions
}

func (b *ModuleBuilder) appendExactPinsFromPackageJSON(opts []esmresolver.Option) []esmresolver.Option {
	if b == nil || b.module == nil || strings.TrimSpace(b.module.Path) == "" {
		return opts
	}
	modulePath := filepath.Clean(strings.TrimSpace(b.module.Path))
	corePath := filepath.Join(filepath.Dir(modulePath), "core")
	roots := []string{modulePath}
	if corePath != modulePath {
		roots = []string{corePath, modulePath}
	}
	pins := esmresolver.MergeExactPinsFromPackageJSON(roots...)
	if len(pins) == 0 {
		return opts
	}
	return append(opts, esmresolver.WithBareImportPins(pins))
}

func (b *ModuleBuilder) entryPointImports() []string {
	if b == nil || b.runtimeScope == nil || b.runtimeScope.Session() == nil {
		return make([]string, 0)
	}
	if b.entryPointImportsCacheValid {
		cached := make([]string, len(b.entryPointImportsCache))
		copy(cached, b.entryPointImportsCache)
		return cached
	}
	imports := make([]string, 0)
	runtimeOptions := b.resolvedRuntimeOptions()

	var installModules []*meta.Module
	modulePath := ""
	if b.module != nil {
		modulePath = b.module.Path
	}
	if result := b.runtimeScope.Session().
		Where("status = ?", meta.Installed).
		Order("id DESC").
		Find(&installModules); result.Error != nil {
		b.runtimeScope.Logger().Error("backend entrypoint import modules lookup failed", "module_path", modulePath, "error", result.Error)
		return imports
	}

	seen := make(map[string]struct{}, len(installModules))
	for _, m := range installModules {
		if m == nil {
			continue
		}
		if strings.TrimSpace(m.ServiceEntryPoint) == "" {
			continue
		}

		appName := strings.TrimSpace(m.ApplicationStr)
		if appName == "" {
			continue
		}

		_, _, workspaceServiceDir, err := modulegenerator.WorkspaceGeneratedAPITargets(runtimeOptions.modulesPath, appName, runtimeOptions.defaultChoysumPath)
		if err != nil {
			continue
		}
		workspaceServiceEntry := filepath.Join(workspaceServiceDir, "index.ts")
		if _, err := os.Stat(workspaceServiceEntry); err != nil {
			continue
		}

		importPath := workspaceServiceEntry
		if absPath, err := filepath.Abs(importPath); err == nil {
			importPath = absPath
		}
		importPath = filepath.ToSlash(filepath.Clean(importPath))
		if _, ok := seen[importPath]; ok {
			continue
		}
		seen[importPath] = struct{}{}
		imports = append(imports, importPath)
	}

	b.entryPointImportsCacheValid = true
	b.entryPointImportsCache = make([]string, len(imports))
	copy(b.entryPointImportsCache, imports)

	return imports
}

func (b *ModuleBuilder) getNewExtends(model *meta.Model) (*meta.Model, error) {
	if model.Extends == "" {
		return nil, nil
	}

	application := strings.TrimSpace(model.Application)
	if application == "" && b.module != nil {
		application = strings.TrimSpace(b.module.ApplicationStr)
	}
	q := modmeta.DeclarationQuery{Name: model.Name}
	if application != "" {
		q.Application = application
	}
	extendsDecls, err := modmeta.ListDeclarations(b.runtimeScope.Session().DB, q)
	if err != nil {
		return nil, xfmt.Errorf("error getting last models: %w", err)
	}

	if len(extendsDecls) > 0 {
		extendsModelPaths := make([]string, len(extendsDecls))
		for i, m := range extendsDecls {
			if m == nil {
				continue
			}
			extendsModelPaths[i] = m.Path
		}

		if slices.Contains(extendsModelPaths, model.Extends) {
			last := extendsDecls[0]
			if last != nil && last.Path != model.Path && last.Path != model.Extends {
				return last, nil
			}
		}
	}

	return nil, nil

}

func (b *ModuleBuilder) updatePrebuildResult(buildResult *module.BuildResult) error {
	for _, parseResult := range module.ParserResults(buildResult) {
		if parseResult.Model == nil || parseResult.Model.Extends == "" {
			continue
		}

		extendedModel, err := b.getNewExtends(parseResult.Model)
		if err != nil {
			return xfmt.Errorf("error getting new extends: %w", err)
		}

		if extendedModel == nil {
			continue
		}

		if err := b.refreshModelExtendsProperty(parseResult); err != nil {
			return xfmt.Errorf("error refreshing model extends property: %w", err)
		}

		parseResult.Model.Extends = extendedModel.Path

		if err := b.updateModelExtends(parseResult, extendedModel); err != nil {
			return xfmt.Errorf("error updating model extends: %w", err)
		}
	}
	return nil
}

func (b *ModuleBuilder) refreshModelExtendsProperty(parseResult *parser.ParserResult) error {
	if parseResult == nil || parseResult.Model == nil || parseResult.Path == "" {
		return nil
	}
	if b.runtimeScope == nil {
		return nil
	}
	tsParser, tsPathAlias, err := b.getTsParserAndPathAlias()
	if err != nil {
		return xfmt.Errorf("prepare ts parser context for %s: %w", parseResult.Path, err)
	}

	content := parseResult.RawContent
	if parseResult.Content != "" {
		content = parseResult.Content
	}

	reparsed, err := tsParser.Parse(tsPathAlias, parseResult.Path, content)
	if err != nil {
		return xfmt.Errorf("reparse content for %s: %w", parseResult.Path, err)
	}
	if reparsed == nil {
		return xfmt.Errorf("reparse content for %s returned nil result", parseResult.Path)
	}
	if reparsed.ModelExtendsProperty == nil {
		return xfmt.Errorf("model extends property missing after reparse for %s", parseResult.Path)
	}

	parseResult.ModelExtendsProperty = reparsed.ModelExtendsProperty
	parseResult.Imports = reparsed.Imports
	return nil
}

func (b *ModuleBuilder) getTsParserAndPathAlias() (parser.Parser, map[string]string, error) {
	if b.tsParser == nil {
		factory := b.tsParserFactory
		if factory == nil {
			factory = backendtsparser.NewTsParser
		}
		b.tsParser = factory(b.runtimeScope, b.module)
	}

	if b.tsPathAlias == nil {
		runtimeOptions := b.resolvedRuntimeOptions()
		pathAlias, err := parser.ParseTsconfigPathAlias(&api.BuildOptions{
			Tsconfig: filepath.Join(runtimeOptions.modulesPath, ".", "tsconfig.json"),
		})
		if err != nil {
			return nil, nil, err
		}
		b.tsPathAlias = pathAlias
	}

	return b.tsParser, b.tsPathAlias, nil
}

func deterministicModelAlias(modelPath string, parentModelPath string) string {
	seed := strings.TrimSpace(modelPath) + "|" + strings.TrimSpace(parentModelPath)
	h := sha1.Sum([]byte(seed))
	return "model_" + hex.EncodeToString(h[:])[:12]
}

func normalizeModuleSpecPath(path string) string {
	return strings.TrimSuffix(strings.TrimSpace(path), ".ts")
}

func findDefaultImportIdentifierByModulePath(imports map[string]*parser.Import, moduleSpecPath string) (string, bool, bool) {
	if len(imports) == 0 {
		return "", false, false
	}

	normalizedTarget := normalizeModuleSpecPath(moduleSpecPath)
	foundModulePath := false
	for localIdent, imp := range imports {
		if imp == nil {
			continue
		}
		if normalizeModuleSpecPath(imp.ModuleSpecPath) != normalizedTarget {
			continue
		}
		foundModulePath = true
		if imp.ReferenceIdent == "default" && strings.TrimSpace(localIdent) != "" {
			return localIdent, true, true
		}
	}

	return "", foundModulePath, false
}

func insertImportIntoImportRegion(content string, imports map[string]*parser.Import, importStmt string) string {
	insertPos := 0
	for _, imp := range imports {
		if imp == nil {
			continue
		}
		if imp.End > insertPos && imp.End <= len(content) {
			insertPos = imp.End
		}
	}

	if insertPos <= 0 {
		if strings.HasPrefix(content, "\n") {
			return importStmt + content
		}
		return importStmt + "\n" + content
	}

	before := content[:insertPos]
	after := content[insertPos:]
	sepBefore := ""
	if !strings.HasSuffix(before, "\n") {
		sepBefore = "\n"
	}
	sepAfter := ""
	if !strings.HasPrefix(after, "\n") {
		sepAfter = "\n"
	}

	return before + sepBefore + importStmt + sepAfter + after
}

func (b *ModuleBuilder) updateModelExtends(parseResult *parser.ParserResult, extendedModel *meta.Model) error {
	// Skip if model extends is the same as raw extends
	if parseResult.Model.RawExtends == parseResult.Model.Extends {
		return nil
	}

	extendsClassName := deterministicModelAlias(parseResult.Path, extendedModel.Path)
	needAddImport := true
	if existingDefaultImportIdent, foundModulePath, hasDefaultImport := findDefaultImportIdentifierByModulePath(parseResult.Imports, extendedModel.Path); foundModulePath {
		if hasDefaultImport {
			extendsClassName = existingDefaultImportIdent
			needAddImport = false
		} else {
			return xfmt.Errorf("existing import from %s has no default identifier to reuse", extendedModel.Path)
		}
	}

	// Prepare new extends statement
	newExtendsStmt := fmt.Sprintf("extends %s", extendsClassName)
	newImportStmt := fmt.Sprintf("import %s from '%s';", extendsClassName, extendedModel.Path)

	if parseResult.ModelExtendsProperty == nil {
		return xfmt.Errorf("model extends property is nil for %s", parseResult.Path)
	}

	// Keep original content unchanged so parser source offsets remain valid.
	var content string
	if parseResult.Content != "" {
		content = parseResult.Content
	} else {
		content = parseResult.RawContent
	}

	replaced := false
	prop := parseResult.ModelExtendsProperty
	extendsText := strings.TrimSpace(prop.Text)

	// Primary path: replace by parser byte range for the extends node.
	if prop.Start >= 0 && prop.End > prop.Start && prop.End <= len(content) {
		rawSnippet := content[prop.Start:prop.End]
		snippet := strings.TrimSpace(rawSnippet)
		normalizeExtendsText := func(v string) string {
			return strings.Join(strings.Fields(strings.TrimSpace(v)), " ")
		}
		// Offsets may be stale if content was edited after parse (e.g. decorator injection).
		// Require normalized snippet equality with parser-captured extends text to avoid false matches.
		if normalizeExtendsText(extendsText) != "" && normalizeExtendsText(snippet) == normalizeExtendsText(extendsText) {
			leadingWSLen := len(rawSnippet) - len(strings.TrimLeft(rawSnippet, " \t\r\n"))
			trailingWSLen := len(rawSnippet) - len(strings.TrimRight(rawSnippet, " \t\r\n"))
			replacement := rawSnippet[:leadingWSLen] + newExtendsStmt + rawSnippet[len(rawSnippet)-trailingWSLen:]
			content = content[:prop.Start] + replacement + content[prop.End:]
			replaced = true
		}
	}

	if !replaced {
		return xfmt.Errorf("failed to rewrite model extends for %s", parseResult.Path)
	}

	// Add import statement only when module path is not already imported.
	if needAddImport {
		content = insertImportIntoImportRegion(content, parseResult.Imports, newImportStmt)
	}

	parseResult.Content = content
	return nil
}

func (b *ModuleBuilder) prebuild() (*module.BuildResult, error) {
	logger, moduleName := b.buildSegmentLogger()
	if b.entryPoint == "" {
		parserResults := []*parser.ParserResult{}
		if b.prebuildPlugin != nil {
			if results, err := b.prebuildPlugin.GetParserResults(); err == nil && len(results) > 0 {
				parserResults = results
			}
		}
		return module.WithParserResults(&module.BuildResult{
			Module:        b.module,
			EsbuildResult: &api.BuildResult{},
		}, parserResults), nil
	}

	optionsStarted := time.Now()
	buildOpts := b.buildOptions(true)
	logBuildSegment(logger, moduleName, "prebuild_options", optionsStarted)
	if bp := backendPluginOnLoadMetrics(b.prebuildPlugin); bp != nil {
		bp.ResetOnLoadMetrics()
	}
	esbuildStarted := time.Now()
	result := api.Build(*buildOpts)
	logBuildSegment(logger, moduleName, "prebuild_esbuild", esbuildStarted)
	if bp := backendPluginOnLoadMetrics(b.prebuildPlugin); bp != nil {
		bp.LogOnLoadMetrics("prebuild")
	}
	if len(result.Errors) > 0 {
		var err error
		for _, v := range result.Errors {
			if err == nil {
				if v.Location != nil {
					err = xfmt.Errorf("%s:%d:%d %s, `%s`", v.Location.File, v.Location.Line, v.Location.Column, v.Text, v.Location.LineText)
				} else if v.Text == "" {
					err = xfmt.Errorf("Unknown error")
				} else {
					err = xfmt.Errorf("%s", v.Text)
				}
			} else {
				err = xfmt.Errorf("%s : %w", v.Text, err)
			}
		}
		return nil, err
	}

	parserStarted := time.Now()
	parserResults, err := b.prebuildPlugin.GetParserResults()
	logBuildSegment(logger, moduleName, "prebuild_parser_results", parserStarted)
	if err != nil {
		return nil, xfmt.Errorf("Error getting parser results: %w", err)
	}
	return module.WithParserResults(&module.BuildResult{
		Module:        b.module,
		EsbuildResult: &result,
	}, parserResults), nil
}

func (b *ModuleBuilder) build(prebuildResult *module.BuildResult) (*module.BuildResult, error) {
	logger, moduleName := b.buildSegmentLogger()
	if b.entryPoint == "" {
		if b.buildPlugin != nil {
			if _, err := b.buildPlugin.GetParserResults(); err != nil {
				return nil, xfmt.Errorf("Error getting parser results: %w", err)
			}
		}
		return prebuildResult, nil
	}

	b.buildPlugin.SetParserResults(module.ParserResults(prebuildResult))
	optionsStarted := time.Now()
	buildOpts := b.buildOptions(false)
	logBuildSegment(logger, moduleName, "build_options", optionsStarted)
	if bp := backendPluginOnLoadMetrics(b.buildPlugin); bp != nil {
		bp.ResetOnLoadMetrics()
	}
	esbuildStarted := time.Now()
	result := api.Build(*buildOpts)
	logBuildSegment(logger, moduleName, "build_esbuild", esbuildStarted)
	if bp := backendPluginOnLoadMetrics(b.buildPlugin); bp != nil {
		bp.LogOnLoadMetrics("build")
	}

	if len(result.Errors) > 0 {
		var err error
		for _, v := range result.Errors {
			if err == nil {
				if v.Location != nil {
					err = xfmt.Errorf("%s:%d:%d %s, `%s`", v.Location.File, v.Location.Line, v.Location.Column, v.Text, v.Location.LineText)
				} else if v.Text == "" {
					err = xfmt.Errorf("Unknown error")
				} else {
					err = xfmt.Errorf("%s", v.Text)
				}
			} else {
				err = xfmt.Errorf("%s : %w", v.Text, err)
			}
		}
		return nil, err
	}

	parserStarted := time.Now()
	parserResults, err := b.buildPlugin.GetParserResults()
	logBuildSegment(logger, moduleName, "build_parser_results", parserStarted)
	if err != nil {
		return nil, xfmt.Errorf("Error getting parser results: %w", err)
	}

	// Publish build outputs atomically for application bundles.
	// NOTE: dist/apps/<app>/assets is reserved for proto files and is published separately.
	if b.publishDist && b.module.ApplicationStr != "" {
		publishStarted := time.Now()
		for _, out := range result.OutputFiles {
			if out.Path == "" {
				continue
			}
			if err := staging.WriteFileAtomic(out.Path, out.Contents, 0o644); err != nil {
				return nil, xfmt.Errorf("publish build output %s: %w", out.Path, err)
			}
		}
		// Ensure dist/apps/<app> exists even if OutputFiles is empty (defensive).
		runtimeOptions := b.resolvedRuntimeOptions()
		distDir := filepath.Join(runtimeOptions.distPath, "apps", b.module.ApplicationStr)
		if b.distAppDirOverride != "" {
			distDir = b.distAppDirOverride
		}
		_ = os.MkdirAll(distDir, 0o755)
		logBuildSegment(logger, moduleName, "build_publish", publishStarted)
	}

	return module.WithParserResults(&module.BuildResult{
		Module:        b.module,
		EsbuildResult: &result,
	}, parserResults), nil
}

// Check inheritance relationship for models with the same name
func (b *ModuleBuilder) checkInheritanceChain(models []*meta.Model, pathModelMap map[string]*meta.Model) error {
	if len(models) <= 1 {
		return nil
	}

	byPath := make(map[string]*meta.Model, len(models))
	adj := make(map[string][]string, len(models))
	for _, m := range models {
		byPath[m.Path] = m
		adj[m.Path] = []string{}
	}

	for _, m := range models {
		if m.Extends == "" {
			continue
		}
		parent, ok := pathModelMap[m.Extends]
		if !ok || parent == nil || parent.Name != m.Name {
			continue
		}
		if _, ok := byPath[parent.Path]; !ok {
			continue
		}
		adj[m.Path] = append(adj[m.Path], parent.Path)
		adj[parent.Path] = append(adj[parent.Path], m.Path)
	}

	required := make(map[string]bool, len(models))
	for _, m := range models {
		if m.Extends != "" || len(adj[m.Path]) > 0 {
			required[m.Path] = true
		}
	}

	if len(required) <= 1 {
		return nil
	}

	visited := make(map[string]bool, len(models))
	start := ""
	for _, m := range models {
		if required[m.Path] {
			start = m.Path
			break
		}
	}
	if start == "" {
		return nil
	}
	queue := []string{start}
	visited[start] = true
	for len(queue) > 0 {
		path := queue[0]
		queue = queue[1:]
		for _, next := range adj[path] {
			if visited[next] {
				continue
			}
			visited[next] = true
			queue = append(queue, next)
		}
	}

	for _, m := range models {
		if required[m.Path] && !visited[m.Path] {
			return xfmt.Errorf("model %s(extends=%s) and %s(extends=%s) have same name but are not in the same inheritance component",
				start, byPath[start].Extends, m.Path, m.Extends)
		}
	}

	return nil
}

func (b *ModuleBuilder) checkCircularDependency(
	model *meta.Model,
	pathModelMap map[string]*meta.Model,
	visited map[string]bool,
) error {
	// If the model is nil or has no inheritance relationship, return nil
	if model == nil || model.Extends == "" {
		return nil
	}

	// Create a unique identifier for the model using the format "name:path"
	modelKey := fmt.Sprintf("%s:%s", model.Name, model.Path)

	// If the model has already been visited, a circular dependency is detected
	if visited[modelKey] {
		return xfmt.Errorf("circular dependency detected for model %s", model.Name)
	}

	// Mark the current model as visited
	visited[modelKey] = true

	// Find the parent model from pathModelMap
	parentModel := pathModelMap[model.Extends]
	if parentModel == nil {
		// If the parent model is not found, it is not in the current build result, so stop checking
		return nil
	}

	// Recursively check the parent model
	return b.checkCircularDependency(parentModel, pathModelMap, visited)
}

func (b *ModuleBuilder) validate(buildResult *module.BuildResult) error {
	// 1. Group models by name
	modelMap := make(map[string][]*meta.Model)
	// 2. Create a mapping from path to model for quick parent model lookup
	pathModelMap := make(map[string]*meta.Model)

	for _, result := range module.ParserResults(buildResult) {
		if result.Model != nil {
			modelMap[result.Model.Name] = append(modelMap[result.Model.Name], result.Model)
			pathModelMap[result.Model.Path] = result.Model
		}
	}

	// 2. Validate inheritance relationships
	for _, sameNameModels := range modelMap {
		// Check the inheritance chain for models with the same name
		if len(sameNameModels) > 1 {
			if err := b.checkInheritanceChain(sameNameModels, pathModelMap); err != nil {
				return xfmt.Errorf("invalid inheritance chain for models %v: %w", sameNameModels, err)
			}
		}

		// Check for circular dependencies
		for _, model := range sameNameModels {
			visited := make(map[string]bool)
			if err := b.checkCircularDependency(model, pathModelMap, visited); err != nil {
				return xfmt.Errorf("circular dependency detected for model %s: %w", model.Path, err)
			}
		}
	}

	if err := b.validateInjectAppModels(buildResult); err != nil {
		return err
	}

	return nil
}

func (b *ModuleBuilder) persist(buildResult *module.BuildResult) error {
	mod := buildResult.Module
	moduleName := ""
	if mod != nil {
		moduleName = strings.TrimSpace(mod.Name)
	}
	logger := (*slog.Logger)(nil)
	if b.runtimeScope != nil {
		logger = b.runtimeScope.Logger()
	}

	// Ensure mutates ServiceEntryPoint in memory for the build round only.
	// Revert before Save so DB stays package.json-sourced; cold builds re-Ensure.
	prepareStarted := time.Now()
	if b.injectSession != nil {
		b.injectSession.RevertEnsuredServiceEntry()
	}

	if err := b.supersedeInjectAppModels(); err != nil {
		return err
	}

	// update module application id
	if mod.ApplicationStr != "" {
		var app *meta.Application
		if result := b.runtimeScope.Session().Where("name = ?", mod.ApplicationStr).Take(&app); result.Error != nil {
			if !errors.Is(result.Error, gorm.ErrRecordNotFound) {
				return xfmt.Errorf("error getting application by name: %w", result.Error)
			}
		}

		if app.Id.String != "" {
			mod.ApplicationId = app.Id
			mod.Application = app
		} else {
			mod.Application = &meta.Application{Name: mod.ApplicationStr}
		}
	}

	// save parser results
	for _, result := range module.ParserResults(buildResult) {
		if result.Model == nil {
			continue
		}
		// only save models that are in the same path as the module
		if pathWithinModuleRoot(result.Path, mod.Path) {
			mod.Models = append(mod.Models, result.Model)
		}
	}
	logPersistSegment(logger, moduleName, "prepare", prepareStarted)

	// EDS-2: persist declaration-only raw rows (no parent-chain materialize into DB).
	// save module
	// Avoid writing many2many join rows here; dependency graph is managed by ModuleManager.
	moduleRowStarted := time.Now()
	if err := persistModuleRow(b.runtimeScope.Session().DB, mod); err != nil {
		return xfmt.Errorf("error saving module: %w", err)
	}
	logPersistSegment(logger, moduleName, "module_row", moduleRowStarted)

	if mod.Id.Valid {
		if err := b.persistModuleModels(mod.Id.String, mod.Models); err != nil {
			return xfmt.Errorf("error persisting module models: %w", err)
		}
	}
	// Drop in-memory trees so a later Module.Save cannot cascade-create meta_model shells.
	mod.Models = nil

	return nil
}

// logPersistSegment records one Persist sub-phase for install perf diagnosis.
func logPersistSegment(logger *slog.Logger, moduleName, segment string, started time.Time) {
	if logger == nil || started.IsZero() {
		return
	}
	moduleName = strings.TrimSpace(moduleName)
	segment = strings.TrimSpace(segment)
	if segment == "" {
		return
	}
	attrs := []any{
		"segment", segment,
		"duration_ms", time.Since(started).Milliseconds(),
	}
	if moduleName != "" {
		attrs = append(attrs, "module", moduleName)
	}
	logger.Debug("module persist segment completed", attrs...)
}

// logBuildSegment records one BuildWithoutPersist sub-phase for install perf diagnosis.
func logBuildSegment(logger *slog.Logger, moduleName, segment string, started time.Time) {
	if logger == nil || started.IsZero() {
		return
	}
	moduleName = strings.TrimSpace(moduleName)
	segment = strings.TrimSpace(segment)
	if segment == "" {
		return
	}
	attrs := []any{
		"segment", segment,
		"duration_ms", time.Since(started).Milliseconds(),
	}
	if moduleName != "" {
		attrs = append(attrs, "module", moduleName)
	}
	logger.Debug("module build segment completed", attrs...)
}

func (b *ModuleBuilder) buildSegmentLogger() (*slog.Logger, string) {
	if b == nil {
		return nil, ""
	}
	moduleName := ""
	if b.module != nil {
		moduleName = strings.TrimSpace(b.module.Name)
	}
	if b.runtimeScope == nil {
		return nil, moduleName
	}
	return b.runtimeScope.Logger(), moduleName
}

func backendPluginOnLoadMetrics(plugin esbplugins.EsbPlugin) *internalbackendplugin.BackendPlugin {
	bp, _ := plugin.(*internalbackendplugin.BackendPlugin)
	return bp
}

// persistModuleRow writes the module row with SQLite lock retry (overridable in tests).
var persistModuleRow = func(db *gorm.DB, mod *meta.Module) error {
	return sqliteretry.WithLockRetry(func() error {
		return db.Omit("Dependencies", "Dependents", "Models").Save(mod).Error
	})
}

func (b *ModuleBuilder) persistModuleModels(moduleID string, models []*meta.Model) error {
	moduleID = strings.TrimSpace(moduleID)
	if moduleID == "" {
		return nil
	}
	db := b.runtimeScope.Session()
	moduleName := ""
	if b.module != nil {
		moduleName = strings.TrimSpace(b.module.Name)
	}
	logger := (*slog.Logger)(nil)
	if b.runtimeScope != nil {
		logger = b.runtimeScope.Logger()
	}

	declsStarted := time.Now()
	keys, err := modmeta.ReplaceModuleDeclarations(db.DB, moduleID, models)
	if err != nil {
		return err
	}
	logPersistSegment(logger, moduleName, "declarations", declsStarted)

	// Supersede may have deleted cross-module generated decls; include those keys in the
	// single FlushEffective at this persist boundary (EDS-opt-2).
	if b.injectSession != nil && b.module != nil {
		app := strings.TrimSpace(b.module.ApplicationStr)
		if app != "" {
			for _, spec := range b.injectSession.Registry().Specs() {
				if b.injectSession.Plan(spec.ModelName).SupersedeInject {
					keys = append(keys, modmeta.LogicalKey{Application: app, Name: spec.ModelName})
				}
			}
		}
	}

	flushStarted := time.Now()
	if err := modmeta.FlushEffective(db.DB, keys); err != nil {
		return xfmt.Errorf("flush effective models: %w", err)
	}
	logPersistSegment(logger, moduleName, "flush_effective", flushStarted)
	return nil
}

func (b *ModuleBuilder) Build() (*module.BuildResult, error) {
	buildResult, err := b.BuildWithoutPersist()
	if err != nil {
		return nil, err
	}
	if err := b.Persist(buildResult); err != nil {
		return nil, err
	}
	return buildResult, nil
}

// BuildWithoutPersist compiles and validates the module without writing Module /
// Model rows. Call Persist inside a short commit transaction afterward.
func (b *ModuleBuilder) BuildWithoutPersist() (*module.BuildResult, error) {
	logger, moduleName := b.buildSegmentLogger()

	// 1. prebuild for parse original model extends
	prebuildStarted := time.Now()
	prebuildResult, err := b.prebuild()
	logBuildSegment(logger, moduleName, "prebuild", prebuildStarted)
	if err != nil {
		return nil, xfmt.Errorf("error prebuilding: %w", err)
	}

	// 1b. FieldDefault / AppSetting / TranslationTerm C2 Decide / Inject
	injectStarted := time.Now()
	err = b.injectAppModels(prebuildResult)
	logBuildSegment(logger, moduleName, "inject_app_models", injectStarted)
	if err != nil {
		return nil, err
	}

	// 2. recompute and modify file content for model extends
	updateStarted := time.Now()
	err = b.updatePrebuildResult(prebuildResult)
	logBuildSegment(logger, moduleName, "update_prebuild", updateStarted)
	if err != nil {
		b.releaseInjectSchedules()
		return nil, xfmt.Errorf("error generating content: %w", err)
	}

	// 3. build for output
	buildStarted := time.Now()
	buildResult, err := b.build(prebuildResult)
	logBuildSegment(logger, moduleName, "build", buildStarted)
	if err != nil {
		b.releaseInjectSchedules()
		return nil, xfmt.Errorf("error building: %w", err)
	}

	// 4. validate models
	validateStarted := time.Now()
	err = b.validate(buildResult)
	logBuildSegment(logger, moduleName, "validate", validateStarted)
	if err != nil {
		b.releaseInjectSchedules()
		return nil, xfmt.Errorf("error validating: %w", err)
	}

	// Revert Ensure'd ServiceEntryPoint after a successful build round so
	// forCommitScope / Persist do not persist a virtual path or recreate a
	// builder whose entryPoint points at a non-existent disk file.
	if b.injectSession != nil {
		b.injectSession.RevertEnsuredServiceEntry()
	}

	return buildResult, nil
}

// Persist writes the compiled build result (Module / Model) using the
// builder's ambient session. Intended for a short Required commit window.
func (b *ModuleBuilder) Persist(buildResult *module.BuildResult) error {
	if err := b.persist(buildResult); err != nil {
		b.releaseInjectSchedules()
		return xfmt.Errorf("error persisting build result: %w", err)
	}
	// DB now holds FieldDefault / AppSetting (or none was claimed); drop process-local claims.
	b.releaseInjectSchedules()
	return nil
}

// Bundle runs the build pipeline but does NOT validate/persist meta models.
// This is intended for application-stage bundling where DB/IR is already correct.
func (b *ModuleBuilder) Bundle() (*module.BuildResult, error) {
	// Bundle never persists meta; always release any NeedInject process claim.
	defer b.releaseInjectSchedules()

	prebuildResult, err := b.prebuild()
	if err != nil {
		return nil, xfmt.Errorf("error prebuilding: %w", err)
	}

	if err := b.injectAppModels(prebuildResult); err != nil {
		return nil, err
	}

	if err := b.updatePrebuildResult(prebuildResult); err != nil {
		return nil, xfmt.Errorf("error generating content: %w", err)
	}

	buildResult, err := b.build(prebuildResult)
	if err != nil {
		return nil, xfmt.Errorf("error building: %w", err)
	}

	return buildResult, nil
}

// BundleToDirCtx runs Bundle but writes dist outputs into distAppDir.
// Intended for pipeline-managed staging (pipeline will commit/replace dist/<app>).
func (b *ModuleBuilder) BundleToDirCtx(ctx context.Context, distAppDir string) (*module.BuildResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	default:
	}
	restore := b.bindRuntimeState(ctx)
	defer restore()

	prev := b.distAppDirOverride
	b.distAppDirOverride = distAppDir
	defer func() { b.distAppDirOverride = prev }()
	return b.Bundle()
}

func NewModuleBuilder(runtimeScope scope.Scope, jsExecutor jsexecutor.ScriptExecutor, module *meta.Module, entryPoint string, opts ...func(*ModuleBuilder)) module.Builder {
	b := &ModuleBuilder{
		runtimeScope:    runtimeScope,
		runtimeOptions:  newRuntimeOptions(scope.PathsRuntimeOptions{}, false, scope.AuthRuntimeOptions{}, false, scope.TaskRuntimeOptions{}, false, scope.CompileRuntimeOptions{}, false, scope.RuntimeEnvironmentOptions{}, false),
		jsExecutor:      jsExecutor,
		module:          module,
		entryPoint:      entryPoint,
		publishDist:     true,
		outFileName:     "index.js",
		globalName:      module.ApplicationStr,
		tsParserFactory: backendtsparser.NewTsParser,
	}

	for _, opt := range opts {
		opt(b)
	}

	if b.prebuildPlugin == nil {
		b.prebuildPlugin = internalbackendplugin.NewBackendPlugin(runtimeScope, module, entryPoint)
	}
	if b.buildPlugin == nil {
		b.buildPlugin = internalbackendplugin.NewBackendPlugin(runtimeScope, module, entryPoint)
	}
	if b.runtimeScope != nil {
		b.runtimeOptions = runtimeOptionsFromScope(b.runtimeScope)
	}

	return b
}

func WithPrebuildPlugin(plugin esbplugins.EsbPlugin) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.prebuildPlugin = plugin
	}
}

func WithBuildPlugin(plugin esbplugins.EsbPlugin) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.buildPlugin = plugin
	}
}

func WithPublishDist(publish bool) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.publishDist = publish
	}
}

func WithOutFileName(name string) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.outFileName = name
	}
}

func WithGlobalName(name string) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.globalName = name
	}
}

// WithInjectRegistry sets the inject Spec/claim registry for this builder.
// If omitted, ensureInjectSession uses injectappmodel.DefaultRegistry().
func WithInjectRegistry(reg *injectappmodel.Registry) func(*ModuleBuilder) {
	return func(b *ModuleBuilder) {
		b.injectRegistry = reg
	}
}
