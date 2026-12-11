// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package policy

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/datatypes"
)

func writeVersionBinary(t *testing.T, dir, name, stdout string, exitZero bool) string {
	t.Helper()
	path := filepath.Join(dir, name)
	script := "#!/bin/sh\n"
	if stdout != "" {
		script += "printf '%s\\n' '" + stdout + "'\n"
	}
	if exitZero {
		script += "exit 0\n"
	} else {
		script += "exit 1\n"
	}
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake binary: %v", err)
	}
	return path
}

func TestCheckExternalDependencies(t *testing.T) {
	t.Parallel()

	t.Run("nil module", func(t *testing.T) {
		t.Parallel()
		if err := CheckExternalDependencies(nil); err != nil {
			t.Fatalf("CheckExternalDependencies(nil) error = %v", err)
		}
	})

	t.Run("empty initialized payload", func(t *testing.T) {
		t.Parallel()
		m := &meta.Module{ExternalDependencies: datatypes.JSON([]byte{})}
		if err := CheckExternalDependencies(m); err != nil {
			t.Fatalf("empty payload should be ignored, got error = %v", err)
		}
	})

	t.Run("node_module ignored", func(t *testing.T) {
		t.Parallel()
		m := &meta.Module{
			ExternalDependencies: datatypes.JSON([]byte(`{
				"node_module": {"vue": "^3.4.29"}
			}`)),
		}
		if err := CheckExternalDependencies(m); err != nil {
			t.Fatalf("node_module should be ignored, got error = %v", err)
		}
	})

	t.Run("binary still enforced", func(t *testing.T) {
		t.Parallel()
		m := &meta.Module{
			ExternalDependencies: datatypes.JSON([]byte(`{
				"binary": {"__definitely_missing_binary__": ">=1.0.0"}
			}`)),
		}
		err := CheckExternalDependencies(m)
		if err == nil {
			t.Fatalf("expected binary validation error")
		}
		if !strings.Contains(err.Error(), "binary") {
			t.Fatalf("expected binary error context, got %v", err)
		}
	})

	t.Run("invalid json", func(t *testing.T) {
		t.Parallel()
		m := &meta.Module{ExternalDependencies: datatypes.JSON([]byte(`{`))}
		err := CheckExternalDependencies(m)
		if err == nil || !strings.Contains(err.Error(), "unmarshal") {
			t.Fatalf("expected unmarshal error, got %v", err)
		}
	})

	t.Run("empty command after sanitize", func(t *testing.T) {
		t.Parallel()
		m := &meta.Module{
			ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"@@@":">=1.0.0"}}`)),
		}
		err := CheckExternalDependencies(m)
		if err == nil || !strings.Contains(err.Error(), "binary dependency command is empty") {
			t.Fatalf("expected empty command error, got %v", err)
		}
	})
}

func TestCheckExternalDependenciesBinaryVersionBranches(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))

	writeVersionBinary(t, dir, "covwave_no_semver", "no-digits-here", true)
	err := CheckExternalDependencies(&meta.Module{
		ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"covwave_no_semver":">=1.0.0"}}`)),
	})
	if err == nil || !strings.Contains(err.Error(), "invalid version format") {
		t.Fatalf("expected invalid version format, got %v", err)
	}

	writeVersionBinary(t, dir, "covwave_ok", "tool 1.2.3", true)
	err = CheckExternalDependencies(&meta.Module{
		ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"covwave_ok":">>>"}}`)),
	})
	if err == nil || !strings.Contains(err.Error(), "invalid version constraint") {
		t.Fatalf("expected invalid constraint, got %v", err)
	}

	err = CheckExternalDependencies(&meta.Module{
		ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"covwave_ok":">=9.0.0"}}`)),
	})
	if err == nil || !strings.Contains(err.Error(), "does not satisfy requirement") {
		t.Fatalf("expected unsatisfied constraint, got %v", err)
	}

	if err := CheckExternalDependencies(&meta.Module{
		ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"covwave_ok":">=1.0.0"}}`)),
	}); err != nil {
		t.Fatalf("satisfied constraint: %v", err)
	}

	writeVersionBinary(t, dir, "covwave_bad_patch", "release 999999999999999999999999.9.9", true)
	err = CheckExternalDependencies(&meta.Module{
		ExternalDependencies: datatypes.JSON([]byte(`{"binary":{"covwave_bad_patch":">=1.0.0"}}`)),
	})
	if err == nil || !strings.Contains(err.Error(), "failed to parse version") {
		t.Fatalf("expected parse version error, got %v", err)
	}
}
