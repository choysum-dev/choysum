// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"strings"
	"testing"
)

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
