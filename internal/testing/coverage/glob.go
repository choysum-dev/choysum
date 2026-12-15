// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package coverage

import (
	"strings"
)

// matchCoverageGlob is a minimal nyc/minimatch-style matcher for coverage
// include/exclude patterns. It supports `**`, `*`, and `?`. Paths are compared
// with forward slashes; leading `./` is stripped.
func matchCoverageGlob(pattern, path string) bool {
	pattern = strings.TrimSpace(pattern)
	path = strings.TrimSpace(path)
	if pattern == "" {
		return false
	}
	pattern = strings.ReplaceAll(pattern, "\\", "/")
	path = strings.ReplaceAll(path, "\\", "/")
	path = strings.TrimPrefix(path, "./")
	pattern = strings.TrimPrefix(pattern, "./")

	// Match the full path only (nyc/minimatch semantics for bare basenames:
	// `service.ts` matches a repo-root file, not every nested `**/service.ts`).
	return matchGlobSegments(splitGlob(pattern), splitGlob(path))
}

func splitGlob(s string) []string {
	s = strings.Trim(s, "/")
	if s == "" {
		return nil
	}
	return strings.Split(s, "/")
}

func matchGlobSegments(pattern, path []string) bool {
	return matchGlobAt(pattern, path, 0, 0)
}

func matchGlobAt(pattern, path []string, pi, si int) bool {
	for pi < len(pattern) || si < len(path) {
		if pi < len(pattern) && pattern[pi] == "**" {
			if pi+1 == len(pattern) {
				return true
			}
			for k := si; k <= len(path); k++ {
				if matchGlobAt(pattern, path, pi+1, k) {
					return true
				}
			}
			return false
		}
		if pi >= len(pattern) || si >= len(path) {
			return false
		}
		if !matchGlobPart(pattern[pi], path[si]) {
			return false
		}
		pi++
		si++
	}
	return true
}

func matchGlobPart(pattern, part string) bool {
	if pattern == "*" {
		return true
	}
	i, j := 0, 0
	for i < len(pattern) && j < len(part) {
		switch pattern[i] {
		case '*':
			if i+1 == len(pattern) {
				return true
			}
			for k := j; k <= len(part); k++ {
				if matchGlobPart(pattern[i+1:], part[k:]) {
					return true
				}
			}
			return false
		case '?':
			i++
			j++
		default:
			if pattern[i] != part[j] {
				return false
			}
			i++
			j++
		}
	}
	for i < len(pattern) && pattern[i] == '*' {
		i++
	}
	return i == len(pattern) && j == len(part)
}

func pathMatchesAnyGlob(path string, globs []string) bool {
	for _, g := range globs {
		if matchCoverageGlob(g, path) {
			return true
		}
	}
	return false
}

// defaultCoverageExcludes mirrors nycCommonArgs defaults, plus toolchain hosts.
func defaultCoverageExcludes() []string {
	return []string{
		"**/*.test.ts",
		"**/*.d.ts",
		"**/.choysum/**",
		"**/dist/**",
		"**/node_modules/**",
		// FE Vue mount / unit / e2e / rpc host scripts and generate dist sources.
		"pkg/jsengine/scripts/**",
	}
}

func mergeExcludeGlobs(extra []string) []string {
	out := append([]string{}, defaultCoverageExcludes()...)
	for _, e := range extra {
		for _, p := range SplitCoverageGlobs(e) {
			if p != "" {
				out = append(out, p)
			}
		}
	}
	return out
}

func coveragePathIncluded(path string, includes, excludes []string) bool {
	path = strings.ReplaceAll(path, "\\", "/")
	if pathMatchesAnyGlob(path, excludes) {
		return false
	}
	if len(includes) == 0 {
		return true
	}
	return pathMatchesAnyGlob(path, includes)
}

// coveragePathExcluded is true when the path used for reporting matches an
// exclude glob (exclude wins before include OR semantics).
//
// Relative report paths (e.g. modules/audit/service/x.ts after remapping a
// temp-workspace Istanbul key) are matched against relative exclude globs
// only. Absolute exclude globs (leading "/") may still match abs. Relative
// globs such as **/.choysum/** must not match remapped paths via abs temp
// keys under ~/.choysum/tmp (that emptied CI BE lcov.info).
func coveragePathExcluded(rel, abs string, excludes []string) bool {
	rel = strings.ReplaceAll(rel, "\\", "/")
	abs = strings.ReplaceAll(abs, "\\", "/")
	if pathMatchesAnyGlob(rel, excludes) {
		return true
	}
	if rel != "" && !strings.HasPrefix(rel, "/") {
		for _, g := range excludes {
			if abs != "" && strings.HasPrefix(g, "/") && matchCoverageGlob(g, abs) {
				return true
			}
		}
		return false
	}
	return abs != "" && pathMatchesAnyGlob(abs, excludes)
}
