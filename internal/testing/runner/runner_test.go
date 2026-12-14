// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runner

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	testingpathing "github.com/choysum-dev/choysum/internal/testing/tmpdir"
	pkgtypecheck "github.com/choysum-dev/choysum/internal/testing/typecheck"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type testStubScope struct {
	ctx context.Context
	cfg *config.Config
}

type testPassthroughTransactor struct{ rootScope scope.Scope }

func (t testPassthroughTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	switch opts.Propagation {
	case scope.PropagationRequired:
		txScope := t.rootScope
		if ctx != nil {
			txScope = t.rootScope.WithContext(ctx)
		}
		return fn(txScope, nil)
	case scope.PropagationRequiresNew:
		return scope.ErrRequiresNewUnsupported
	case scope.PropagationNested:
		return scope.ErrNestedUnsupported
	default:
		return fmt.Errorf("%w: %q", scope.ErrInvalidTransactionPropagation, opts.Propagation)
	}
}

func (t testPassthroughTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return t.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequired}, fn)
}

func (t testPassthroughTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return t.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequiresNew}, fn)
}

func (t testPassthroughTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return t.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationNested}, fn)
}

func (e *testStubScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *testStubScope) Transactor() scope.Transactor {
	return testPassthroughTransactor{rootScope: e}
}
func (e *testStubScope) Session() *scope.Session { return nil }
func (e *testStubScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *testStubScope) Context() context.Context { return e.ctx }
func (e *testStubScope) Logger() *slog.Logger     { return slog.New(slog.NewTextHandler(io.Discard, nil)) }
func (e *testStubScope) Config() *config.Config   { return e.cfg }
func (e *testStubScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.cfg)
}

func noopRunFrontend(context.Context, string, string, string, string, bool, bool, bool, bool, string, int, int, int, int) (bool, error) {
	return false, nil
}

func writeRunnerExec(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestRun(t *testing.T) {
	newEnv := func(modulesPath string) *testStubScope {
		return &testStubScope{
			ctx: context.Background(),
			cfg: &config.Config{ModulesPath: modulesPath},
		}
	}

	t.Run("returns early when context already canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		err := Run(ctx, RunOptions{})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context canceled, got %v", err)
		}
	})

	t.Run("no tests selected exits early", func(t *testing.T) {
		var stdout strings.Builder
		err := Run(context.Background(), RunOptions{
			Stdout: &stdout,
			Stderr: io.Discard,
		})
		if err != nil {
			t.Fatalf("Run returned error: %v", err)
		}
		if !strings.Contains(stdout.String(), "# no tests selected") {
			t.Fatalf("expected no tests selected message, got %q", stdout.String())
		}
	})

	t.Run("requires callbacks after base validation", func(t *testing.T) {
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
		})
		if err == nil || !strings.Contains(err.Error(), "missing required callbacks") {
			t.Fatalf("expected missing callbacks error, got %v", err)
		}
	})

	t.Run("validates scope and required fields", func(t *testing.T) {
		err := Run(context.Background(), RunOptions{RunBE: true, ModulesPath: t.TempDir(), Target: "auth"})
		if err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
			t.Fatalf("expected missing scope error, got %v", err)
		}

		err = Run(context.Background(), RunOptions{Env: newEnv(t.TempDir()), RunBE: true, Target: "auth"})
		if err == nil || !strings.Contains(err.Error(), "config missing modules_path") {
			t.Fatalf("expected missing modules_path error, got %v", err)
		}

		err = Run(context.Background(), RunOptions{Env: newEnv(t.TempDir()), ModulesPath: t.TempDir(), RunBE: true})
		if err == nil || !strings.Contains(err.Error(), "missing app") {
			t.Fatalf("expected missing app error, got %v", err)
		}
	})

	t.Run("returns no tests found when nothing resolves", func(t *testing.T) {
		var stdout strings.Builder
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "all",
			RunBE:       true,
			Stdout:      &stdout,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return nil, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err != nil {
			t.Fatalf("Run returned error: %v", err)
		}
		if !strings.Contains(stdout.String(), "no tests found") {
			t.Fatalf("expected no tests found message, got %q", stdout.String())
		}
	})

	t.Run("resolve apps error is propagated", func(t *testing.T) {
		resolveErr := errors.New("resolve failed")
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "all",
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return nil, resolveErr
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, resolveErr) {
			t.Fatalf("expected resolve apps error, got %v", err)
		}
	})

	t.Run("fails when no tests found and fail if no tests is set", func(t *testing.T) {
		err := Run(context.Background(), RunOptions{
			Env:           newEnv(t.TempDir()),
			ModulesPath:   t.TempDir(),
			Target:        "all",
			RunBE:         true,
			FailIfNoTests: true,
			Stdout:        io.Discard,
			Stderr:        io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return nil, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "no tests found") {
			t.Fatalf("expected no tests found error, got %v", err)
		}
	})

	t.Run("returns context error after resolving apps", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		resolved := false
		err := Run(ctx, RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				resolved = true
				cancel()
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !resolved {
			t.Fatal("expected resolve callback to run")
		}
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context canceled, got %v", err)
		}
	})

	t.Run("requires typecheck callback when requested", func(t *testing.T) {
		err := Run(context.Background(), RunOptions{
			Env:           newEnv(t.TempDir()),
			ModulesPath:   t.TempDir(),
			Target:        "auth",
			RunBE:         true,
			WithTypecheck: true,
			Stdout:        io.Discard,
			Stderr:        io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "typecheck requested but callback missing") {
			t.Fatalf("expected missing typecheck callback error, got %v", err)
		}
	})

	t.Run("typecheck failure without fail fast is aggregated", func(t *testing.T) {
		var stderr strings.Builder
		err := Run(context.Background(), RunOptions{
			Env:           newEnv(t.TempDir()),
			ModulesPath:   t.TempDir(),
			Target:        "all",
			RunBE:         true,
			WithTypecheck: true,
			Stdout:        io.Discard,
			Stderr:        &stderr,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			Typecheck: func(context.Context, scope.Scope, string, string) error {
				return errors.New("typecheck boom")
			},
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "tests failed") {
			t.Fatalf("expected aggregated test failure, got %v", err)
		}
		if !strings.Contains(stderr.String(), "typecheck boom") {
			t.Fatalf("expected typecheck error on stderr, got %q", stderr.String())
		}
	})

	t.Run("typecheck failure with fail fast returns immediately", func(t *testing.T) {
		typecheckErr := errors.New("typecheck stop now")
		err := Run(context.Background(), RunOptions{
			Env:           newEnv(t.TempDir()),
			ModulesPath:   t.TempDir(),
			Target:        "auth",
			RunBE:         true,
			WithTypecheck: true,
			FailFast:      true,
			Stdout:        io.Discard,
			Stderr:        io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			Typecheck: func(context.Context, scope.Scope, string, string) error {
				return typecheckErr
			},
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, typecheckErr) {
			t.Fatalf("expected typecheck failfast error, got %v", err)
		}
	})

	t.Run("backend fail fast stops after first failing app", func(t *testing.T) {
		calls := 0
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "all",
			RunBE:       true,
			FailFast:    true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth", "partner"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				calls++
				return true, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "tests failed") {
			t.Fatalf("expected tests failed error, got %v", err)
		}
		if calls != 1 {
			t.Fatalf("expected one backend call before fail-fast break, got %d", calls)
		}
	})

	t.Run("frontend preflight fails before backend execution", func(t *testing.T) {
		backendCalls := 0
		preflightErr := errors.New("frontend deps missing")
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			RunFE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return true, nil },
			PreflightFrontend: func(repoRoot string, app string, coverage bool) error {
				return preflightErr
			},
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				backendCalls++
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "tests failed") {
			t.Fatalf("expected aggregated tests failed error, got %v", err)
		}
		if backendCalls != 0 {
			t.Fatalf("expected backend not to run after frontend preflight failure, got %d calls", backendCalls)
		}
	})

	t.Run("aggregates frontend preflight errors and forwards coverage flag", func(t *testing.T) {
		var stderr strings.Builder
		backendCalls := 0
		coverageSeen := false
		preflightErr := errors.New("frontend deps missing")
		repoRoot := t.TempDir()

		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RepoRoot:    repoRoot,
			RunBE:       true,
			RunFE:       true,
			Coverage:    true,
			Stdout:      io.Discard,
			Stderr:      &stderr,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return true, nil },
			PreflightFrontend: func(repoRoot string, app string, coverage bool) error {
				coverageSeen = coverage
				return preflightErr
			},
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				backendCalls++
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "tests failed") {
			t.Fatalf("expected aggregated tests failed error, got %v", err)
		}
		if backendCalls != 0 {
			t.Fatalf("expected backend not to run after preflight failures, got %d calls", backendCalls)
		}
		if !coverageSeen {
			t.Fatal("expected coverage=true to be forwarded to PreflightFrontend")
		}
		errText := stderr.String()
		for _, want := range []string{
			"Error: unit preflight failed for auth. tests were not started.",
			"- frontend dependency preflight:",
			"frontend deps missing",
		} {
			if !strings.Contains(errText, want) {
				t.Fatalf("expected %q in aggregated preflight output, got %q", want, errText)
			}
		}
		if strings.Contains(errText, "istanbul-lib-instrument") {
			t.Fatalf("did not expect coverage Node preflight in output, got %q", errText)
		}
	})

	t.Run("coverage alone does not block backend apps via preflight", func(t *testing.T) {
		backendCalls := 0
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "all",
			RepoRoot:    t.TempDir(),
			RunBE:       true,
			Coverage:    true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth", "base"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				backendCalls++
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err != nil {
			t.Fatalf("Run returned error: %v", err)
		}
		if backendCalls != 2 {
			t.Fatalf("expected both backend apps to run without coverage preflight, got %d calls", backendCalls)
		}
	})

	t.Run("propagates keep option to backend runner", func(t *testing.T) {
		keepSeen := false
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			Keep:        true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(_ context.Context, _ scope.Scope, _ string, _ string, _ string, _ string, _ string, keep bool, _ string, _ string, _ bool, _ bool) (bool, error) {
				keepSeen = keep
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err != nil {
			t.Fatalf("Run returned error: %v", err)
		}
		if !keepSeen {
			t.Fatalf("expected backend runner to receive keep=true")
		}
	})

	t.Run("backend and frontend runner errors are propagated", func(t *testing.T) {
		backendErr := errors.New("backend exploded")
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, backendErr
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, backendErr) {
			t.Fatalf("expected backend error, got %v", err)
		}

		frontendErr := errors.New("frontend exploded")
		err = Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunFE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return true, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: func(context.Context, string, string, string, string, bool, bool, bool, bool, string, int, int, int, int) (bool, error) {
				return false, frontendErr
			},
		})
		if !errors.Is(err, frontendErr) {
			t.Fatalf("expected frontend error, got %v", err)
		}
	})

	t.Run("test discovery callback errors are propagated", func(t *testing.T) {
		hasBEErr := errors.New("has backend tests failed")
		err := Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests: func(modulesPath string, app string) (bool, error) {
				return false, hasBEErr
			},
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, hasBEErr) {
			t.Fatalf("expected has backend tests error, got %v", err)
		}

		hasFEErr := errors.New("has frontend tests failed")
		err = Run(context.Background(), RunOptions{
			Env:         newEnv(t.TempDir()),
			ModulesPath: t.TempDir(),
			Target:      "auth",
			RunFE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, hasFEErr },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, hasFEErr) {
			t.Fatalf("expected has frontend tests error, got %v", err)
		}
	})

	t.Run("coverage report and check fail when nyc_output is empty", func(t *testing.T) {
		repoRoot := t.TempDir()

		err := Run(context.Background(), RunOptions{
			Env:               newEnv(t.TempDir()),
			ModulesPath:       t.TempDir(),
			Target:            "auth",
			RepoRoot:          repoRoot,
			RunBE:             true,
			Coverage:          true,
			CoverageReport:    true,
			CoverageReporters: []string{"text"},
			Stdout:            io.Discard,
			Stderr:            io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !(strings.Contains(err.Error(), "no coverage json found") || strings.Contains(err.Error(), "read nyc_output") || strings.Contains(err.Error(), "nyc_output")) {
			t.Fatalf("expected empty coverage report error, got %v", err)
		}

		err = Run(context.Background(), RunOptions{
			Env:           newEnv(t.TempDir()),
			ModulesPath:   t.TempDir(),
			Target:        "auth",
			RepoRoot:      repoRoot,
			RunBE:         true,
			Coverage:      true,
			CoverageCheck: true,
			CoverageLines: 80,
			Stdout:        io.Discard,
			Stderr:        io.Discard,
			ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
				return []string{"auth"}, nil
			},
			HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
			HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !(strings.Contains(err.Error(), "no coverage json found") || strings.Contains(err.Error(), "read nyc_output") || strings.Contains(err.Error(), "nyc_output")) {
			t.Fatalf("expected empty coverage check error, got %v", err)
		}
	})
}

func TestResolveJUnitReportPath(t *testing.T) {
	tests := []struct {
		name      string
		basePath  string
		app       string
		scope     string
		needApp   bool
		needScope bool
		want      string
	}{
		{
			name:      "leaves exact single-target path unchanged",
			basePath:  "report.xml",
			app:       "auth",
			scope:     "backend",
			needApp:   false,
			needScope: false,
			want:      "report.xml",
		},
		{
			name:      "adds scope suffix when backend and frontend share base path",
			basePath:  "report.xml",
			app:       "auth",
			scope:     "frontend",
			needApp:   false,
			needScope: true,
			want:      "report.frontend.xml",
		},
		{
			name:      "adds app and scope suffixes for all mode",
			basePath:  ".choysum/test-results/unit.junit.xml",
			app:       "auth",
			scope:     "backend",
			needApp:   true,
			needScope: true,
			want:      ".choysum/test-results/unit.junit.auth.backend.xml",
		},
		{
			name:      "replaces placeholders without extra suffix",
			basePath:  ".choysum/test-results/{app}.{scope}.junit.xml",
			app:       "auth",
			scope:     "frontend",
			needApp:   true,
			needScope: true,
			want:      ".choysum/test-results/auth.frontend.junit.xml",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := resolveJUnitReportPath(tt.basePath, tt.app, tt.scope, tt.needApp, tt.needScope)
			if got != tt.want {
				t.Fatalf("resolveJUnitReportPath() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestIndentMultiline(t *testing.T) {
	t.Run("returns indented unknown error for blank input", func(t *testing.T) {
		got := indentMultiline(" \n\t ", "  ")
		want := "  unknown error"
		if got != want {
			t.Fatalf("indentMultiline() = %q, want %q", got, want)
		}
	})

	t.Run("does not add trailing whitespace for empty lines", func(t *testing.T) {
		got := indentMultiline("line1\n\nline2\n", "  ")
		want := "  line1\n\n  line2"
		if got != want {
			t.Fatalf("indentMultiline() = %q, want %q", got, want)
		}
	})
}

func TestRunWithDefaults(t *testing.T) {
	err := RunWithDefaults(context.Background(), RunOptions{
		RunBE:       true,
		ModulesPath: t.TempDir(),
		Target:      "auth",
		Stdout:      io.Discard,
		Stderr:      io.Discard,
	})
	if err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("expected scope error, got %v", err)
	}
}

func TestRunWithDefaultsFrontendPreflightNoOp(t *testing.T) {
	repoRoot := t.TempDir()
	modulesPath := filepath.Join(repoRoot, "modules")
	webTestPath := filepath.Join(modulesPath, "meta", "web", "__tests__", "env.spec.ts")
	if err := os.MkdirAll(filepath.Dir(webTestPath), 0o755); err != nil {
		t.Fatalf("mkdir web test dir: %v", err)
	}
	if err := os.WriteFile(webTestPath, []byte("it('ok', () => {})\n"), 0o644); err != nil {
		t.Fatalf("write web test file: %v", err)
	}

	t.Setenv("PATH", t.TempDir()) // no node/npx

	runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, TmpPath: t.TempDir()}}
	err := RunWithDefaults(context.Background(), RunOptions{
		Env:         runtimeScope,
		ModulesPath: modulesPath,
		RepoRoot:    repoRoot,
		Target:      "meta",
		RunFE:       true,
		FailFast:    true,
		Stdout:      io.Discard,
		Stderr:      io.Discard,
		ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
			return []string{"meta"}, nil
		},
		HasBackendTests:  func(modulesPath string, app string) (bool, error) { return false, nil },
		HasFrontendTests: func(modulesPath string, app string) (bool, error) { return true, nil },
		RunFrontend: func(ctx context.Context, repoRoot string, app string, junitPath string, pattern string, coverage bool, coverageReport bool, coverageCheck bool, feCoverageAll bool, coverageReportDir string, coverageLines int, coverageFunctions int, coverageBranches int, coverageStatements int) (bool, error) {
			return false, nil
		},
	})
	if err != nil {
		t.Fatalf("FE preflight must be no-op after hard-cut: %v", err)
	}
}

func TestRunWithDefaultsUsesInjectedTypecheck(t *testing.T) {
	err := RunWithDefaults(context.Background(), RunOptions{
		Env:           nil,
		RunBE:         true,
		WithTypecheck: true,
		ModulesPath:   t.TempDir(),
		Target:        "auth",
		Stdout:        io.Discard,
		Stderr:        io.Discard,
	})
	if err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("expected scope error, got %v", err)
	}

	// Ensure os import remains used in tests across toolchains.
	_ = os.PathSeparator
}

func TestRunWithDefaultsWithTypecheckNoNode(t *testing.T) {
	t.Setenv("PATH", t.TempDir())

	repoRoot := t.TempDir()
	modulesPath := filepath.Join(repoRoot, "modules")
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth", "service"), 0o755); err != nil {
		t.Fatalf("MkdirAll auth service: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "auth", "service", "index.ts"), []byte("export const auth = 1\n"), 0o644); err != nil {
		t.Fatalf("WriteFile auth service ts: %v", err)
	}

	cliTmp := filepath.Join(t.TempDir(), "cli-test-tmp")
	t.Setenv(testingpathing.EnvCLITestTMP, cliTmp)

	runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, TmpPath: filepath.Join(t.TempDir(), "legacy-tmp-root")}}
	err := RunWithDefaults(context.Background(), RunOptions{
		Env:           runtimeScope,
		ModulesPath:   modulesPath,
		RepoRoot:      repoRoot,
		Target:        "auth",
		RunBE:         true,
		WithTypecheck: true,
		Stdout:        io.Discard,
		Stderr:        io.Discard,
		ResolveApps: func(runtimeScope scope.Scope, arg string, runBE bool, runFE bool) ([]string, error) {
			return []string{"auth"}, nil
		},
		HasBackendTests:  func(modulesPath string, app string) (bool, error) { return true, nil },
		HasFrontendTests: func(modulesPath string, app string) (bool, error) { return false, nil },
		RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
			return false, nil
		},
		RunFrontend: noopRunFrontend,
	})
	if err != nil {
		t.Fatalf("RunWithDefaults with typecheck (no Node): %v", err)
	}
}

func TestRunNilContextAndOrchestrationEdges(t *testing.T) {
	modulesPath := t.TempDir()
	env := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, TmpPath: t.TempDir()}}

	t.Run("nil context is replaced", func(t *testing.T) {
		err := Run(nil, RunOptions{
			Env:              env,
			ModulesPath:      modulesPath,
			Target:           "auth",
			RepoRoot:         t.TempDir(),
			RunBE:            true,
			Stdout:           io.Discard,
			Stderr:           io.Discard,
			ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
			HasBackendTests:  func(string, string) (bool, error) { return false, nil },
			HasFrontendTests: func(string, string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err != nil {
			t.Fatalf("Run(nil ctx) = %v", err)
		}
	})

	t.Run("empty repo root falls back to modules parent", func(t *testing.T) {
		prev := findRepoRootFromCwd
		findRepoRootFromCwd = func() string { return "" }
		t.Cleanup(func() { findRepoRootFromCwd = prev })
		err := Run(context.Background(), RunOptions{
			Env:              env,
			ModulesPath:      modulesPath,
			Target:           "auth",
			RunBE:            true,
			Stdout:           io.Discard,
			Stderr:           io.Discard,
			ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
			HasBackendTests:  func(string, string) (bool, error) { return false, nil },
			HasFrontendTests: func(string, string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err != nil {
			t.Fatalf("Run(empty repo root) = %v", err)
		}
	})

	t.Run("bind runtime paths error", func(t *testing.T) {
		prev := bindCLITestRuntimePaths
		bindCLITestRuntimePaths = func(context.Context, string) (context.Context, string, string, error) {
			return context.Background(), "", "", errors.New("bind failed")
		}
		t.Cleanup(func() { bindCLITestRuntimePaths = prev })
		err := Run(context.Background(), RunOptions{
			Env:              env,
			ModulesPath:      modulesPath,
			Target:           "auth",
			RepoRoot:         t.TempDir(),
			RunBE:            true,
			Stdout:           io.Discard,
			Stderr:           io.Discard,
			ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
			HasBackendTests:  func(string, string) (bool, error) { return false, nil },
			HasFrontendTests: func(string, string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "bind CLI test runtime paths") {
			t.Fatalf("expected bind error, got %v", err)
		}
	})

	t.Run("coverage report dir resolve error", func(t *testing.T) {
		prev := resolveCoverageReportDir
		resolveCoverageReportDir = func(string, string, string) (string, error) {
			return "", errors.New("report dir failed")
		}
		t.Cleanup(func() { resolveCoverageReportDir = prev })
		err := Run(context.Background(), RunOptions{
			Env:              env,
			ModulesPath:      modulesPath,
			Target:           "auth",
			RepoRoot:         t.TempDir(),
			RunBE:            true,
			Coverage:         true,
			Stdout:           io.Discard,
			Stderr:           io.Discard,
			ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
			HasBackendTests:  func(string, string) (bool, error) { return false, nil },
			HasFrontendTests: func(string, string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "resolve default coverage report dir") {
			t.Fatalf("expected report dir error, got %v", err)
		}
	})

	t.Run("context canceled mid-loop", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		err := Run(ctx, RunOptions{
			Env:         env,
			ModulesPath: modulesPath,
			Target:      "all",
			RepoRoot:    t.TempDir(),
			RunBE:       true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(scope.Scope, string, bool, bool) ([]string, error) {
				return []string{"auth", "partner"}, nil
			},
			HasBackendTests: func(string, string) (bool, error) {
				cancel()
				return true, nil
			},
			HasFrontendTests: func(string, string) (bool, error) { return false, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled, got %v", err)
		}
	})

	t.Run("frontend preflight fail fast", func(t *testing.T) {
		err := Run(context.Background(), RunOptions{
			Env:               env,
			ModulesPath:       modulesPath,
			Target:            "auth",
			RepoRoot:          t.TempDir(),
			RunFE:             true,
			FailFast:          true,
			Stdout:            io.Discard,
			Stderr:            io.Discard,
			ResolveApps:       func(scope.Scope, string, bool, bool) ([]string, error) { return []string{"auth"}, nil },
			HasBackendTests:   func(string, string) (bool, error) { return false, nil },
			HasFrontendTests:  func(string, string) (bool, error) { return true, nil },
			PreflightFrontend: func(string, string, bool) error { return errors.New("deps missing") },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: noopRunFrontend,
		})
		if err == nil || !strings.Contains(err.Error(), "unit preflight failed") {
			t.Fatalf("expected preflight failfast, got %v", err)
		}
	})

	t.Run("frontend fail fast after failed run", func(t *testing.T) {
		calls := 0
		err := Run(context.Background(), RunOptions{
			Env:         env,
			ModulesPath: modulesPath,
			Target:      "all",
			RepoRoot:    t.TempDir(),
			RunFE:       true,
			FailFast:    true,
			Stdout:      io.Discard,
			Stderr:      io.Discard,
			ResolveApps: func(scope.Scope, string, bool, bool) ([]string, error) {
				return []string{"auth", "partner"}, nil
			},
			HasBackendTests:  func(string, string) (bool, error) { return false, nil },
			HasFrontendTests: func(string, string) (bool, error) { return true, nil },
			RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
				return false, nil
			},
			RunFrontend: func(context.Context, string, string, string, string, bool, bool, bool, bool, string, int, int, int, int) (bool, error) {
				calls++
				return true, nil
			},
		})
		if err == nil || !strings.Contains(err.Error(), "tests failed") {
			t.Fatalf("expected tests failed, got %v", err)
		}
		if calls != 1 {
			t.Fatalf("expected one frontend call, got %d", calls)
		}
	})
}

func TestFormatPreflightAndJUnitHelpers(t *testing.T) {
	if err := formatPreflightIssues("", nil); err == nil || !strings.Contains(err.Error(), "unit preflight failed for app") {
		t.Fatalf("empty issues: %v", err)
	}
	err := formatPreflightIssues("auth", []preflightIssue{{stage: " ", err: errors.New("  ")}, {stage: "frontend", err: nil}})
	if err == nil {
		t.Fatal("expected preflight error")
	}
	text := err.Error()
	if !strings.Contains(text, "- preflight:") || !strings.Contains(text, "unknown error") {
		t.Fatalf("unexpected preflight formatting: %q", text)
	}
	if got := insertSuffixBeforeExt("", "x"); got != "" {
		t.Fatalf("insertSuffixBeforeExt empty path = %q", got)
	}
	if got := insertSuffixBeforeExt("report", "backend"); got != "report.backend" {
		t.Fatalf("insertSuffixBeforeExt no ext = %q", got)
	}
	if got := sanitizeJUnitReportToken("\t"); got != "app" {
		t.Fatalf("sanitizeJUnitReportToken blank = %q", got)
	}
}

func TestRunWithDefaultsFillsTypecheckAndFrontend(t *testing.T) {
	modulesPath := t.TempDir()
	env := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, TmpPath: t.TempDir()}}
	typecheckCalled := false
	frontendCalled := false

	err := RunWithDefaults(context.Background(), RunOptions{
		Env:              env,
		ModulesPath:      modulesPath,
		RepoRoot:         t.TempDir(),
		Target:           "auth",
		RunBE:            true,
		RunFE:            true,
		ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return []string{"auth"}, nil },
		HasBackendTests:  func(string, string) (bool, error) { return false, nil },
		HasFrontendTests: func(string, string) (bool, error) { return true, nil },
		RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
			return false, nil
		},
		RunFrontend: func(context.Context, string, string, string, string, bool, bool, bool, bool, string, int, int, int, int) (bool, error) {
			frontendCalled = true
			return false, nil
		},
		Typecheck: func(context.Context, scope.Scope, string, string) error {
			typecheckCalled = true
			return nil
		},
		WithTypecheck: true,
	})
	if err != nil {
		t.Fatalf("RunWithDefaults: %v", err)
	}
	if !typecheckCalled || !frontendCalled {
		t.Fatalf("expected injected callbacks, typecheck=%v frontend=%v", typecheckCalled, frontendCalled)
	}

	// Exercise default Typecheck/RunFrontend closures (stdout/stderr nil + env tmp path).
	err = RunWithDefaults(context.Background(), RunOptions{
		Env:              env,
		ModulesPath:      modulesPath,
		RepoRoot:         t.TempDir(),
		Target:           "missing-app",
		RunFE:            true,
		ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
		HasBackendTests:  func(string, string) (bool, error) { return false, nil },
		HasFrontendTests: func(string, string) (bool, error) { return false, nil },
		RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
			return false, nil
		},
	})
	if err != nil {
		t.Fatalf("RunWithDefaults default FE callback path: %v", err)
	}

	opts := RunOptions{Env: env, WithTypecheck: true}
	_ = RunWithDefaults
	stdoutNil := RunOptions{
		Env:              env,
		ModulesPath:      modulesPath,
		RepoRoot:         t.TempDir(),
		Target:           "auth",
		RunBE:            true,
		ResolveApps:      func(scope.Scope, string, bool, bool) ([]string, error) { return nil, nil },
		HasBackendTests:  func(string, string) (bool, error) { return false, nil },
		HasFrontendTests: func(string, string) (bool, error) { return false, nil },
		RunBackend: func(context.Context, scope.Scope, string, string, string, string, string, bool, string, string, bool, bool) (bool, error) {
			return false, nil
		},
		RunFrontend: noopRunFrontend,
	}
	// Force default Typecheck closure creation with nil writers, then override before Run.
	stdoutNil.Typecheck = nil
	stdoutNil.Stdout = nil
	stdoutNil.Stderr = nil
	stdoutNil.RunFrontend = nil
	err = RunWithDefaults(context.Background(), stdoutNil)
	if err != nil {
		t.Fatalf("RunWithDefaults nil writers: %v", err)
	}
	_ = opts
}

func TestDefaultTypecheckAndRunFrontendHelpers(t *testing.T) {
	tc := defaultTypecheck(nil, nil, false)
	if err := tc(context.Background(), nil, t.TempDir(), "auth"); err == nil || !strings.Contains(err.Error(), "typecheck: invalid scope") {
		t.Fatalf("expected invalid scope, got %v", err)
	}

	prevTC := typecheckAppFn
	typecheckAppFn = func(context.Context, pkgtypecheck.RunOptions, string) error { return nil }
	t.Cleanup(func() { typecheckAppFn = prevTC })

	modulesPath := t.TempDir()
	env := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, TmpPath: t.TempDir()}}
	if err := tc(context.Background(), env, t.TempDir(), "auth"); err != nil {
		t.Fatalf("defaultTypecheck: %v", err)
	}

	prevFE := runOneAppFrontendTestsFn
	runOneAppFrontendTestsFn = func(context.Context, string, string, string, string, bool, bool, bool, bool, string, int, int, int, int, string, bool) (bool, error) {
		return false, nil
	}
	t.Cleanup(func() { runOneAppFrontendTestsFn = prevFE })

	fe := defaultRunFrontend(env, true)
	if failed, err := fe(context.Background(), t.TempDir(), "auth", "", "", false, false, false, false, "", 0, 0, 0, 0); err != nil || failed {
		t.Fatalf("defaultRunFrontend with env: failed=%v err=%v", failed, err)
	}
	feNoEnv := defaultRunFrontend(nil, false)
	if failed, err := feNoEnv(context.Background(), t.TempDir(), "auth", "", "", false, false, false, false, "", 0, 0, 0, 0); err != nil || failed {
		t.Fatalf("defaultRunFrontend nil env: failed=%v err=%v", failed, err)
	}
}
