// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestServiceUninstallTrimsNameAndRejectsEmpty(t *testing.T) {
	t.Parallel()
	runtimeScope := newLifecycleCommitTestScope(t)
	svc := NewService(runtimeScope, nil)

	if err := svc.Uninstall(context.Background(), UninstallRequest{Name: "   "}); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank uninstall = %v", err)
	}
	err := svc.Uninstall(context.Background(), UninstallRequest{Name: "  missing-module  "})
	if err == nil || !strings.Contains(err.Error(), "module missing-module not found") {
		t.Fatalf("padded missing uninstall = %v", err)
	}
	if strings.Contains(err.Error(), "  missing-module  ") {
		t.Fatalf("error still carries untrimmed name: %v", err)
	}
}

func TestModuleUninstallerValidateRejectsWrongStatus(t *testing.T) {
	t.Parallel()
	m := &moduleUninstaller{module: &meta.Module{Name: "demo", Status: meta.Uninstalled}}
	if err := m.validate(); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("uninstalled validate = %v", err)
	}
	m.module.Status = meta.ToInstall
	if err := m.validate(); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("to-install validate = %v", err)
	}
	m.module.Status = meta.Installed
	if err := m.validate(); err != nil {
		t.Fatalf("installed validate = %v", err)
	}
	m.module.Status = meta.ToUpgrade
	if err := m.validate(); err != nil {
		t.Fatalf("to-upgrade validate = %v", err)
	}
}

func TestLogUpgradeStepNilReceiver(t *testing.T) {
	t.Parallel()
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("nil receiver must be a no-op, panicked: %v", r)
		}
	}()
	(*moduleUpgrader)(nil).logUpgradeStep("demo", "prepare", time.Now())
}

func TestCheckModuleInstalledWithoutTable(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	installer := &moduleInstaller{
		runtimeScope: runtimeScope,
		module:       &meta.Module{Name: "ghost"},
	}
	if installer.checkModuleInstalled() {
		t.Fatal("missing module table must report not installed")
	}
}

type attrCaptureStore struct {
	msgs  []string
	attrs []slog.Attr
}

type attrCaptureHandler struct {
	store *attrCaptureStore
	pre   []slog.Attr
}

func (h *attrCaptureHandler) Enabled(context.Context, slog.Level) bool { return true }
func (h *attrCaptureHandler) Handle(_ context.Context, r slog.Record) error {
	h.store.msgs = append(h.store.msgs, r.Message)
	h.store.attrs = append(h.store.attrs, h.pre...)
	r.Attrs(func(a slog.Attr) bool {
		h.store.attrs = append(h.store.attrs, a)
		return true
	})
	return nil
}
func (h *attrCaptureHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &attrCaptureHandler{
		store: h.store,
		pre:   append(append([]slog.Attr{}, h.pre...), attrs...),
	}
}
func (h *attrCaptureHandler) WithGroup(string) slog.Handler { return h }

func attrValue(attrs []slog.Attr, key string) (slog.Value, bool) {
	for _, a := range attrs {
		if a.Key == key {
			return a.Value, true
		}
	}
	return slog.Value{}, false
}

func TestModuleOpLoggerNilFallback(t *testing.T) {
	t.Parallel()
	if moduleOpLogger(nil, "opid", plan.OpInstall, "demo") == nil {
		t.Fatal("nil logger must fall back to slog.Default")
	}
	if moduleUserLogger(nil, "  ") == nil {
		t.Fatal("nil user logger must fall back to slog.Default")
	}

	opStore := &attrCaptureStore{}
	logger := moduleOpLogger(slog.New(&attrCaptureHandler{store: opStore}), "opid-1", plan.OpInstall, "demo")
	logger.Info("probe")
	if len(opStore.msgs) != 1 || opStore.msgs[0] != "probe" {
		t.Fatalf("op logger msgs = %#v", opStore.msgs)
	}
	for key, want := range map[string]string{"opid": "opid-1", "op": string(plan.OpInstall), "module": "demo"} {
		got, ok := attrValue(opStore.attrs, key)
		if !ok || got.String() != want {
			t.Fatalf("op logger attr %q = (%v,%v) want %q", key, ok, got, want)
		}
	}

	userStore := &attrCaptureStore{}
	user := moduleUserLogger(slog.New(&attrCaptureHandler{store: userStore}), "  ")
	user.Info("user-probe")
	if len(userStore.msgs) != 1 || userStore.msgs[0] != "user-probe" {
		t.Fatalf("user logger msgs = %#v", userStore.msgs)
	}
	if _, ok := attrValue(userStore.attrs, "module"); ok {
		t.Fatalf("blank module must not attach module attr: %#v", userStore.attrs)
	}

	namedStore := &attrCaptureStore{}
	named := moduleUserLogger(slog.New(&attrCaptureHandler{store: namedStore}), "demo")
	named.Info("named-probe")
	got, ok := attrValue(namedStore.attrs, "module")
	if !ok || got.String() != "demo" {
		t.Fatalf("named user logger module attr = (%v,%v)", ok, got)
	}
}
