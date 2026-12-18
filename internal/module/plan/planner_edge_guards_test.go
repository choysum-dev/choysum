// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package plan

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestRecordPlanAffectedAppNilGuard(t *testing.T) {
	t.Parallel()
	apps := map[string]bool{}
	needs := false
	recordPlanAffectedApp(apps, &needs, nil)
	if len(apps) != 0 || needs {
		t.Fatalf("apps=%v needs=%v", apps, needs)
	}
}

func TestBuildPlanInstallPeeksNilDependencyModule(t *testing.T) {
	root := &meta.Module{Name: "auth", ApplicationStr: "auth", DependsStr: []byte(`["ghost"]`)}
	plan, err := BuildPlan(context.Background(), OpInstall, root, fakeResolver{
		peek: func(_ context.Context, name string) (*meta.Module, error) {
			if name == "audit" {
				return &meta.Module{Name: "audit", ApplicationStr: "audit", DependsStr: []byte(`["auth"]`)}, nil
			}
			return nil, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	have := map[string]bool{}
	for _, app := range plan.AffectedApps {
		have[app] = true
	}
	if !have["auth"] {
		t.Fatalf("affected apps = %#v, want auth", plan.AffectedApps)
	}
}

func TestBuildPlanNilContextUsesBackground(t *testing.T) {
	root := &meta.Module{Name: "auth", ApplicationStr: "auth"}
	plan, err := BuildPlan(nil, OpUpgrade, root, fakeResolver{
		peek: func(_ context.Context, name string) (*meta.Module, error) {
			if name == "audit" {
				return &meta.Module{Name: "audit", ApplicationStr: "audit", DependsStr: []byte(`["auth"]`)}, nil
			}
			return nil, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.ModuleOrder) != 1 {
		t.Fatalf("module order = %#v", plan.ModuleOrder)
	}
}

func TestTopoByDependsStrNilModuleBranches(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	root := &meta.Module{Name: "root", DependsStr: []byte(`["child"]`)}
	r := fakeResolver{
		peek: func(context.Context, string) (*meta.Module, error) {
			return &meta.Module{Name: "child", ApplicationStr: "app"}, nil
		},
	}
	if _, err := topoByDependsStr(ctx, root, r, func(*meta.Module) {}); err == nil {
		t.Fatal("expected canceled context error")
	}

	var apps []string
	addApp := func(mod *meta.Module) {
		if mod == nil {
			return
		}
		apps = append(apps, mod.ApplicationStr)
	}
	root = &meta.Module{Name: "", ApplicationStr: "root", DependsStr: []byte(`[" "]`)}
	r = fakeResolver{peek: func(context.Context, string) (*meta.Module, error) { return nil, nil }}
	if _, err := topoByDependsStr(context.Background(), root, r, addApp); err != nil {
		t.Fatal(err)
	}
	if len(apps) != 0 {
		t.Fatalf("apps = %#v, want none from blank deps", apps)
	}
}

func TestReverseTopoByDependentsEdgeBranches(t *testing.T) {
	t.Parallel()
	if order, err := reverseTopoByDependents(nil, fakeResolver{}, func(*meta.Module) {}); err != nil || len(order) != 0 {
		t.Fatalf("nil root = (%#v, %v)", order, err)
	}

	var apps []string
	r := fakeResolver{
		load: func(name string) (*meta.Module, error) {
			switch name {
			case "root":
				return &meta.Module{
					Name: "root", ApplicationStr: "a",
					Dependents: []*meta.Module{{Name: "child", ApplicationStr: "b"}, nil, {Name: "blank", ApplicationStr: "b"}},
				}, nil
			case "child":
				return &meta.Module{Name: "   ", ApplicationStr: "b"}, nil
			case "blank":
				return &meta.Module{Name: "blank", ApplicationStr: "b"}, nil
			default:
				return nil, nil
			}
		},
	}
	order, err := reverseTopoByDependents(&meta.Module{Name: "root"}, r, func(mod *meta.Module) {
		if mod == nil {
			return
		}
		apps = append(apps, mod.ApplicationStr)
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(order) < 2 {
		t.Fatalf("order = %#v", order)
	}
	if len(apps) == 0 {
		t.Fatal("expected addApp calls")
	}

	shared := &meta.Module{Name: "shared", ApplicationStr: "shared"}
	order, err = reverseTopoByDependents(&meta.Module{Name: "root"}, fakeResolver{
		load: func(name string) (*meta.Module, error) {
			switch name {
			case "root":
				return &meta.Module{
					Name: "root", ApplicationStr: "root",
					Dependents: []*meta.Module{{Name: "branch-a"}, {Name: "branch-b"}},
				}, nil
			case "branch-a", "branch-b":
				return &meta.Module{Name: name, Dependents: []*meta.Module{shared, shared}}, nil
			case "shared":
				return shared, nil
			default:
				return nil, nil
			}
		},
	}, func(*meta.Module) {})
	if err != nil {
		t.Fatal(err)
	}
	if len(order) < 3 {
		t.Fatalf("shared dependent order = %#v", order)
	}

	if order, err := reverseTopoByDependents(&meta.Module{Name: ""}, fakeResolver{}, func(*meta.Module) {}); err != nil || len(order) != 0 {
		t.Fatalf("blank root order = %#v err=%v", order, err)
	}
}

func TestStableTopoSortApplicationsForTargetsSkipsBlankDepApps(t *testing.T) {
	t.Parallel()
	mods := []meta.Module{
		{Name: "crm", ApplicationStr: "crm", DependsStr: []byte(`["missing"," ","web"]`)},
		{Name: "web", ApplicationStr: "", DependsStr: []byte(`["crm"]`)},
		{Name: "self", ApplicationStr: "crm", DependsStr: []byte(`["self"]`)},
		{Name: "plain", ApplicationStr: "plain", DependsStr: []byte(`["web"]`)},
	}
	order, cyclic := StableTopoSortApplicationsForTargets(mods, []string{"crm", "plain"})
	if cyclic || len(order) != 2 {
		t.Fatalf("order = %#v cyclic=%v", order, cyclic)
	}
	if len(order) != 2 || (order[0] != "plain" && order[0] != "crm") {
		t.Fatalf("order = %#v", order)
	}
	_ = strings.TrimSpace(" ")
}
