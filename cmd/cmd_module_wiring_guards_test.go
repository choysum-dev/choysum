// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	clicompat "github.com/choysum-dev/choysum/internal/cli/compat"
	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/config/snapshot"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

type moduleInfoLocalScope struct {
	moduleQueryTestScope
	cfg *config.Config
}

func (s *moduleInfoLocalScope) Config() *config.Config {
	if s.cfg != nil {
		return s.cfg
	}
	return &config.Config{}
}

func (s *moduleInfoLocalScope) FactoryInput() scope.FactoryInput {
	if s.cfg == nil {
		return nil
	}
	options := cliruntime.NewScopeInputConfigOptions(snapshot.New(s.cfg))
	if options == nil {
		return nil
	}
	runtimeOptions := cliruntime.Options{
		DefaultChoysumPath:    options.DefaultChoysumPath,
		ModulesPath:           options.ModulesPath,
		TmpPath:               options.TmpPath,
		ModuleCatalogIndexURL: strings.TrimSpace(options.ModuleCatalogIndexURL),
	}
	return cliruntime.NewCommandScopeInput(options, runtimeOptions)
}

func TestRunModuleInfoLocal_AttachesSourceSnapshot(t *testing.T) {
	workspace := t.TempDir()
	modulesPath := filepath.Join(workspace, "modules")
	writeCommandPackage(t, modulesPath, "auth", `{
		"name": "@choysum-dev/auth",
		"version": "1.0.0",
		"choysum": {"moduleName": "auth", "application": "auth", "depends": []}
	}`)
	cfg := newCommandTestConfig(modulesPath)
	cfg.ConfigPath = filepath.Join(workspace, "config.yaml")

	base, db := newModuleQueryTestScope(t)
	if err := db.AutoMigrate(&modmeta.ModuleSourceSnapshot{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&modmeta.ModuleSourceSnapshot{
		ModuleName: "auth",
		SourceType: "local",
		SourceRef:  "modules/auth",
		Available:  true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	env := &moduleInfoLocalScope{moduleQueryTestScope: *base, cfg: cfg}
	envGetter := func() scope.Scope { return env }

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleInfoLocal(cmd, envGetter, "auth"); err != nil {
		t.Fatalf("runModuleInfoLocal: %v", err)
	}
	var payload map[string]any
	if err := json.Unmarshal(out.Bytes(), &payload); err != nil {
		t.Fatalf("payload: %v out=%q", err, out.String())
	}
	source, ok := payload["source"].(map[string]any)
	if !ok || source["moduleName"] != "auth" || source["sourceType"] != "local" {
		t.Fatalf("source snapshot = %#v", payload["source"])
	}
}

func TestRunModuleListLocal_EmptyLockAndReadFailure(t *testing.T) {
	t.Run("empty lock bindings message", func(t *testing.T) {
		work := t.TempDir()
		modules := filepath.Join(work, "modules")
		choysumPath := filepath.Join(work, ".choysum")
		if err := os.MkdirAll(modules, 0o755); err != nil {
			t.Fatal(err)
		}
		cfg := newCommandTestConfig(modules)
		cfg.DefaultChoysumPath = choysumPath
		runtimeScope := &commandTestScope{ctx: context.Background(), cfg: cfg}
		opts := cliruntime.Options{ModulesPath: modules, DefaultChoysumPath: choysumPath, TmpPath: filepath.Join(choysumPath, "tmp")}

		var out bytes.Buffer
		cmd := &cobra.Command{}
		cmd.SetOut(&out)
		if err := runModuleListLocal(cmd, runtimeScope, opts); err != nil {
			t.Fatalf("list local: %v", err)
		}
		if !strings.Contains(out.String(), "No source bindings found.") {
			t.Fatalf("output = %q", out.String())
		}
	})

	t.Run("lock read failure", func(t *testing.T) {
		work := t.TempDir()
		modules := filepath.Join(work, "modules")
		choysumPath := filepath.Join(work, ".choysum")
		if err := os.MkdirAll(modules, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(choysumPath, 0o755); err != nil {
			t.Fatal(err)
		}
		lockDir := filepath.Join(choysumPath, "modules.lock.json")
		if err := os.Mkdir(lockDir, 0o755); err != nil {
			t.Fatal(err)
		}
		cfg := newCommandTestConfig(modules)
		cfg.DefaultChoysumPath = choysumPath
		runtimeScope := &commandTestScope{ctx: context.Background(), cfg: cfg}
		opts := cliruntime.Options{ModulesPath: modules, DefaultChoysumPath: choysumPath, TmpPath: filepath.Join(choysumPath, "tmp")}

		cmd := &cobra.Command{}
		err := runModuleListLocal(cmd, runtimeScope, opts)
		if err == nil || !strings.Contains(err.Error(), "read modules lock") {
			t.Fatalf("lock read err = %v", err)
		}
	})
}

func TestRunModuleInfoRemote_ShowAllWarnsWhenPinnedWithoutCompat(t *testing.T) {
	lockRunCommandHooks(t)
	t.Setenv(clicompat.CLICompatVersionEnv, "")
	srv := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
	}})
	defer srv.Close()

	catalogURL := srv.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}

	// Non-semver runtime version keeps ResolveCLICompatVersion empty so --all prints the skip warning.
	root := &cobra.Command{Use: "choysum", Version: "dev"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	var err error
	warnOut := captureStderr(t, func() {
		err = runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "", true)
	})
	if !strings.Contains(warnOut, clicompat.CompatFilterSkippedWarning()) {
		t.Fatalf("expected compat skipped warning, stderr=%q err=%v", warnOut, err)
	}
	if err == nil || !strings.Contains(err.Error(), "npm metadata") {
		t.Fatalf("expected peek npm metadata error via local catalog, err=%v", err)
	}
}

func TestModuleSubcommandRunE_Wiring(t *testing.T) {
	modulesPath := t.TempDir()
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Description: "Auth",
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"

	scopeGetter := func() scope.Scope {
		cfg := newCommandTestConfig(modulesPath)
		cfg.ModuleCatalogIndexURL = catalogURL
		return &commandTestScope{ctx: context.Background(), cfg: cfg}
	}
	optionsGetter := func() cliruntime.Options {
		cfg := newCommandTestConfig(modulesPath)
		cfg.ModuleCatalogIndexURL = catalogURL
		options := cliruntime.NewScopeInputConfigOptions(snapshot.New(cfg))
		return cliruntime.Options{
			DefaultChoysumPath:    options.DefaultChoysumPath,
			ModulesPath:           options.ModulesPath,
			TmpPath:               options.TmpPath,
			ModuleCatalogIndexURL: catalogURL,
		}
	}

	optionsGetterRemote := func() cliruntime.Options {
		return cliruntime.Options{ModuleCatalogIndexURL: catalogURL, DefaultChoysumPath: filepath.Join(modulesPath, ".choysum"), ModulesPath: modulesPath, TmpPath: filepath.Join(modulesPath, ".choysum", "tmp")}
	}

	searchLocal := newModuleSearchCmd(scopeGetter, optionsGetter)
	if _, err := executeCommandForTest(t, searchLocal, "auth"); err != nil {
		t.Fatalf("search local: %v", err)
	}

	search := newModuleSearchCmd(scopeGetter, optionsGetterRemote)
	if _, err := executeCommandForTest(t, search, "--remote", "auth"); err != nil {
		t.Fatalf("search remote: %v", err)
	}

	list := newModuleListCmd(scopeGetter, optionsGetterRemote)
	if _, err := executeCommandForTest(t, list, "--remote", "--all"); err != nil {
		t.Fatalf("list remote: %v", err)
	}

	info := newModuleInfoCmd(scopeGetter, optionsGetterRemote)
	if _, err := executeCommandForTest(t, info, "--remote", "--all", "auth"); err != nil {
		t.Fatalf("info remote: %v", err)
	}

	fetch := newModuleFetchCmd(scopeGetter)
	if _, err := executeCommandForTest(t, fetch, "missing-module"); err == nil {
		t.Fatal("expected fetch failure")
	}

	purge := newModulePurgeCmd(scopeGetter)
	if out, err := executeCommandForTest(t, purge, "nobinding"); err != nil || !strings.Contains(out, "Purged module nobinding") {
		t.Fatalf("purge unbound module = %v %q", err, out)
	}

	_ = internalorigin.WorkspaceRoot(scopeGetter())
}

func TestEnsurePurgeModuleNotInstalled_BlocksInstalledModule(t *testing.T) {
	runtimeScope, db := newModuleQueryTestScope(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "auth", ApplicationStr: "auth", Status: meta.Installed, Version: "v1", Path: "auth"}).Error; err != nil {
		t.Fatal(err)
	}
	err := ensurePurgeModuleNotInstalled(runtimeScope, "auth")
	if err == nil || !strings.Contains(err.Error(), "is installed") {
		t.Fatalf("installed purge guard = %v", err)
	}
}

func TestNewModuleSearchCmd_LocalRunERequiresScope(t *testing.T) {
	cmd := newModuleSearchCmd(func() scope.Scope { return nil }, func() cliruntime.Options { return cliruntime.Options{} })
	if _, err := executeCommandForTest(t, cmd, "auth"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}
}

func TestListRemoteCatalogModules_InvalidIndexURL(t *testing.T) {
	_, err := listRemoteCatalogModules(&cobra.Command{}, &commandTestScope{}, cliruntime.Options{ModuleCatalogIndexURL: "https://bad.example/v1/catalog.json"}, "")
	if err == nil || !strings.Contains(err.Error(), "index.json") {
		t.Fatalf("list remote = %v", err)
	}
}

func TestRunModuleListRemote_SkipsIncompatibleModules(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{
		{Name: "skipme", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"}, VersionCLIRanges: map[string]string{"v1.0.0": ">=9.0.0 <10.0.0"}},
	})
	defer catalog.Close()
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: catalog.URL + "/v1/index.json"}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleListRemote(cmd, runtimeScope, opts, "v1.0.0", false); err != nil {
		t.Fatalf("list remote: %v", err)
	}
	if !strings.Contains(out.String(), "No remote modules found.") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestNewCoordinatorForCommand_NilContextUsesBackground(t *testing.T) {
	envGetter := func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(t.TempDir())}
	}
	coordinator, ctx, err := newCoordinatorForCommand(envGetter, &cobra.Command{})
	if err != nil || coordinator == nil || ctx == nil {
		t.Fatalf("coordinator = %v %v %v", coordinator, ctx, err)
	}
}

func TestRequireCommandScope(t *testing.T) {
	if _, err := requireCommandScope(func() scope.Scope { return nil }); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}
}

func TestRunModuleSearchRemote_TabulatesMatches(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{
		{Name: "zebra", LatestVersion: "v2.0.0", Description: "Z"},
		{Name: "alpha", LatestVersion: "v1.0.0", Description: "A"},
	})
	defer catalog.Close()
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: catalog.URL + "/v1/index.json"}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleSearchRemote(cmd, runtimeScope, opts, "alpha"); err != nil {
		t.Fatal(err)
	}
	text := out.String()
	if !strings.Contains(text, "alpha") || !strings.Contains(text, "MODULE") {
		t.Fatalf("tab output = %q", text)
	}
}

func TestRunModuleInfoRemote_FilteredCatalogMarshalPath(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v3.0.0", Versions: []string{"v1.0.0", "v3.0.0"},
		VersionCLIRanges: map[string]string{
			"v1.0.0": ">=1.0.0 <2.0.0",
			"v3.0.0": ">=3.0.0 <4.0.0",
		},
	}})
	defer catalog.Close()
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: catalog.URL + "/v1/index.json"}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleInfoRemote(cmd, runtimeScope, opts, "auth", "v1.5.0", false); err != nil {
		t.Fatalf("filtered info: %v", err)
	}
	payload := out.String()
	if !strings.Contains(payload, `"name": "auth"`) || !strings.Contains(payload, `"v1.0.0"`) {
		t.Fatalf("expected filtered compatible version, got %q", payload)
	}
	if strings.Contains(payload, `"v3.0.0"`) {
		t.Fatalf("expected incompatible v3.0.0 filtered out, got %q", payload)
	}
}

func TestModuleIndexViewPayloadIncludesNullableFields(t *testing.T) {
	payload := moduleIndexViewToPayload(moduleIndexView{
		ModuleName:    "auth",
		SourceType:    "local",
		SourceRef:     "modules/auth",
		Available:     true,
		Version:       sql.NullString{String: "v1.0.0", Valid: true},
		LocalPath:     sql.NullString{String: "modules/auth", Valid: true},
		InstallStatus: sql.NullString{String: string(meta.Installed), Valid: true},
	})
	if payload["version"] != "v1.0.0" || payload["installStatus"] != string(meta.Installed) {
		t.Fatalf("payload = %#v", payload)
	}
}

func TestRunModuleSearchLocal_LockReadFailure(t *testing.T) {
	t.Parallel()
	work := t.TempDir()
	modulesPath := filepath.Join(work, "modules")
	if err := os.MkdirAll(modulesPath, 0o755); err != nil {
		t.Fatal(err)
	}
	// Point DefaultChoysumPath at a regular file so lock-store Read fails.
	lockBlocker := filepath.Join(work, "not-a-choysum-dir")
	if err := os.WriteFile(lockBlocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: lockBlocker}
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: cfg}
	opts := cliruntime.Options{DefaultChoysumPath: lockBlocker, ModulesPath: modulesPath, TmpPath: filepath.Join(work, "tmp")}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	err := runModuleSearchLocal(cmd, runtimeScope, opts, "auth")
	if err == nil || !strings.Contains(err.Error(), "read modules lock") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleSearchRemote_SortsMultipleMatches(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{
		{Name: "mod-zebra", LatestVersion: "v2.0.0", Description: "Z"},
		{Name: "mod-alpha", LatestVersion: "v1.0.0", Description: "A"},
	})
	defer catalog.Close()
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: catalog.URL + "/v1/index.json"}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleSearchRemote(cmd, runtimeScope, opts, "mod-"); err != nil {
		t.Fatal(err)
	}
	text := out.String()
	alphaIdx := strings.Index(text, "mod-alpha")
	zebraIdx := strings.Index(text, "mod-zebra")
	if alphaIdx < 0 || zebraIdx < 0 || alphaIdx > zebraIdx {
		t.Fatalf("expected mod-alpha before mod-zebra in sorted output, got %q", text)
	}
}

func TestNewModuleInfoCmd_NilScopeAndInvalidOptions(t *testing.T) {
	info := newModuleInfoCmd(func() scope.Scope { return nil }, func() cliruntime.Options { return cliruntime.Options{} })
	if _, err := executeCommandForTest(t, info, "auth"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	infoRemote := newModuleInfoCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(t.TempDir())} },
		func() cliruntime.Options { return cliruntime.Options{} },
	)
	if _, err := executeCommandForTest(t, infoRemote, "--remote", "auth"); err == nil || !strings.Contains(err.Error(), "invalid runtime options") {
		t.Fatalf("invalid options = %v", err)
	}
}

func TestNewModuleListCmd_NilScopeAndInvalidOptions(t *testing.T) {
	list := newModuleListCmd(func() scope.Scope { return nil }, func() cliruntime.Options { return cliruntime.Options{} })
	if _, err := executeCommandForTest(t, list); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	listBad := newModuleListCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(t.TempDir())} },
		func() cliruntime.Options { return cliruntime.Options{} },
	)
	if _, err := executeCommandForTest(t, listBad); err == nil || !strings.Contains(err.Error(), "invalid runtime options") {
		t.Fatalf("invalid options = %v", err)
	}
}

func TestNewModulePurgeCmd_NilScopeAndBlankName(t *testing.T) {
	purge := newModulePurgeCmd(func() scope.Scope { return nil })
	if _, err := executeCommandForTest(t, purge, "auth"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	modulesPath := t.TempDir()
	purgeBlank := newModulePurgeCmd(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	if _, err := executeCommandForTest(t, purgeBlank, "   "); err == nil || !strings.Contains(err.Error(), "module name is required") {
		t.Fatalf("blank name = %v", err)
	}
}

func TestEnsurePurgeModuleNotInstalled_QueryError(t *testing.T) {
	runtimeScope, db := newModuleQueryTestScope(t)
	// Incomplete table schema forces Count to fail.
	if err := db.Exec(`CREATE TABLE meta_module (id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	err := ensurePurgeModuleNotInstalled(runtimeScope, "auth")
	if err == nil || !strings.Contains(err.Error(), "query module install state failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleListLocal_QueryError(t *testing.T) {
	runtimeScope, db := newModuleQueryTestScope(t)
	if err := db.Exec(`CREATE TABLE meta_module_source_snapshot (id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	err := runModuleListLocal(cmd, runtimeScope, cliruntime.Options{})
	if err == nil || !strings.Contains(err.Error(), "query module source snapshot failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleInfoLocal_PeekAndIndexQueryErrors(t *testing.T) {
	t.Run("peek failure", func(t *testing.T) {
		modulesPath := t.TempDir()
		cfg := newCommandTestConfig(modulesPath)
		envGetter := func() scope.Scope {
			return &commandTestScope{ctx: context.Background(), cfg: cfg}
		}
		cmd := &cobra.Command{}
		err := runModuleInfoLocal(cmd, envGetter, "missing-mod")
		if err == nil {
			t.Fatal("expected peek error")
		}
	})

	t.Run("index query error", func(t *testing.T) {
		workspace := t.TempDir()
		modulesPath := filepath.Join(workspace, "modules")
		writeCommandPackage(t, modulesPath, "auth", `{
			"name": "@choysum-dev/auth",
			"version": "1.0.0",
			"choysum": {"moduleName": "auth", "application": "auth", "depends": []}
		}`)
		cfg := newCommandTestConfig(modulesPath)
		cfg.ConfigPath = filepath.Join(workspace, "config.yaml")

		base, db := newModuleQueryTestScope(t)
		if err := db.Exec(`CREATE TABLE meta_module_source_snapshot (id TEXT)`).Error; err != nil {
			t.Fatal(err)
		}
		env := &moduleInfoLocalScope{moduleQueryTestScope: *base, cfg: cfg}
		envGetter := func() scope.Scope { return env }
		cmd := &cobra.Command{}
		cmd.SetOut(io.Discard)
		err := runModuleInfoLocal(cmd, envGetter, "auth")
		if err == nil || !strings.Contains(err.Error(), "query module source snapshot failed") {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestRunModuleInfoRemote_PinnedVersionCompatGuards(t *testing.T) {
	lockRunCommandHooks(t)
	t.Setenv(clicompat.CLICompatVersionEnv, "")

	t.Run("unresolved compat version", func(t *testing.T) {
		srv := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
			Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
			VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
		}})
		defer srv.Close()
		catalogURL := srv.URL + "/v1/index.json"
		runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
		runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
		root := &cobra.Command{Use: "choysum", Version: "dev"}
		infoCmd := &cobra.Command{Use: "info"}
		root.AddCommand(infoCmd)

		err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "", false)
		if err == nil || !strings.Contains(err.Error(), "ERR_CLI_COMPAT_VERSION_UNRESOLVED") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("catalog load failure", func(t *testing.T) {
		runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
		runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: "https://127.0.0.1:1/v1/index.json"}
		root := &cobra.Command{Use: "choysum", Version: "v1.5.0"}
		infoCmd := &cobra.Command{Use: "info"}
		root.AddCommand(infoCmd)

		err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "v1.5.0", false)
		if err == nil || !strings.Contains(err.Error(), "query remote module info failed") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("incompatible pinned version", func(t *testing.T) {
		srv := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
			Name: "auth", LatestVersion: "v3.0.0", Versions: []string{"v1.0.0", "v3.0.0"},
			VersionCLIRanges: map[string]string{
				"v1.0.0": ">=1.0.0 <2.0.0",
				"v3.0.0": ">=3.0.0 <4.0.0",
			},
		}})
		defer srv.Close()
		catalogURL := srv.URL + "/v1/index.json"
		runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
		runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
		root := &cobra.Command{Use: "choysum", Version: "v1.5.0"}
		infoCmd := &cobra.Command{Use: "info"}
		root.AddCommand(infoCmd)

		err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v3.0.0", "v1.5.0", false)
		if err == nil || !strings.Contains(err.Error(), "ERR_MODULE_NO_COMPATIBLE_VERSION") {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestRunModuleInfoRemote_ResolveCompatError(t *testing.T) {
	lockRunCommandHooks(t)
	t.Setenv(clicompat.CLICompatVersionEnv, "not-a-version!!!")
	srv := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
	}})
	defer srv.Close()
	catalogURL := srv.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	err := runModuleInfoRemote(&cobra.Command{}, runtimeScope, runtimeOptions, "auth", "not-a-version!!!", false)
	if err == nil {
		t.Fatal("expected compat resolve error")
	}
}

func TestRunModuleListRemote_CatalogError(t *testing.T) {
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: "https://127.0.0.1:1/v1/index.json"}
	cmd := &cobra.Command{}
	err := runModuleListRemote(cmd, runtimeScope, opts, "v1.0.0", true)
	if err == nil {
		t.Fatal("expected catalog list error")
	}
}

func TestNewModulePurgeCmd_PurgeError(t *testing.T) {
	modulesPath := t.TempDir()
	// Point DefaultChoysumPath at a file so coordinator/lock operations fail on purge.
	blocker := filepath.Join(t.TempDir(), "not-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := newCommandTestConfig(modulesPath)
	cfg.DefaultChoysumPath = blocker
	purge := newModulePurgeCmd(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: cfg}
	})
	if _, err := executeCommandForTest(t, purge, "ghost"); err == nil {
		t.Fatal("expected purge error")
	}
}
