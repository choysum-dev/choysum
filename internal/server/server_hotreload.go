// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/pkg/oerrors"
)

// choyTailwindGeneratedCSSName matches the kit Tailwind emit basename under
// <default_choysum_path>/generated/styles. Kept in sync with web build.
const choyTailwindGeneratedCSSName = "choy-tailwind.generated.css"

// hotreloadLeaseRetryBase is the first backoff after module_management LEASE_CONFLICT.
// CLI upgrade / overlapping hotreload hold the lease briefly; waiting the full
// 60s TTL (retry_after_ms) would strand deferred module saves.
var hotreloadLeaseRetryBase = 500 * time.Millisecond

// hotreloadLeaseRetryMax caps automatic requeues after LEASE_CONFLICT.
// Zero disables retries (tests that only assert the defer path).
var hotreloadLeaseRetryMax = 8

// shouldIgnoreWatchPath reports paths that must not trigger module Upgrade.
// Kit Tailwind atomic writes under generated/styles (and legacy modules kit
// styles leftovers) run during install/web_build; upgrading on those events
// races the module_management lease and must be skipped.
// Unit/FE test sources are also ignored: they do not need a module Upgrade and
// often fire right after a product-file save, colliding with the same lease.
// Editor atomic-save temps (extensionless XX* basenames) are ignored so they
// do not consume hotreload queue slots alongside the real target file.
// Module i18n/*.pot files are extract artifacts only (import reads *.po); pot
// saves must not occupy the upgrade queue ahead of real po/code changes.
func shouldIgnoreWatchPath(path string) bool {
	base := filepath.Base(path)
	lowerBase := strings.ToLower(base)
	switch {
	case strings.HasSuffix(lowerBase, ".test.ts"),
		strings.HasSuffix(lowerBase, ".test.tsx"),
		strings.HasSuffix(lowerBase, ".test.js"),
		strings.HasSuffix(lowerBase, ".test.jsx"),
		strings.HasSuffix(lowerBase, ".spec.ts"),
		strings.HasSuffix(lowerBase, ".spec.tsx"),
		strings.HasSuffix(lowerBase, ".spec.js"),
		strings.HasSuffix(lowerBase, ".spec.jsx"):
		return true
	}

	if isEditorAtomicTempBasename(base) {
		return true
	}
	if isModuleI18nPotWatchPath(path) {
		return true
	}
	return isChoyTailwindGeneratedWatchPath(path)
}

// isModuleI18nDirWatchPath reports files directly under a module i18n/ directory.
func isModuleI18nDirWatchPath(path string) bool {
	slash := filepath.ToSlash(filepath.Clean(path))
	dir := filepath.ToSlash(filepath.Dir(slash))
	return dir == "i18n" || strings.HasSuffix(dir, "/i18n")
}

// isModuleI18nPotWatchPath reports modules/*/i18n/*.pot (extract catalogs).
func isModuleI18nPotWatchPath(path string) bool {
	base := strings.ToLower(filepath.Base(path))
	return strings.HasSuffix(base, ".pot") && isModuleI18nDirWatchPath(path)
}

// isModuleI18nPoWatchPath reports modules/*/i18n/*.po (packaged terminology).
func isModuleI18nPoWatchPath(path string) bool {
	base := strings.ToLower(filepath.Base(path))
	return strings.HasSuffix(base, ".po") && isModuleI18nDirWatchPath(path)
}

// isEditorAtomicTempBasename matches editor atomic-write temps such as
// XXMoksr9 / XXd1jJQ9: no extension, XX prefix, short alphanumeric name.
func isEditorAtomicTempBasename(base string) bool {
	if base == "" || base == "." || base == ".." {
		return false
	}
	if filepath.Ext(base) != "" {
		return false
	}
	if len(base) < 4 || len(base) > 16 {
		return false
	}
	if !strings.HasPrefix(base, "XX") && !strings.HasPrefix(base, "xx") {
		return false
	}
	for i := 0; i < len(base); i++ {
		c := base[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		default:
			return false
		}
	}
	return true
}

func isChoyTailwindGeneratedWatchPath(path string) bool {
	base := filepath.Base(path)
	isTmp := strings.HasPrefix(base, ".choy-tailwind-") && strings.HasSuffix(base, ".tmp")
	isCSS := base == choyTailwindGeneratedCSSName
	if !isTmp && !isCSS {
		return false
	}
	slash := filepath.ToSlash(filepath.Clean(path))
	// Current emit: <defaultChoysumPath>/generated/styles/... (+ atomic tmp).
	if isWorkspaceGeneratedStylesWatchPath(slash) {
		return true
	}
	// Legacy in-module emit (and leftover files during cutover).
	const kitStyles = "modules/web/web/styles"
	dir := filepath.ToSlash(filepath.Dir(path))
	return dir == kitStyles || strings.HasSuffix(dir, "/"+kitStyles)
}

// isWorkspaceGeneratedStylesWatchPath matches DefaultChoysumPath emit layouts.
// Prefer `.choysum/generated/styles/` (works even when the home path contains a
// `/modules/` segment), accept relative `generated/styles/`, and for other
// custom homes ignore only non-module trees.
func isWorkspaceGeneratedStylesWatchPath(slash string) bool {
	if !(strings.Contains(slash, "/generated/styles/") || strings.HasPrefix(slash, "generated/styles/")) {
		return false
	}
	if strings.Contains(slash, "/.choysum/generated/styles/") ||
		strings.HasPrefix(slash, ".choysum/generated/styles/") ||
		strings.HasPrefix(slash, "generated/styles/") {
		return true
	}
	return !isUnderModulesWatchPath(slash)
}

func isUnderModulesWatchPath(slash string) bool {
	return strings.Contains(slash, "/modules/") || strings.HasPrefix(slash, "modules/")
}

// isModuleLeaseConflict reports meta.lock LEASE_CONFLICT through wrapped errors.
func isModuleLeaseConflict(err error) bool {
	return oerrors.Is(err, "meta.lock", "LEASE_CONFLICT")
}

// watchPathAbsFn and watchPathEvalSymlinksFn are production defaults; tests may
// replace them to simulate path resolution failures.
var (
	watchPathAbsFn          = filepath.Abs
	watchPathEvalSymlinksFn = filepath.EvalSymlinks
)

// resolveWatchPath canonicalizes symlinked watch roots and event paths while
// still tolerating missing leaf paths from remove/rename events.
func resolveWatchPath(path string) (string, error) {
	absPath, err := watchPathAbsFn(path)
	if err != nil {
		return "", err
	}
	resolvedPath, err := watchPathEvalSymlinksFn(absPath)
	if err == nil {
		return resolvedPath, nil
	}
	if !os.IsNotExist(err) {
		return "", err
	}

	current := absPath
	missingSegments := []string{}
	for {
		parent := filepath.Dir(current)
		if parent == current {
			return "", err
		}
		missingSegments = append(missingSegments, filepath.Base(current))
		current = parent

		resolvedParent, resolveErr := watchPathEvalSymlinksFn(current)
		if resolveErr == nil {
			for i := len(missingSegments) - 1; i >= 0; i-- {
				resolvedParent = filepath.Join(resolvedParent, missingSegments[i])
			}
			return resolvedParent, nil
		}
		if !os.IsNotExist(resolveErr) {
			return "", resolveErr
		}
	}
}

func isWatchedPath(moduleDir string, file string) (bool, error) {
	relPath, err := filepath.Rel(moduleDir, file)
	if err != nil {
		return false, err
	}
	if relPath == "." {
		return true, nil
	}
	if relPath == ".." || strings.HasPrefix(relPath, ".."+string(os.PathSeparator)) {
		return false, nil
	}
	return true, nil
}

// clearWatchModuleFingerprints drops cached fingerprints for every watch root
// of the module that owns resolvedFile. A failed Upgrade must not leave sibling
// files looking unchanged after a coalesced checkout/restore.
func (s *GRPCWebServer) clearWatchModuleFingerprints(resolvedFile string) {
	if s == nil {
		return
	}
	// Priming stores hashes with set-if-absent. Waiting until that walk
	// finishes keeps a later sibling retry from seeing a restored fingerprint.
	s.hotreload.primeWg.Wait()
	moduleName := s.resolveWatchModule(resolvedFile)
	if moduleName == "" {
		s.hotreload.clearFingerprint(resolvedFile)
		return
	}
	for _, target := range s.hotreload.watchTargetsSnapshot() {
		if target.moduleName != moduleName {
			continue
		}
		s.hotreload.clearFingerprintsUnder(target.root)
	}
}

// resolveWatchModule returns the module name that owns the given resolved
// file path, or "" when no registered watch target contains the file.
// Callers must pass an already-resolved path (e.g. from enqueueWatchEvent).
func (s *GRPCWebServer) resolveWatchModule(resolvedFile string) string {
	if s == nil {
		return ""
	}
	for _, target := range s.hotreload.watchTargetsSnapshot() {
		contained, err := isWatchedPath(target.root, resolvedFile)
		if err != nil {
			continue
		}
		if contained {
			return target.moduleName
		}
	}
	return ""
}
