// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runner

import (
	"context"
	"io"
	"os"

	pkgbackend "github.com/choysum-dev/choysum/internal/testing/backend"
	pkgdiscovery "github.com/choysum-dev/choysum/internal/testing/discovery"
	pkgfrontend "github.com/choysum-dev/choysum/internal/testing/frontend"
	testingpathing "github.com/choysum-dev/choysum/internal/testing/tmpdir"
	pkgtypecheck "github.com/choysum-dev/choysum/internal/testing/typecheck"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

// Test seams for default callback bodies.
var (
	typecheckAppFn           = pkgtypecheck.TypecheckApp
	runOneAppFrontendTestsFn = pkgfrontend.RunOneAppFrontendTests
)

// RunWithDefaults fills missing callbacks in opts with the package-default
// implementations and then runs the orchestrator.
//
// This keeps cmd wrappers thin while still allowing dependency injection
// in tests by calling Run(...) directly with custom callbacks.
func RunWithDefaults(ctx context.Context, opts RunOptions) error {
	if opts.ResolveApps == nil {
		opts.ResolveApps = pkgdiscovery.ResolveTestApps
	}
	if opts.HasBackendTests == nil {
		opts.HasBackendTests = pkgdiscovery.HasAnyBackendTests
	}
	if opts.HasFrontendTests == nil {
		opts.HasFrontendTests = pkgdiscovery.HasAnyFrontendTests
	}
	if opts.Typecheck == nil {
		opts.Typecheck = defaultTypecheck(opts.Stdout, opts.Stderr, opts.Keep)
	}
	if opts.RunBackend == nil {
		opts.RunBackend = pkgbackend.RunOneAppBackendTests
	}
	if opts.RunFrontend == nil {
		opts.RunFrontend = defaultRunFrontend(opts.Env, opts.Keep)
	}
	if opts.PreflightFrontend == nil {
		opts.PreflightFrontend = pkgfrontend.ValidateFrontendTestDependencies
	}
	return Run(ctx, opts)
}

func defaultTypecheck(stdout io.Writer, stderr io.Writer, keep bool) TypecheckFunc {
	if stdout == nil {
		stdout = os.Stdout
	}
	if stderr == nil {
		stderr = os.Stderr
	}
	return func(ctx context.Context, runtimeScope scope.Scope, repoRoot string, app string) error {
		runtimeOpts := runtimeOptionsFromScope(runtimeScope)
		if runtimeScope == nil || !runtimeOpts.hasConfig {
			return xfmt.Errorf("typecheck: invalid scope")
		}
		tmpRoot := testingpathing.EffectiveCLITestTmpRoot(ctx, runtimeOpts.tmpPath)
		typecheckOpts := pkgtypecheck.RunOptions{
			ModulesPath: runtimeOpts.modulesPath,
			RepoRoot:    repoRoot,
			TmpPath:     tmpRoot,
			Target:      app,
			Keep:        keep,
			Stdout:      stdout,
			Stderr:      stderr,
		}
		return typecheckAppFn(ctx, typecheckOpts, app)
	}
}

func defaultRunFrontend(env scope.Scope, keep bool) FrontendRunnerFunc {
	return func(
		ctx context.Context,
		repoRoot string,
		app string,
		junitPath string,
		pattern string,
		coverage bool,
		coverageReport bool,
		coverageCheck bool,
		feCoverageAll bool,
		coverageReportDir string,
		coverageLines int,
		coverageFunctions int,
		coverageBranches int,
		coverageStatements int,
	) (bool, error) {
		tmpRoot := ""
		if envOpts := runtimeOptionsFromScope(env); envOpts.hasConfig {
			tmpRoot = envOpts.tmpPath
		}
		tmpRoot = testingpathing.EffectiveCLITestTmpRoot(ctx, tmpRoot)
		return runOneAppFrontendTestsFn(
			ctx,
			repoRoot,
			app,
			junitPath,
			pattern,
			coverage,
			coverageReport,
			coverageCheck,
			feCoverageAll,
			coverageReportDir,
			coverageLines,
			coverageFunctions,
			coverageBranches,
			coverageStatements,
			tmpRoot,
			keep,
		)
	}
}
