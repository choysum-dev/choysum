// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package plan

import (
	"context"
	"encoding/json"
	"sort"
	"strings"

	"github.com/choysum-dev/choysum/pkg/meta"
	"golang.org/x/exp/errors/fmt"
)

type Resolver interface {
	// Peek returns a module described by its manifest without persisting it to modules/.
	Peek(ctx context.Context, name string) (*meta.Module, error)
	// Load returns the module from DB if it exists (typically installed).
	Load(name string) (*meta.Module, error)
}

func BuildPlan(ctx context.Context, op OpType, root *meta.Module, r Resolver, opts ...BuildOption) (Plan, error) {
	if root == nil {
		return Plan{}, fmt.Errorf("root module is nil")
	}
	if r == nil {
		return Plan{}, fmt.Errorf("resolver is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	buildOpts := applyBuildOptions(opts)
	webShellProfile, err := normalizeWebShellProfile(buildOpts.WebShellProfile)
	if err != nil {
		return Plan{}, err
	}
	buildOpts.WebShellProfile = webShellProfile

	plan := Plan{Op: op}

	apps := map[string]bool{}
	needsWebShell := false
	addApp := func(mod *meta.Module) {
		recordPlanAffectedApp(apps, &needsWebShell, mod)
	}

	switch op {
	case OpInstall:
		reportBuildPlanProgress(ctx, BuildPlanProgress{Step: "resolve_dependencies", CurrentModule: strings.TrimSpace(root.Name)})
		order, err := topoByDependsStr(ctx, root, r, addApp)
		if err != nil {
			return Plan{}, err
		}
		plan.ModuleOrder = order
	case OpUninstall:
		order, err := reverseTopoByDependents(root, r, addApp)
		if err != nil {
			return Plan{}, err
		}
		plan.ModuleOrder = order
	case OpUpgrade:
		addApp(root)
		plan.ModuleOrder = []string{root.Name}
	default:
		return Plan{}, fmt.Errorf("unknown op: %q", string(op))
	}

	// If a web module is currently installed, keep global web build enabled.
	// This is intentionally conservative because dist/web aggregates imports across modules/apps.
	reportBuildPlanProgress(ctx, BuildPlanProgress{Step: "resolve_web_build"})
	needsGlobalWebBuild := needsWebShell
	if !needsGlobalWebBuild {
		webMod, err := r.Load("web")
		if err != nil {
			return Plan{}, fmt.Errorf("load web module for plan: %w", err)
		}
		if webMod != nil && webMod.Status == meta.Installed && strings.TrimSpace(webMod.WebEntryPoint) != "" {
			needsGlobalWebBuild = true
		}
	}
	plan.NeedsGlobalWebBuild = needsGlobalWebBuild

	// Shell ensuring peeks/loads the web origin; only install/upgrade need it.
	// Uninstall (and --no-web installs) must not fail when the shell is absent.
	if !buildOpts.SkipWebShell && needsWebShell && (op == OpInstall || op == OpUpgrade) {
		if err := ensureWebShell(ctx, op, &plan, r, addApp); err != nil {
			return Plan{}, err
		}
		if err := ensureWebShellProfileExtras(ctx, op, &plan, r, addApp, buildOpts.WebShellProfile); err != nil {
			return Plan{}, err
		}
	}
	// --no-web / unit BE: skip pulling the SPA shell for domain modules. Clear
	// NeedsGlobalWebBuild only when web itself is not in the install/upgrade order
	// (installing module "web" still needs dist/web).
	if buildOpts.SkipWebShell && !moduleOrderContains(plan.ModuleOrder, "web") {
		plan.NeedsGlobalWebBuild = false
	}
	// Auth field tracking fail-closes without audit.RecordEvent outside install_mode
	// (CompleteInitialSetup, unit seeds that Create User, etc.). Ensure audit whenever
	// auth is in the install/upgrade plan — including --no-web and standard profile
	// (which otherwise only pulls document).
	if (op == OpInstall || op == OpUpgrade) && moduleOrderContains(plan.ModuleOrder, "auth") {
		if err := ensureExtraModuleRoots(ctx, op, &plan, r, addApp, []string{"audit"}, "resolve_auth_field_tracking", "auth field-tracking"); err != nil {
			return Plan{}, err
		}
	}
	// Document comments need message.Message. message already depends on document,
	// so Ensure message after document is in the plan (no cycle). Upgrade profile
	// extras land on EnsureOrder, not ModuleOrder.
	if (op == OpInstall || op == OpUpgrade) &&
		(moduleOrderContains(plan.ModuleOrder, "document") || moduleOrderContains(plan.EnsureOrder, "document")) {
		if err := ensureExtraModuleRoots(ctx, op, &plan, r, addApp, []string{"message"}, "resolve_document_comments", "document comments"); err != nil {
			return Plan{}, err
		}
	}

	for app := range apps {
		plan.AffectedApps = append(plan.AffectedApps, app)
	}
	sort.Strings(plan.AffectedApps)

	return plan, nil
}

func moduleNeedsWebShell(mod *meta.Module) bool {
	if mod == nil {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(mod.Name), "web") || strings.TrimSpace(mod.WebEntryPoint) != ""
}

func recordPlanAffectedApp(apps map[string]bool, needsWebShell *bool, mod *meta.Module) {
	if mod == nil {
		return
	}
	if moduleNeedsWebShell(mod) {
		*needsWebShell = true
	}
	name := strings.TrimSpace(mod.ApplicationStr)
	if name == "" {
		return
	}
	// Keep application "web" in AffectedApps so app-stage can generate
	// api/web/proto (TranslationTerm via EnsureServiceEntry). Global SPA
	// output stays on dist/web (NeedsGlobalWebBuild); modules WebDir is
	// generated/web/web and does not collide with that publication.
	apps[name] = true
}

func moduleOrderContains(order []string, name string) bool {
	name = strings.TrimSpace(name)
	if name == "" {
		return false
	}
	for _, item := range order {
		if strings.TrimSpace(item) == name {
			return true
		}
	}
	return false
}

// filterEnsureModuleNames trims and drops blank entries before EnsureOrder Load checks.
func filterEnsureModuleNames(names []string) []string {
	out := make([]string, 0, len(names))
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		out = append(out, name)
	}
	return out
}

func mergeModuleOrder(prefix, suffix []string) []string {
	seen := map[string]bool{}
	// Cap separately to avoid CodeQL size-overflow on len(a)+len(b) for make().
	out := make([]string, 0, len(prefix))
	appendUnique := func(names []string) {
		for _, name := range names {
			name = strings.TrimSpace(name)
			if name == "" || seen[name] {
				continue
			}
			seen[name] = true
			out = append(out, name)
		}
	}
	appendUnique(prefix)
	appendUnique(suffix)
	return out
}

func resolveWebModule(ctx context.Context, r Resolver) (*meta.Module, error) {
	webMod, err := r.Load("web")
	if err != nil {
		return nil, fmt.Errorf("load web module for shell plan: %w", err)
	}
	if webMod != nil {
		return webMod, nil
	}
	webMod, err = r.Peek(ctx, "web")
	if err != nil {
		return nil, fmt.Errorf("peek web module for shell plan: %w", err)
	}
	if webMod == nil || strings.TrimSpace(webMod.Name) == "" {
		return nil, fmt.Errorf("web shell required (entryPoints.web) but module web was not found")
	}
	return webMod, nil
}

// webShellProfileExtraRoots lists optional modules Ensure'd after the web shell.
func webShellProfileExtraRoots(profile WebShellProfile) ([]string, error) {
	switch profile {
	case WebShellProfileMinimal:
		// First-run setup needs audit (field tracking) and message (ChoyComments
		// bind-store). message pulls document via depends. Auth seeds still
		// soft-skip tracking under install_mode before audit is in the pool.
		return []string{"audit", "message"}, nil
	case WebShellProfileStandard:
		return []string{"document"}, nil
	case WebShellProfileFull:
		return []string{"document", "message", "audit"}, nil
	default:
		return nil, fmt.Errorf("invalid web-shell-profile %q (want minimal|standard|full)", profile)
	}
}

// ensureWebShellProfileExtras merges profile extras (audit / document / message)
// into ModuleOrder (install) or EnsureOrder (upgrade) after the web shell.
func ensureWebShellProfileExtras(ctx context.Context, op OpType, plan *Plan, r Resolver, addApp func(*meta.Module), profile WebShellProfile) error {
	if plan == nil {
		return fmt.Errorf("plan is nil")
	}
	roots, err := webShellProfileExtraRoots(profile)
	if err != nil {
		return err
	}
	return ensureExtraModuleRoots(ctx, op, plan, r, addApp, roots, "resolve_web_shell_profile", "web-shell-profile")
}

// ensureExtraModuleRoots merges each root's depends closure into ModuleOrder
// (install) or EnsureOrder (upgrade). Idempotent when a root is already planned.
func ensureExtraModuleRoots(ctx context.Context, op OpType, plan *Plan, r Resolver, addApp func(*meta.Module), roots []string, progressStep, errLabel string) error {
	if plan == nil {
		return fmt.Errorf("plan is nil")
	}
	if len(roots) == 0 {
		return nil
	}
	step := strings.TrimSpace(progressStep)
	if step == "" {
		step = "resolve_extra_modules"
	}
	label := strings.TrimSpace(errLabel)
	if label == "" {
		label = step
	}

	for _, rootName := range roots {
		rootName = strings.TrimSpace(rootName)
		if rootName == "" {
			continue
		}
		reportBuildPlanProgress(ctx, BuildPlanProgress{Step: step, CurrentModule: rootName})

		mod, err := r.Load(rootName)
		if err != nil {
			return fmt.Errorf("load %s module %s: %w", label, rootName, err)
		}
		if mod == nil {
			mod, err = r.Peek(ctx, rootName)
			if err != nil {
				return fmt.Errorf("peek %s module %s: %w", label, rootName, err)
			}
		}
		if mod == nil || strings.TrimSpace(mod.Name) == "" {
			return fmt.Errorf("%s module %s not found", label, rootName)
		}

		// Upgrade only Ensures missing modules. Cache topo modules so we do not
		// re-Load/Peek, and avoid marking installed profile deps as AffectedApps.
		resolved := map[string]*meta.Module{}
		orderAddApp := addApp
		if op == OpUpgrade {
			orderAddApp = func(m *meta.Module) {
				resolved[strings.TrimSpace(m.Name)] = m
			}
		}
		order, err := topoByDependsStr(ctx, mod, r, orderAddApp)
		if err != nil {
			return fmt.Errorf("resolve %s %s dependencies: %w", label, rootName, err)
		}

		switch op {
		case OpInstall:
			plan.ModuleOrder = mergeModuleOrder(order, plan.ModuleOrder)
		case OpUpgrade:
			for _, name := range filterEnsureModuleNames(order) {
				dep := resolved[name]
				if dep != nil && dep.Status == meta.Installed {
					continue
				}
				if !moduleOrderContains(plan.EnsureOrder, name) {
					plan.EnsureOrder = append(plan.EnsureOrder, name)
				}
				if dep != nil {
					addApp(dep)
				}
			}
		}
	}
	return nil
}

// ensureWebShell pulls the web SPA shell into the plan when a domain module
// declares entryPoints.web. Install merges web into ModuleOrder; upgrade only
// installs a missing shell via EnsureOrder (does not upgrade web).
func ensureWebShell(ctx context.Context, op OpType, plan *Plan, r Resolver, addApp func(*meta.Module)) error {
	if plan == nil {
		return fmt.Errorf("plan is nil")
	}
	reportBuildPlanProgress(ctx, BuildPlanProgress{Step: "resolve_web_shell", CurrentModule: "web"})

	webMod, err := resolveWebModule(ctx, r)
	if err != nil {
		return err
	}
	webInstalled := webMod.Status == meta.Installed

	switch op {
	case OpInstall:
		if moduleOrderContains(plan.ModuleOrder, "web") {
			return nil
		}
		if webInstalled {
			// Shell already present; app-stage rebuild is enough.
			plan.NeedsGlobalWebBuild = true
			return nil
		}
		webOrder, err := topoByDependsStr(ctx, webMod, r, addApp)
		if err != nil {
			return fmt.Errorf("resolve web shell dependencies: %w", err)
		}
		plan.ModuleOrder = mergeModuleOrder(webOrder, plan.ModuleOrder)
		plan.NeedsGlobalWebBuild = true
		return nil
	case OpUpgrade:
		if webInstalled {
			plan.NeedsGlobalWebBuild = true
			return nil
		}
		webOrder, err := topoByDependsStr(ctx, webMod, r, addApp)
		if err != nil {
			return fmt.Errorf("resolve web shell dependencies: %w", err)
		}
		ensure := make([]string, 0, len(webOrder))
		for _, name := range filterEnsureModuleNames(webOrder) {
			mod, loadErr := r.Load(name)
			if loadErr != nil {
				return fmt.Errorf("load module %s for web shell ensure: %w", name, loadErr)
			}
			if mod != nil && mod.Status == meta.Installed {
				continue
			}
			ensure = append(ensure, name)
		}
		plan.EnsureOrder = ensure
		plan.NeedsGlobalWebBuild = true
		return nil
	default:
		return nil
	}
}

func topoByDependsStr(ctx context.Context, root *meta.Module, r Resolver, addApp func(*meta.Module)) ([]string, error) {
	visited := map[string]bool{}
	stack := []string{}
	onStack := map[string]bool{}
	order := []string{}
	resolvedModules := 0
	resolvedDependencies := 0

	var dfs func(mod *meta.Module) error
	dfs = func(mod *meta.Module) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		if mod == nil {
			return nil
		}
		name := mod.Name
		if name == "" {
			return nil
		}
		if visited[name] {
			return nil
		}
		if onStack[name] {
			// build cycle path
			idx := -1
			for i, v := range stack {
				if v == name {
					idx = i
					break
				}
			}
			cycle := append([]string{}, stack...)
			if idx >= 0 {
				cycle = append([]string{}, stack[idx:]...)
			}
			cycle = append(cycle, name)
			return fmt.Errorf("dependency cycle detected: %s", strings.Join(cycle, " -> "))
		}

		onStack[name] = true
		stack = append(stack, name)
		defer func() {
			onStack[name] = false
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			}
		}()

		addApp(mod)

		dependsArr := make([]string, 0)
		if len(mod.DependsStr) > 0 {
			if err := json.Unmarshal(mod.DependsStr, &dependsArr); err != nil {
				return fmt.Errorf("unmarshal depends for %s: %w", mod.Name, err)
			}
		}
		seen := map[string]bool{}
		for _, dep := range dependsArr {
			dep = strings.TrimSpace(dep)
			if dep == "" || seen[dep] {
				continue
			}
			seen[dep] = true
			resolvedDependencies++
			reportBuildPlanProgress(ctx, BuildPlanProgress{
				Step:                 "resolve_dependencies",
				CurrentModule:        dep,
				ResolvedModules:      resolvedModules,
				ResolvedDependencies: resolvedDependencies,
			})

			depMod, err := r.Load(dep)
			if err != nil {
				return fmt.Errorf("load dependency %s: %w", dep, err)
			}
			if depMod == nil {
				depMod, err = r.Peek(ctx, dep)
				if err != nil {
					return fmt.Errorf("peek dependency %s: %w", dep, err)
				}
			}
			if err := dfs(depMod); err != nil {
				return err
			}
		}

		visited[name] = true
		order = append(order, name)
		resolvedModules++
		reportBuildPlanProgress(ctx, BuildPlanProgress{
			Step:                 "resolve_modules",
			CurrentModule:        name,
			ResolvedModules:      resolvedModules,
			ResolvedDependencies: resolvedDependencies,
		})
		return nil
	}

	if err := dfs(root); err != nil {
		return nil, err
	}
	return order, nil
}

func reverseTopoByDependents(root *meta.Module, r Resolver, addApp func(*meta.Module)) ([]string, error) {
	visited := map[string]bool{}
	stack := []string{}
	onStack := map[string]bool{}
	order := []string{}

	var dfs func(name string) error
	dfs = func(name string) error {
		name = strings.TrimSpace(name)
		if name == "" {
			return nil
		}
		if visited[name] {
			return nil
		}
		if onStack[name] {
			idx := -1
			for i, v := range stack {
				if v == name {
					idx = i
					break
				}
			}
			cycle := append([]string{}, stack...)
			if idx >= 0 {
				cycle = append([]string{}, stack[idx:]...)
			}
			cycle = append(cycle, name)
			return fmt.Errorf("dependent cycle detected: %s", strings.Join(cycle, " -> "))
		}

		onStack[name] = true
		stack = append(stack, name)
		defer func() {
			onStack[name] = false
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			}
		}()

		mod, err := r.Load(name)
		if err != nil {
			return fmt.Errorf("load module %s: %w", name, err)
		}
		if mod == nil {
			// If module isn't found (already uninstalled), treat as no-op.
			visited[name] = true
			return nil
		}

		addApp(mod)

		seen := map[string]bool{}
		for _, depd := range mod.Dependents {
			if depd == nil {
				continue
			}
			depName := strings.TrimSpace(depd.Name)
			if depName == "" || seen[depName] {
				continue
			}
			seen[depName] = true
			if err := dfs(depName); err != nil {
				return err
			}
		}

		visited[name] = true
		order = append(order, name)
		return nil
	}

	if root == nil {
		return nil, nil
	}
	if err := dfs(root.Name); err != nil {
		return nil, err
	}
	return order, nil
}
