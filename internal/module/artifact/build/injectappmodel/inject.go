// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package injectappmodel

import (
	"os"
	"path/filepath"
	"strings"

	"errors"
	"github.com/choysum-dev/choysum/internal/parser"
	xfmt "golang.org/x/exp/errors/fmt"
)

var materializeInjectForDecideFn = materializeInject

// InjectAppModels runs Decide + Materialize for every Spec and returns Effects
// for the caller to apply (virtual sources / entry imports).
func InjectAppModels(sess *Session, prebuildResults []*parser.ParserResult) (Effects, error) {
	var out Effects
	if sess == nil {
		return out, nil
	}
	for _, spec := range sess.Registry().specsList() {
		fx, err := DecideAndInjectOne(sess, spec.ModelName, prebuildResults)
		if err != nil {
			// Paths from earlier Specs were not applied; drop them so a reused
			// Session/builder cannot feed stale imports into buildOptions.
			sess.ClearAllInjectPaths()
			return Effects{}, err
		}
		out = out.Merge(fx)
	}
	return out, nil
}

// DecideAndInjectOne runs Decide + Materialize for a single Spec.
func DecideAndInjectOne(sess *Session, modelName string, prebuildResults []*parser.ParserResult) (Effects, error) {
	var out Effects
	if sess == nil {
		return out, nil
	}
	spec, ok := sess.Registry().lookupPtr(modelName)
	if !ok {
		return out, xfmt.Errorf("injectappmodel: unknown Spec %q", modelName)
	}
	plan, err := decidePlan(spec, sess, prebuildResults)
	if err != nil {
		return out, err
	}
	sess.SetPlan(spec.ModelName, plan)
	fx, err := materializeInjectForDecideFn(sess, spec, plan)
	if err != nil {
		sess.releaseScheduleFor(spec)
		return out, xfmt.Errorf("error injecting %s: %w", spec.ModelName, err)
	}
	return fx, nil
}

// DecideOne runs Decide for one Spec and stores the plan.
func DecideOne(sess *Session, modelName string, prebuildResults []*parser.ParserResult) (Plan, error) {
	plan := Plan{}
	if sess == nil {
		return plan, nil
	}
	spec, ok := sess.Registry().lookupPtr(modelName)
	if !ok {
		return plan, xfmt.Errorf("injectappmodel: unknown Spec %q", modelName)
	}
	plan, err := decidePlan(spec, sess, prebuildResults)
	if err != nil {
		return plan, err
	}
	sess.SetPlan(spec.ModelName, plan)
	return plan, nil
}

// ApplyInjectOne materializes NeedInject for one Spec using the stored plan.
func ApplyInjectOne(sess *Session, modelName string) (Effects, error) {
	var out Effects
	if sess == nil {
		return out, nil
	}
	spec, ok := sess.Registry().lookupPtr(modelName)
	if !ok {
		return out, xfmt.Errorf("injectappmodel: unknown Spec %q", modelName)
	}
	return materializeInject(sess, spec, sess.Plan(modelName))
}

func decidePlan(spec *Spec, sess *Session, prebuildResults []*parser.ParserResult) (Plan, error) {
	plan := Plan{}
	if spec == nil || sess == nil {
		return plan, nil
	}
	mod := sess.ctx.Module
	if mod == nil {
		return plan, nil
	}
	// Honor the declared package.json entry for Specs that do not Ensure.
	// TranslationTerm may synthesize a virtual service entry in-memory; that
	// must not unlock FieldDefault / AppSetting / PropertyDefinition for web-only modules.
	hasServiceEntry := sess.declaredServiceEntry(spec) != ""
	if !hasServiceEntry && !spec.EnsureServiceEntry {
		app := strings.TrimSpace(mod.ApplicationStr)
		if app == "" || app == "core" || strings.TrimSpace(mod.Path) == "" {
			return plan, nil
		}
		// Purge stale C2 rows left by older builds that unlocked siblings via
		// a virtual Ensure (e.g. web_field_default / web_app_setting).
		existing, err := dbLoadModels(spec, sess.ctx.DB, app)
		if err != nil {
			return plan, xfmt.Errorf("load %s models for application %q: %w", spec.ModelName, app, err)
		}
		if len(generatedModels(spec, existing)) > 0 {
			return Plan{SupersedeInject: true}, nil
		}
		return plan, nil
	}
	appStr := strings.TrimSpace(mod.ApplicationStr)
	if appStr == "" || (appStr == "core" && spec.ModelName != "TranslationTerm") {
		return plan, nil
	}
	if strings.TrimSpace(mod.Path) == "" {
		return plan, nil
	}
	// Ensure needs the Spec base model on disk (normally under modules/core).
	// Skip rather than emit broken absolute imports when the workspace stub
	// has no core (CLI e2e fixtures, thin lifecycle tests).
	if !hasServiceEntry && spec.EnsureServiceEntry && !canEnsureServiceEntry(sess, spec, mod.Path) {
		return plan, nil
	}

	app := appStr
	local := modelsIn(spec, prebuildResults, mod.Path)
	localHand := handwrittenModels(spec, local)
	if len(localHand) > 1 {
		return plan, xfmt.Errorf("%s: application %q has multiple handwritten %s models in module %q", spec.DuplicateCode, app, spec.ModelName, mod.Name)
	}

	existing, err := dbLoadModels(spec, sess.ctx.DB, app)
	if err != nil {
		return plan, xfmt.Errorf("load %s models for application %q: %w", spec.ModelName, app, err)
	}
	existingVirt := generatedModels(spec, existing)
	existingHand := handwrittenModels(spec, existing)

	if len(localHand) > 0 {
		if len(existingHand) > 0 && !sameModule(existingHand, mod) {
			return plan, xfmt.Errorf("%s: application %q already has a handwritten %s outside module %q", spec.DuplicateCode, app, spec.ModelName, mod.Name)
		}
		if len(existingVirt) > 0 {
			return Plan{SupersedeInject: true}, nil
		}
		return plan, nil
	}

	// No local handwritten model — consider C2 inject.
	if len(existingHand) > 0 {
		return plan, nil
	}
	if len(local) > 0 {
		return plan, nil
	}
	if len(existingVirt) > 0 {
		if sameModule(existingVirt, mod) {
			return claimNeedInject(sess.Registry(), spec, app, mod.Name), nil
		}
		return plan, nil
	}
	return claimFirstNeedInject(sess.Registry(), spec, app, mod.Name), nil
}

// claimNeedInject is used when DB already has a virtual model owned by this module
// (owner reinject). Always: NeedInject; adopt ScheduledApp only when this module
// holds (or newly takes) the process claim — never steal a foreign claim's release.
func claimNeedInject(reg *Registry, spec *Spec, app, modName string) Plan {
	owner, loaded := reg.TryClaim(spec.ModelName, app, modName)
	if loaded && owner != "" && owner != modName {
		return Plan{NeedInject: true}
	}
	return Plan{NeedInject: true, ScheduledApp: app}
}

func claimFirstNeedInject(reg *Registry, spec *Spec, app, modName string) Plan {
	owner, loaded := reg.TryClaim(spec.ModelName, app, modName)
	if loaded {
		if owner == modName {
			return Plan{NeedInject: true, ScheduledApp: app}
		}
		return Plan{}
	}
	return Plan{NeedInject: true, ScheduledApp: app}
}

// materializeInject builds Effects for a NeedInject plan (no build side effects
// beyond mutating Module.ServiceEntryPoint when Ensure runs).
func materializeInject(sess *Session, spec *Spec, plan Plan) (Effects, error) {
	var out Effects
	if sess == nil || spec == nil || !plan.NeedInject {
		return out, nil
	}
	mod := sess.ctx.Module
	if mod == nil {
		return out, nil
	}
	if strings.TrimSpace(mod.Path) == "" {
		return out, xfmt.Errorf("%s inject requires a non-empty module path", spec.ModelName)
	}

	if spec.EnsureServiceEntry && strings.TrimSpace(mod.ServiceEntryPoint) == "" {
		entryPath := virtualServiceEntryPath(mod.Path)
		// If a real service entry already exists on disk (common when the builder
		// was given an entryPoint but Module.ServiceEntryPoint was left empty),
		// adopt it — never register a virtual stub that would shadow the file.
		_, statErr := os.Stat(filepath.Clean(entryPath))
		virtual := errors.Is(statErr, os.ErrNotExist)
		sess.ensureServiceEntryPath(entryPath, virtual)
		if virtual {
			out.Files = append(out.Files, VirtualFile{
				Path:     entryPath,
				Contents: virtualServiceEntrySource(),
			})
		}
		// Always set ServiceEntryPath (disk adopt or virtual) so applyInjectEffects
		// can adopt it onto an empty builder entryPoint / plugin EntryPoint.
		out.ServiceEntryPath = entryPath
	}

	if sess.declaredServiceEntry(spec) == "" {
		// Specs without EnsureServiceEntry still skip when the declared entry is empty
		// (a virtual Ensure on Module.ServiceEntryPoint must not unlock them).
		return out, nil
	}

	path := generatedPath(spec, mod.Path)
	sess.rememberInjectPath(spec.ModelName, path)

	modulesPath := strings.TrimSpace(sess.ctx.ModulesPath)
	if modulesPath == "" {
		modulesPath = filepath.Dir(mod.Path)
	}
	source := generatedSource(spec, modulesPath, mod.ApplicationStr)
	out.Files = append(out.Files, VirtualFile{Path: path, Contents: source})
	out.Imports = append(out.Imports, path)
	return out, nil
}

// ValidateInjectAppModels checks build output for duplicate inject models per application.
func ValidateInjectAppModels(sess *Session, buildResults []*parser.ParserResult) error {
	if sess == nil {
		return nil
	}
	mod := sess.ctx.Module
	if mod == nil {
		return nil
	}
	app := strings.TrimSpace(mod.ApplicationStr)
	if app == "" {
		return nil
	}
	for _, spec := range sess.Registry().specsList() {
		if app == "core" && spec.ModelName != "TranslationTerm" {
			continue
		}
		models := modelsIn(spec, buildResults, mod.Path)
		if len(models) <= 1 {
			continue
		}
		return xfmt.Errorf("%s: application %q build produced multiple %s models", spec.DuplicateCode, app, spec.ModelName)
	}
	return nil
}
