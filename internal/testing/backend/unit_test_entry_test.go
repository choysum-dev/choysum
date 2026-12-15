// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"os"
	"path/filepath"
	"testing"

)

func TestInstallUnitAppModulesSetsUnitTestServiceEntryWhenPresent(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app, "service"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, app, "service", "unit_test_entry.ts"), []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write unit_test_entry: %v", err)
	}
	inst := &recordingInstaller{}
	if err := installUnitAppModules(context.Background(), inst, app, modulesPath); err != nil {
		t.Fatalf("installUnitAppModules: %v", err)
	}
	if len(inst.calls) != 1 {
		t.Fatalf("calls=%+v", inst.calls)
	}
	if inst.calls[0].UnitTestServiceEntryRel != "service/unit_test_entry.ts" {
		t.Fatalf("UnitTestServiceEntryRel=%q", inst.calls[0].UnitTestServiceEntryRel)
	}
}

func TestInstallUnitAppModulesOmitsOverrideWithoutEntryFile(t *testing.T) {
	modulesPath := t.TempDir()
	inst := &recordingInstaller{}
	if err := installUnitAppModules(context.Background(), inst, "base", modulesPath); err != nil {
		t.Fatalf("installUnitAppModules: %v", err)
	}
	if inst.calls[0].UnitTestServiceEntryRel != "" {
		t.Fatalf("UnitTestServiceEntryRel=%q", inst.calls[0].UnitTestServiceEntryRel)
	}
}
