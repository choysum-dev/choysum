// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"testing"
)

func TestWithInstallRequestOptionsSetsUnitTestServiceEntry(t *testing.T) {
	t.Parallel()
	ctx := withInstallRequestOptions(context.Background(), InstallRequest{
		Name:                    "auth",
		WithDemo:                true,
		UnitTestServiceEntryRel: "service/tests/unit_test_service_entry.ts",
	})
	got := OperationOptionsFromContext(ctx)
	if !got.WithDemo {
		t.Fatalf("WithDemo=%v", got.WithDemo)
	}
	if len(got.UnitTestServiceEntryOverrides) != 1 {
		t.Fatalf("overrides=%#v", got.UnitTestServiceEntryOverrides)
	}
	if got.UnitTestServiceEntryOverrides["auth"] != "service/tests/unit_test_service_entry.ts" {
		t.Fatalf("overrides=%#v", got.UnitTestServiceEntryOverrides)
	}
}

func TestOpContextMergeInstallOperationOptions(t *testing.T) {
	t.Parallel()
	ctx := WithOperationOptions(context.Background(), OperationOptions{
		WithDemo: true,
		UnitTestServiceEntryOverrides: map[string]string{
			"auth": "service/tests/entry.ts",
		},
	})
	opCtx := newOpContext()
	opCtx.mergeInstallOperationOptions(ctx)
	if !opCtx.withDemo {
		t.Fatalf("withDemo=%v", opCtx.withDemo)
	}
	if opCtx.unitTestServiceEntryOverrides["auth"] != "service/tests/entry.ts" {
		t.Fatalf("overrides=%#v", opCtx.unitTestServiceEntryOverrides)
	}
}
