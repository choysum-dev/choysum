// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendplugin

import (
	"path/filepath"
	"strings"
)

var backendPluginFilepathRelFn = filepath.Rel

type backendPluginContentEdit struct {
	rawPos int
	delta  int
}

type backendPluginContentState struct {
	content string
	edits   []backendPluginContentEdit
}

func backendPluginMapRawOffsetToCurrent(state *backendPluginContentState, rawPos int) int {
	currentPos := rawPos
	for _, edit := range state.edits {
		if rawPos >= edit.rawPos {
			currentPos += edit.delta
		}
	}
	return currentPos
}

func backendPluginApplyRawInsertion(state *backendPluginContentState, rawPos int, text string) bool {
	insertPos := backendPluginMapRawOffsetToCurrent(state, rawPos)
	if insertPos <= 0 || insertPos > len(state.content) {
		return false
	}

	state.content = state.content[:insertPos] + text + state.content[insertPos:]
	state.edits = append(state.edits, backendPluginContentEdit{rawPos: rawPos, delta: len(text)})
	return true
}

func backendPluginModuleNameFromPath(path string, modulesPath string) string {
	normalizedModulesPath := normalizeBackendPluginPath(modulesPath)
	if normalizedModulesPath == "" {
		return ""
	}
	normalizedPath := normalizeBackendPluginPath(path)
	if normalizedPath == "" {
		return ""
	}
	rel, err := backendPluginFilepathRelFn(normalizedModulesPath, normalizedPath)
	if err != nil {
		return ""
	}
	rel = filepath.ToSlash(rel)
	if strings.HasPrefix(rel, "../") || rel == ".." {
		return ""
	}
	parts := strings.Split(rel, "/")
	return strings.TrimSpace(parts[0])
}

func backendPluginRecordQueryPath(path string, queryPathSet map[string]struct{}, queryPaths *[]string) {
	path = strings.TrimSpace(path)
	if path == "" {
		return
	}
	if _, ok := queryPathSet[path]; ok {
		return
	}
	queryPathSet[path] = struct{}{}
	*queryPaths = append(*queryPaths, path)
}

func backendPluginApplyRawReplacement(state *backendPluginContentState, rawStart int, rawEnd int, replacement string) bool {
	if rawStart < 0 || rawEnd <= rawStart {
		return false
	}

	start := backendPluginMapRawOffsetToCurrent(state, rawStart)
	end := backendPluginMapRawOffsetToCurrent(state, rawEnd)
	if start < 0 || end <= start || end > len(state.content) {
		return false
	}

	state.content = state.content[:start] + replacement + state.content[end:]
	state.edits = append(state.edits, backendPluginContentEdit{rawPos: rawEnd, delta: len(replacement) - (rawEnd - rawStart)})
	return true
}
