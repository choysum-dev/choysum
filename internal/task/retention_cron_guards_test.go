// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCloneTaskRetentionEntryNilDefaultsAndPolicies(t *testing.T) {
	got := cloneTaskRetentionEntry(nil, nil)
	if got == nil || got.Overrides == nil || len(got.Overrides) != 0 {
		t.Fatalf("nil clone = %#v", got)
	}

	entry := &config.TaskRetentionEntry{TaskRetentionPolicy: config.TaskRetentionPolicy{SucceededDays: 1}}
	defaults := &config.TaskRetentionEntry{Overrides: map[string]*config.TaskRetentionPolicy{
		"keep": {SucceededDays: 3},
		"skip": nil,
	}}
	got = cloneTaskRetentionEntry(entry, defaults)
	if got.SucceededDays != 1 {
		t.Fatalf("succeeded days = %d", got.SucceededDays)
	}
	kept := got.Overrides["keep"]
	if kept == nil || kept.SucceededDays != 3 {
		t.Fatalf("keep override = %#v", kept)
	}
	if _, ok := got.Overrides["skip"]; ok {
		t.Fatal("nil override was copied")
	}
	if kept == defaults.Overrides["keep"] {
		t.Fatal("override was not copied")
	}
	kept.SucceededDays = 9
	if defaults.Overrides["keep"].SucceededDays != 3 {
		t.Fatalf("default override changed to %d", defaults.Overrides["keep"].SucceededDays)
	}
}

func TestNilDispatcherAndSchedulerDefaults(t *testing.T) {
	opts := (*Dispatcher)(nil).resolvedRuntimeOptions()
	if !opts.initialized || opts.dispatchMaxConcurrency != 20 || opts.dispatchDefaultMaxAttempts != 1 {
		t.Fatalf("dispatcher defaults = %+v", opts)
	}
	scheduler := (*Scheduler)(nil)
	if !scheduler.allowScheduleEnqueue(time.Now()) {
		t.Fatal("nil scheduler rejected enqueue")
	}
	if scheduler.defaultMaxAttempts() != 1 {
		t.Fatalf("max attempts = %d", scheduler.defaultMaxAttempts())
	}
	mustNotPanic(t, "emitMetric", func() {
		(&Scheduler{}).emitMetric("task_guard", map[string]any{})
	})
	mustNotPanic(t, "publishDispatchWakeup", func() {
		(&Scheduler{}).publishDispatchWakeup(context.Background(), "guard")
	})
}

func mustNotPanic(t *testing.T, name string, fn func()) {
	t.Helper()
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("%s panicked: %v", name, r)
		}
	}()
	fn()
}

func TestParseCronExprFieldErrors(t *testing.T) {
	cases := []string{
		"bad * * * *",
		"* bad * * *",
		"* * bad * *",
		"* * * bad *",
		"* * * * bad",
	}
	for _, expr := range cases {
		if _, err := parseCronExpr(expr); err == nil {
			t.Fatalf("%q parsed", expr)
		}
	}
	if _, err := parseCronField("x-1", 0, 59); err == nil || !strings.Contains(err.Error(), "invalid syntax") {
		t.Fatalf("start = %v", err)
	}
	if _, err := parseCronField("1-x", 0, 59); err == nil || !strings.Contains(err.Error(), "invalid syntax") {
		t.Fatalf("end = %v", err)
	}
	original := cronFieldRangeParts
	t.Cleanup(func() { cronFieldRangeParts = original })
	cronFieldRangeParts = func(string, string, int) []string { return []string{"only"} }
	if _, err := parseCronField("1-2", 0, 59); err == nil || !strings.Contains(err.Error(), "invalid range") {
		t.Fatalf("split override = %v", err)
	}
}
