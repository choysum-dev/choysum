// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	tsparser "github.com/buke/typescript-go-internal/v7/pkg/parser"
)

// esmTempFile is the minimal temp-writer surface used by atomic write paths.
type esmTempFile interface {
	Name() string
	Write([]byte) (int, error)
	Close() error
}

var (
	jsonMarshalIndentLockfileFn          = json.MarshalIndent
	osRenameEsmFn                        = os.Rename
	osStatEsmFn                          = os.Stat
	osCreateTempEsmFn                    = defaultOsCreateTempEsm
	osChmodEsmFn                         = os.Chmod
	osRemoveEsmFn                        = os.Remove
	osMkdirAllEsmFn                      = os.MkdirAll
	osWriteFileEsmFn                     = os.WriteFile
	osReadFileEsmFn                      = os.ReadFile
	httpNewRequestWithContextTypeFetchFn = http.NewRequestWithContext
	typeFetchRetryNormalizeAttemptsFn    = defaultTypeFetchRetryNormalizeAttempts
	resolverUpstreamInternalPathPartsFn  = defaultResolverUpstreamInternalPathParts
	typeFetchParseSourceFileFn           = defaultTypeFetchParseSourceFile
	ambientModuleFileFindIndexFn         = defaultAmbientModuleFileFindIndex
	typeModuleAugmentationSubmatchFn     = defaultTypeModuleAugmentationSubmatch
	isLocalFilesystemPathFn              = defaultIsLocalFilesystemPath
	filepathVolumeNameFn                 = filepath.VolumeName
	// typeFetchImportSpanPosAdjustFn may rewrite span bounds in TS import/reference scans (tests).
	typeFetchImportSpanPosAdjustFn  func(start, end, contentLen int) (int, int)
	typeFetchRefSpanAdjustFn        func(start, end, contentLen int) (int, int)
	reconcileModulesTsconfigStockFn = reconcileModulesTsconfigStock
)

func defaultIsLocalFilesystemPath(path string) bool {
	return isLocalFilesystemPath(path)
}

func defaultResolverUpstreamInternalPathParts(path string) []string {
	return strings.SplitN(strings.TrimPrefix(path, "/"), "/", 2)
}

func defaultTypeFetchRetryNormalizeAttempts(attempts int) int {
	if attempts <= 0 {
		return 1
	}
	return attempts
}

func defaultOsCreateTempEsm(dir, pattern string) (esmTempFile, error) {
	return os.CreateTemp(dir, pattern)
}

func defaultTypeFetchParseSourceFile(opts tsast.SourceFileParseOptions, content string, scriptKind tscore.ScriptKind) *tsast.SourceFile {
	return tsparser.ParseSourceFile(opts, content, scriptKind)
}

func defaultAmbientModuleFileFindIndex(content string) []int {
	return ambientModuleFilePattern.FindStringSubmatchIndex(content)
}

func defaultTypeModuleAugmentationSubmatch(match string) []string {
	return typeModuleAugmentationURLPattern.FindStringSubmatch(match)
}

func init() {
	resetEsmresolverCoverageHookDefaults()
}

func resetEsmresolverCoverageHookDefaults() {
	jsonMarshalIndentLockfileFn = json.MarshalIndent
	osRenameEsmFn = os.Rename
	osStatEsmFn = os.Stat
	osCreateTempEsmFn = defaultOsCreateTempEsm
	osChmodEsmFn = os.Chmod
	osRemoveEsmFn = os.Remove
	osMkdirAllEsmFn = os.MkdirAll
	osWriteFileEsmFn = os.WriteFile
	osReadFileEsmFn = os.ReadFile
	httpNewRequestWithContextTypeFetchFn = http.NewRequestWithContext
	typeFetchRetryNormalizeAttemptsFn = defaultTypeFetchRetryNormalizeAttempts
	resolverUpstreamInternalPathPartsFn = defaultResolverUpstreamInternalPathParts
	typeFetchParseSourceFileFn = defaultTypeFetchParseSourceFile
	ambientModuleFileFindIndexFn = defaultAmbientModuleFileFindIndex
	typeModuleAugmentationSubmatchFn = defaultTypeModuleAugmentationSubmatch
	isLocalFilesystemPathFn = defaultIsLocalFilesystemPath
	filepathVolumeNameFn = filepath.VolumeName
	typeFetchImportSpanPosAdjustFn = nil
	typeFetchRefSpanAdjustFn = nil
	reconcileModulesTsconfigStockFn = reconcileModulesTsconfigStock
}
