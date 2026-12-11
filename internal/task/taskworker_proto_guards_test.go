// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"fmt"
	"strings"
	"testing"
)

func TestTaskWorkerMethodMissingServiceAndMethod(t *testing.T) {
	original := taskWorkerProtoContent
	t.Cleanup(func() {
		taskWorkerProtoContent = original
		taskWorkerMu.Lock()
		delete(taskWorkerCache, "empty-svc")
		delete(taskWorkerErrs, "empty-svc")
		delete(taskWorkerCache, "nomethods")
		delete(taskWorkerErrs, "nomethods")
		taskWorkerMu.Unlock()
	})

	taskWorkerProtoContent = func(string) string {
		return `syntax = "proto3"; package empty_svc;`
	}
	if _, err := taskWorkerMethod("empty-svc"); err == nil || !strings.Contains(err.Error(), "missing service") {
		t.Fatalf("empty service error = %v", err)
	}

	taskWorkerProtoContent = func(name string) string {
		return fmt.Sprintf("syntax = \"proto3\";\npackage %s;\nservice TaskWorker {}\n", name)
	}
	if _, err := taskWorkerMethod("nomethods"); err == nil || !strings.Contains(err.Error(), "missing method") {
		t.Fatalf("missing method error = %v", err)
	}
}

func TestTaskWorkerMethodRejectsInvalidPackageName(t *testing.T) {
	const app = "not-a-package"
	first, err := taskWorkerMethod(app)
	if err == nil || first != nil {
		t.Fatalf("taskWorkerMethod(%q) = (%v, %v), want compile error", app, first, err)
	}
	if !strings.Contains(err.Error(), app) && !strings.Contains(strings.ToLower(err.Error()), "syntax") && !strings.Contains(strings.ToLower(err.Error()), "package") {
		t.Fatalf("error = %v, want a proto compile failure", err)
	}

	second, err := taskWorkerMethod(app)
	if err == nil || second != nil {
		t.Fatalf("cached taskWorkerMethod(%q) = (%v, %v), want stored error", app, second, err)
	}
}
