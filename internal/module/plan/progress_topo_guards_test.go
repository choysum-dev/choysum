// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package plan

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestBuildPlanProgressReporter_NilContextEdges(t *testing.T) {
	t.Parallel()

	if got := BuildPlanProgressReporterFromContext(nil); got != nil {
		t.Fatal("expected nil reporter from nil context")
	}

	called := false
	ctx := WithBuildPlanProgressReporter(nil, func(BuildPlanProgress) { called = true })
	reporter := BuildPlanProgressReporterFromContext(ctx)
	if reporter == nil {
		t.Fatal("expected reporter stored via nil-context With*")
	}
	reportBuildPlanProgress(ctx, BuildPlanProgress{Step: "resolve"})
	if !called {
		t.Fatal("expected reporter invocation")
	}
	reportBuildPlanProgress(context.Background(), BuildPlanProgress{Step: "noop"})
}

func TestStableTopoSortApplicationsForTargets_BlankAndOutsideDeps(t *testing.T) {
	t.Parallel()

	order, cyclic := StableTopoSortApplicationsForTargets(nil, []string{"  ", ""})
	if cyclic || len(order) != 0 {
		t.Fatalf("blank targets = %#v cyclic=%v", order, cyclic)
	}

	order, cyclic = StableTopoSortApplicationsForTargets(nil, []string{"only"})
	if cyclic || len(order) != 1 || order[0] != "only" {
		t.Fatalf("single = %#v cyclic=%v", order, cyclic)
	}

	mods := []meta.Module{
		{Name: "   ", ApplicationStr: "a"},
		{Name: "core", ApplicationStr: "a", DependsStr: []byte(`["", "missing", "crm"]`)},
		{Name: "crm", ApplicationStr: "b"},
		{Name: "webmod", ApplicationStr: ""},
	}
	order, cyclic = StableTopoSortApplicationsForTargets(mods, []string{"b", "a", "a"})
	if cyclic || len(order) != 2 || order[0] != "b" || order[1] != "a" {
		// b has no in-target deps; a depends on crm(b) → b then a
		t.Fatalf("order = %#v cyclic=%v, want [b a]", order, cyclic)
	}
}
