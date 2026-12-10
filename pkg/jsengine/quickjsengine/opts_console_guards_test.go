// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"bytes"
	"log/slog"
	"testing"
)

func TestLogConsoleMessageUsesDefaultLoggerWhenNil(t *testing.T) {
	var buf bytes.Buffer
	defaultLogger := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo})))
	t.Cleanup(func() { slog.SetDefault(defaultLogger) })

	logConsoleMessage(nil, slog.LevelInfo, "log", "hello")
	records := decodeConsoleRecords(t, buf.String())
	if len(records) != 1 || records[0]["console_text"] != "hello" {
		t.Fatalf("records = %#v", records)
	}
}
