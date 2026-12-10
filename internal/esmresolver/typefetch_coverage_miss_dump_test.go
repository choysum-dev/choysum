// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"os"
	"strings"
	"testing"
)

// TestTypefetchDumpRemainingMisses 在带 coverprofile 时输出 typefetch 仍未执行的语句行（PR #871 补缺清单）。
// 运行：go test ./internal/esmresolver -run DumpRemainingMisses -covermode=atomic -coverprofile=/tmp/esm.cover
func TestTypefetchDumpRemainingMisses(t *testing.T) {
	profile := strings.TrimSpace(os.Getenv("TYPEFETCH_COVER_PROFILE"))
	if profile == "" {
		t.Skip("set TYPEFETCH_COVER_PROFILE to a coverprofile from go test -coverprofile")
	}
	data, err := os.ReadFile(profile)
	if err != nil {
		t.Fatal(err)
	}
	const needle = "internal/esmresolver/typefetch.go:"
	var lines []string
	for _, line := range strings.Split(string(data), "\n") {
		if !strings.HasPrefix(line, "github.com") || !strings.Contains(line, needle) {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) < 3 || parts[2] != "0" {
			continue
		}
		loc := strings.Split(line, needle)
		if len(loc) < 2 {
			continue
		}
		lineNo := strings.SplitN(loc[1], ".", 2)[0]
		lines = append(lines, lineNo)
	}
	if len(lines) == 0 {
		t.Log("typefetch.go atomic 覆盖率：无零计数语句块（100%）")
		return
	}
	t.Logf("typefetch.go 仍未覆盖的语句行（共 %d 块）：%s", len(lines), strings.Join(lines, ","))
}
