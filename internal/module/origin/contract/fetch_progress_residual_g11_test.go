// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import (
	"context"
	"testing"
)

func TestFetchProgressReporterContext(t *testing.T) {
	t.Parallel()

	if FetchProgressReporterFromContext(nil) != nil {
		t.Fatal("nil ctx should yield nil reporter")
	}
	if got := WithFetchProgressReporter(nil, nil); got == nil {
		t.Fatal("expected background ctx when parent and reporter are nil")
	}
	base := context.Background()
	if got := WithFetchProgressReporter(base, nil); got != base {
		t.Fatal("nil reporter should leave ctx unchanged")
	}

	var stages []FetchProgressStage
	var modules []string
	reporter := func(stage FetchProgressStage, moduleName string) {
		stages = append(stages, stage)
		modules = append(modules, moduleName)
	}
	ctx := WithFetchProgressReporter(base, reporter)
	if FetchProgressReporterFromContext(ctx) == nil {
		t.Fatal("expected reporter from context")
	}

	ReportFetchProgress(context.Background(), FetchProgressStageDownload, "ignored")
	ReportFetchProgress(ctx, FetchProgressStageDownload, "  auth  ")
	ReportFetchProgress(ctx, FetchProgressStageVerify, "base")
	ReportFetchProgress(ctx, FetchProgressStageExtract, "web")

	if len(stages) != 3 || stages[0] != FetchProgressStageDownload || stages[1] != FetchProgressStageVerify || stages[2] != FetchProgressStageExtract {
		t.Fatalf("stages = %#v", stages)
	}
	if modules[0] != "auth" || modules[1] != "base" || modules[2] != "web" {
		t.Fatalf("modules = %#v", modules)
	}
}
