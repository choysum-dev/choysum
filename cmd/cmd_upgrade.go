// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"context"
	"os"
	"os/signal"
	"strings"

	clicompat "github.com/choysum-dev/choysum/internal/cli/compat"
	clioutput "github.com/choysum-dev/choysum/internal/cli/output"
	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	"github.com/choysum-dev/choysum/internal/module/lifecycle"
	"github.com/choysum-dev/choysum/internal/module/ops"
	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
	xfmt "golang.org/x/exp/errors/fmt"
)

func newUpgradeCmd(envGetter func() scope.Scope) *cobra.Command {
	var withDemo bool
	var noWeb bool
	var webShellProfile string
	var cliCompatVersion string
	var schemaPlanOnly bool
	var setupFlags *moduleSetupFlags
	cmd := &cobra.Command{
		Use:   "upgrade <module|module@version> [<module|module@version>...]",
		Short: "Upgrade Choysum Module",
		PreRun: func(cmd *cobra.Command, args []string) {
			env := envGetter()
			if env == nil {
				clioutput.PrintError("scope is not initialized")
				os.Exit(1)
			}
			if len(args) == 0 {
				clioutput.PrintError("Please specify the module name")
				os.Exit(1)
			}
		},
		Run: func(cmd *cobra.Command, args []string) {
			env := envGetter()
			if env == nil {
				clioutput.PrintError("scope is not initialized")
				os.Exit(1)
			}
			baseCtx := context.Background()
			if cmd != nil && cmd.Context() != nil {
				baseCtx = cmd.Context()
			}
			ctx, stop := signal.NotifyContext(baseCtx, os.Interrupt)
			defer stop()
			ctx = logutil.WithStderrProgressLine(ctx)

			exitUpgradeError := func(currentInput string, runErr error) {
				attrs := []any{"error", runErr}
				attrs = append(attrs, clioutput.ModuleCommandFailureAttrs("upgrade")...)
				attrs = append(attrs, clioutput.CurrentOrRequestedAttr("input", "inputs", currentInput, args)...)
				env.Logger().Error("module upgrade failed", attrs...)
				upgradeExit(1)
			}

			// --schema-plan only needs the installed module name; skip CLI compat and
			// registry/latest resolution (and the JS compiler) for auth@latest etc.
			if schemaPlanOnly {
				upgradeExit(runUpgradeSchemaPlan(ctx, env, args))
				return
			}

			runtimeVersion := ""
			if cmd != nil && cmd.Root() != nil {
				runtimeVersion = strings.TrimSpace(cmd.Root().Version)
			}
			resolvedCompat, err := clicompat.ResolveCLICompatVersion(cliCompatVersion, runtimeVersion, strings.TrimSpace(os.Getenv(clicompat.CLICompatVersionEnv)))
			if err != nil {
				env.Logger().Error("module compatibility version resolution failed", "error", err)
				upgradeExit(1)
				return
			}
			setupPlan, setupErr := setupFlags.prepare(cmd, env)
			if setupErr != nil {
				exitUpgradeError("", setupErr)
			}
			runtimeOptions := cliruntime.OptionsFromScope(env)

			runtimeOptionsValidated := false

			type upgradePlan = upgradePlanItem
			currentInput := ""
			resolvedIndexURL := ""
			resolveIndexURL := func() (string, error) {
				if strings.TrimSpace(resolvedIndexURL) != "" {
					return resolvedIndexURL, nil
				}
				indexURL, err := resolveModuleCatalogIndexURL(runtimeOptions)
				if err != nil {
					return "", err
				}
				resolvedIndexURL = indexURL
				return resolvedIndexURL, nil
			}
			plans := make([]upgradePlan, 0, len(args))
			for _, input := range args {
				moduleInput := strings.TrimSpace(input)
				currentInput = moduleInput
				if moduleInput == "" {
					exitUpgradeError(currentInput, xfmt.Errorf("module name is empty"))
				}

				parsed, parseErr := internalorigin.ParseInput(moduleInput)
				if parseErr != nil {
					exitUpgradeError(currentInput, xfmt.Errorf("error parsing module input %s: %w", moduleInput, parseErr))
				}

				resolvedInput := moduleInput
				switch parsed.Kind {
				case internalorigin.InputKindRegistry:
					if strings.EqualFold(strings.TrimSpace(parsed.Version), "latest") {
						if strings.TrimSpace(resolvedCompat.Version) == "" {
							exitUpgradeError(currentInput, xfmt.Errorf("ERR_CLI_COMPAT_VERSION_UNRESOLVED: Cannot resolve a CLI compatibility version in development mode. Provide '--cli-compat-version' or set 'CHOYSUM_CLI_COMPAT_VERSION'."))
						}
						indexURL, indexErr := resolveIndexURL()
						if indexErr != nil {
							exitUpgradeError(currentInput, indexErr)
						}
						compatibleVersion, compatErr := clicompat.ResolveCompatibleRegistryLatestVersion(ctx, env, indexURL, parsed.ModuleName, resolvedCompat.Version)
						if compatErr != nil {
							exitUpgradeError(currentInput, compatErr)
						}
						resolvedInput = strings.TrimSpace(parsed.ModuleName) + "@" + compatibleVersion
					}
				case internalorigin.InputKindLocal:
					if !runtimeOptionsValidated {
						if err := runtimeOptions.Validate(); err != nil {
							exitUpgradeError(currentInput, err)
						}
						runtimeOptionsValidated = true
					}
					registryBacked, bindErr := hasRegistryOriginBinding(env, runtimeOptions.DefaultChoysumPath, parsed.LocalName)
					if bindErr != nil {
						exitUpgradeError(currentInput, bindErr)
					}
					if registryBacked {
						if strings.TrimSpace(resolvedCompat.Version) == "" {
							exitUpgradeError(currentInput, xfmt.Errorf("ERR_CLI_COMPAT_VERSION_UNRESOLVED: Cannot resolve a CLI compatibility version in development mode. Provide '--cli-compat-version' or set 'CHOYSUM_CLI_COMPAT_VERSION'."))
						}
						indexURL, indexErr := resolveIndexURL()
						if indexErr != nil {
							exitUpgradeError(currentInput, indexErr)
						}
						compatibleVersion, compatErr := clicompat.ResolveCompatibleRegistryLatestVersion(ctx, env, indexURL, parsed.LocalName, resolvedCompat.Version)
						if compatErr != nil {
							exitUpgradeError(currentInput, compatErr)
						}
						resolvedInput = parsed.LocalName + "@" + compatibleVersion
					}
				}
				plans = append(plans, upgradePlan{requestedInput: moduleInput, resolvedInput: resolvedInput})
			}

			profile, profileErr := plan.ParseWebShellProfile(webShellProfile)
			if profileErr != nil {
				exitUpgradeError("", profileErr)
			}

			upgradeScope := env.WithContext(ctx)
			compilerExecutor, err := newCLICompilerExecutor(upgradeScope)
			if err != nil {
				exitUpgradeError("", xfmt.Errorf("Error creating compiler executor: %w", err))
			}
			if err := compilerExecutor.Start(); err != nil {
				exitUpgradeError("", xfmt.Errorf("Error starting compiler executor: %w", err))
			}
			defer func() { _ = compilerExecutor.Stop() }()

			for _, item := range plans {
				currentInput = item.requestedInput
				upgradeScope.Logger().Debug("module upgrade started", "input", item.resolvedInput)
				moduleName, origin := resolveCLIUpgradeTarget(item.resolvedInput)
				if err := runCLIModuleOp(ctx, env, cliModuleOpOptions{
					Action:          ops.ActionUpgrade,
					ModuleName:      moduleName,
					Origin:          origin,
					LifecycleInput:  item.resolvedInput,
					WithDemo:        withDemo,
					SkipWebShell:    noWeb,
					WebShellProfile: profile,
					Executor:        compilerExecutor,
				}); err != nil {
					_ = compilerExecutor.Stop()
					exitUpgradeError(currentInput, xfmt.Errorf("error upgrading module %s: %w", item.requestedInput, err))
				}
				upgradeScope.Logger().Debug("module upgraded", "input", item.resolvedInput)
			}
			setupPlan.finish(ctx, cmd, env)
		},
	}
	cmd.Flags().BoolVar(&withDemo, "with-demo", false, "Load demo data declared by package.json")
	cmd.Flags().BoolVar(&noWeb, "no-web", false, "Skip auto-installing a missing web SPA shell when upgrading a module with entryPoints.web")
	cmd.Flags().StringVar(&webShellProfile, "web-shell-profile", string(plan.WebShellProfileStandard), plan.WebShellProfileFlagUsage)
	cmd.Flags().StringVar(&cliCompatVersion, "cli-compat-version", "", "override CLI compatibility version for module compatibility checks")
	cmd.Flags().BoolVar(&schemaPlanOnly, "schema-plan", false, "print schema plan for installed module tip vs live DB without applying DDL or initdata")
	setupFlags = addModuleSetupFlags(cmd)
	return cmd
}

type upgradePlanItem struct {
	requestedInput string
	resolvedInput  string
}

// Overridable for tests (schema-plan path calls this instead of os.Exit directly).
var upgradeExit = os.Exit
var hasRegistryOriginBinding = clicompat.HasRegistryOriginBinding

// Overridable ParseInput for schema-plan name resolution tests.
var parseModuleInput = internalorigin.ParseInput

// schemaPlanItemsFromArgs parses upgrade inputs into installed-module names without
// registry/latest resolution (used by --schema-plan).
func schemaPlanItemsFromArgs(args []string) ([]upgradePlanItem, error) {
	plans := make([]upgradePlanItem, 0, len(args))
	for _, input := range args {
		moduleInput := strings.TrimSpace(input)
		if moduleInput == "" {
			return nil, xfmt.Errorf("module name is empty")
		}
		parsed, parseErr := parseModuleInput(moduleInput)
		if parseErr != nil {
			return nil, xfmt.Errorf("error parsing module input %s: %w", moduleInput, parseErr)
		}
		name := strings.TrimSpace(parsed.ModuleName)
		if name == "" {
			name = strings.TrimSpace(parsed.LocalName)
		}
		if name == "" {
			return nil, xfmt.Errorf("module name is empty")
		}
		plans = append(plans, upgradePlanItem{requestedInput: moduleInput, resolvedInput: name})
	}
	return plans, nil
}

func runUpgradeSchemaPlan(ctx context.Context, env scope.Scope, args []string) int {
	if env == nil {
		return 1
	}
	plans, err := schemaPlanItemsFromArgs(args)
	if err != nil {
		if env.Logger() != nil {
			attrs := []any{"error", err}
			attrs = append(attrs, clioutput.ModuleCommandFailureAttrs("upgrade")...)
			env.Logger().Error("module upgrade failed", attrs...)
		}
		return 1
	}
	moduleLifecycle := lifecycle.NewService(env.WithContext(ctx), nil)
	return executeSchemaPlanOnly(ctx, env, moduleLifecycle, plans)
}

func executeSchemaPlanOnly(ctx context.Context, env scope.Scope, moduleLifecycle lifecycle.Service, plans []upgradePlanItem) int {
	exitCode := 0
	for _, plan := range plans {
		moduleName := schemaPlanModuleName(plan.resolvedInput)
		schemaPlan, planErr := moduleLifecycle.SchemaPlan(ctx, moduleName)
		printSchemaPlan(env, moduleName, schemaPlan, planErr)
		if planErr != nil {
			exitCode = 1
		}
	}
	return exitCode
}

func schemaPlanModuleName(input string) string {
	input = strings.TrimSpace(input)
	// Only strip a version suffix (name@version). Leading @ scoped names are left intact
	// for a clear empty-name error rather than silently truncating to "".
	if i := strings.LastIndex(input, "@"); i > 0 {
		return strings.TrimSpace(input[:i])
	}
	return input
}

// resolveCLIUpgradeTarget derives ops ModuleName and Origin from a resolved upgrade input.
func resolveCLIUpgradeTarget(resolvedInput string) (moduleName, origin string) {
	moduleName = schemaPlanModuleName(resolvedInput)
	origin = "local"
	parsed, parseErr := internalorigin.ParseInput(resolvedInput)
	if parseErr != nil {
		return moduleName, origin
	}
	if parsed.Kind == internalorigin.InputKindRegistry {
		origin = "registry"
	}
	return upgradeModuleNameFromParsed(parsed, moduleName), origin
}

// upgradeModuleNameFromParsed prefers ModuleName, then LocalName, then fallback.
func upgradeModuleNameFromParsed(parsed internalorigin.ParsedInput, fallback string) string {
	if n := strings.TrimSpace(parsed.ModuleName); n != "" {
		return n
	}
	if n := strings.TrimSpace(parsed.LocalName); n != "" {
		return n
	}
	return strings.TrimSpace(fallback)
}

func printSchemaPlan(env scope.Scope, moduleName string, plan schema.SchemaPlan, planErr error) {
	if env == nil {
		return
	}
	logger := env.Logger()
	if logger == nil {
		return
	}
	logger.Info("schema-plan",
		"module", moduleName,
		"ops", len(plan.Ops),
		"leftover", len(plan.Leftover),
	)
	for _, op := range plan.Ops {
		attrs := []any{
			"module", moduleName,
			"kind", string(op.Kind),
			"safety", string(op.Safety),
			"table", op.Table,
			"detail", op.Detail,
		}
		if op.Column != nil && strings.TrimSpace(op.Column.Name) != "" {
			attrs = append(attrs, "column", op.Column.Name)
		}
		if strings.TrimSpace(op.IndexName) != "" {
			attrs = append(attrs, "index", op.IndexName)
		}
		logger.Info("schema-plan op", attrs...)
	}
	for _, left := range plan.Leftover {
		logger.Info("schema-plan leftover",
			"module", moduleName,
			"kind", string(left.Kind),
			"table", left.Table,
			"name", left.Name,
		)
	}
	for _, line := range schema.FormatReplaceColumnSuggestions(plan) {
		logger.Info("schema-plan replace-column hint", "module", moduleName, "hint", line)
	}
	if planErr != nil {
		logger.Error("schema-plan validation failed", "module", moduleName, "error", planErr)
	}
}
