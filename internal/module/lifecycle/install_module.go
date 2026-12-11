// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"fmt"
	"strings"
	"time"

	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

// InstallModuleRequest is the unified bootstrap / CLI install entry input.
type InstallModuleRequest struct {
	// Input is a local module name or registry ref (for example "meta" or "pkg@1.2.3").
	Input           string
	WithDemo        bool
	SkipWebShell    bool
	WebShellProfile plan.WebShellProfile
}

// PrepareInstall materializes the install closure outside any install commit TX.
func PrepareInstall(ctx context.Context, runtimeScope scope.Scope, input string, opts ...Option) (*PrefetchedInstall, error) {
	return prepareInstallModules(ctx, runtimeScope, input, opts...)
}

// prepareInstallModules is PrefetchInstallModules; tests may stub prepare failures.
var prepareInstallModules = PrefetchInstallModules

// ensureInstallPrepareProgressTicker reuses or creates a ProgressTicker when a
// ProgressLine is already on ctx so PrepareInstall can show resolve progress
// before ModuleManager.Install owns the spinner.
func ensureInstallPrepareProgressTicker(ctx context.Context) (context.Context, *logutil.ProgressTicker, bool) {
	if ctx == nil {
		ctx = context.Background()
	}
	ticker := logutil.ProgressTickerFromContext(ctx)
	if ticker != nil {
		return ctx, ticker, false
	}
	line := logutil.ProgressLineFromContext(ctx)
	if line == nil {
		return ctx, nil, false
	}
	ticker = logutil.NewProgressTicker(line, logutil.ProgressTickerOptions{Interval: 120 * time.Millisecond})
	return logutil.WithProgressTicker(ctx, ticker), ticker, true
}

func setInstallResolvingModulesSpinner(ticker *logutil.ProgressTicker, input string) {
	if ticker == nil {
		return
	}
	input = strings.TrimSpace(input)
	if input == "" {
		input = "unknown"
	}
	ticker.SetMessage(fmt.Sprintf("%s: resolving modules", input))
}

// InstallModule is the shared production entry for bootstrap and CLI install:
// Prepare (prefetch) then Install (per-module short commit TX + pipeline finalize).
func InstallModule(ctx context.Context, runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, req InstallModuleRequest, opts ...Option) error {
	if runtimeScope == nil {
		return xfmt.Errorf("scope is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	input := strings.TrimSpace(req.Input)
	if input == "" {
		return xfmt.Errorf("module name is empty")
	}

	opCtx := WithOperationOptions(ctx, OperationOptions{
		WithDemo:        req.WithDemo,
		SkipWebShell:    req.SkipWebShell,
		WebShellProfile: req.WebShellProfile,
	})
	opCtx, prepareTicker, ownsPrepareTicker := ensureInstallPrepareProgressTicker(opCtx)
	previousPrepareMessage := ""
	if prepareTicker != nil && !ownsPrepareTicker {
		previousPrepareMessage = prepareTicker.Message()
	}
	if ownsPrepareTicker {
		defer func() {
			prepareTicker.Clear()
			prepareTicker.Stop()
		}()
	}
	setInstallResolvingModulesSpinner(prepareTicker, input)
	restoreCallerPrepareSpinner := func() {
		if prepareTicker == nil || ownsPrepareTicker {
			return
		}
		if strings.TrimSpace(previousPrepareMessage) == "" {
			prepareTicker.Clear()
		} else {
			prepareTicker.SetMessage(previousPrepareMessage)
		}
	}

	prepared, err := prepareInstallModules(opCtx, runtimeScope, input, opts...)
	if err != nil {
		restoreCallerPrepareSpinner()
		return err
	}
	if prepared == nil || strings.TrimSpace(prepared.RootName) == "" {
		restoreCallerPrepareSpinner()
		return xfmt.Errorf("prepared install root is empty")
	}
	restoreCallerPrepareSpinner()

	installCtx := WithPrefetchedInstallModules(opCtx, prepared.Modules)
	installScope := runtimeScope.WithContext(installCtx)
	if installScope == nil {
		installScope = runtimeScope
	}
	return runInstallModuleService(installScope, compilerExecutor, installCtx, InstallRequest{
		Name:            prepared.RootName,
		WithDemo:        req.WithDemo,
		SkipWebShell:    req.SkipWebShell,
		WebShellProfile: req.WebShellProfile,
	}, opts...)
}

// runInstallModuleService is Service.Install; tests may stub the final install hop.
var runInstallModuleService = func(installScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, installCtx context.Context, req InstallRequest, opts ...Option) error {
	return NewService(installScope, compilerExecutor, opts...).Install(installCtx, req)
}
