// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// TestLifecycleDumpRemainingMisses 在带 coverprofile 时汇总仍为 0 的语句块数量（atomic 补缺入口）。
// 运行：go test ./internal/module/lifecycle -run DumpRemainingMisses -covermode=atomic -coverprofile=/tmp/lifecycle.cover
func TestLifecycleDumpRemainingMisses(t *testing.T) {
	profile := strings.TrimSpace(os.Getenv("LIFECYCLE_COVER_PROFILE"))
	if profile == "" {
		t.Skip("set LIFECYCLE_COVER_PROFILE to a coverprofile from go test -coverprofile")
	}
	data, err := os.ReadFile(profile)
	if err != nil {
		t.Fatal(err)
	}
	const prefix = "github.com/choysum-dev/choysum/internal/module/lifecycle/"
	var byFile = map[string]int{}
	for _, line := range strings.Split(string(data), "\n") {
		if !strings.HasPrefix(line, prefix) {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) < 3 || parts[2] != "0" {
			continue
		}
		file := strings.Split(strings.TrimPrefix(line, prefix), ":")[0]
		byFile[file]++
	}
	if len(byFile) == 0 {
		t.Log("module/lifecycle atomic 覆盖率：无零计数语句块（100%）")
		return
	}
	total := 0
	for _, n := range byFile {
		total += n
	}
	t.Logf("lifecycle 未覆盖语句块：共 %d（涉及 %d 个源文件）", total, len(byFile))
	for file, n := range byFile {
		t.Logf("  %s → %s", file, fmt.Sprintf("%d", n))
	}
}
