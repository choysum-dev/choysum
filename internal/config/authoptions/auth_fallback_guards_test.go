// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

import (
	"strings"
	"testing"
)

func TestApplyViperDefaultsNilViper(t *testing.T) {
	t.Parallel()
	if err := ApplyViperDefaults(nil); err == nil || !strings.Contains(err.Error(), "viper instance is required") {
		t.Fatalf("nil viper = %v", err)
	}
}

func TestNewDefaultAuthConfigWithChoysumRootGuards(t *testing.T) {
	t.Parallel()
	if _, err := NewDefaultAuthConfigWithChoysumRoot("   "); err == nil || !strings.Contains(err.Error(), "choysumRoot is required") {
		t.Fatalf("blank root = %v", err)
	}
	if _, err := NewDefaultAuthConfigWithChoysumRoot(string([]byte{'/'})); err == nil || !strings.Contains(err.Error(), "non-root directory") {
		t.Fatalf("filesystem root = %v", err)
	}
	cfg, err := NewDefaultAuthConfigWithChoysumRoot(t.TempDir())
	if err != nil || cfg == nil || cfg.JWT == nil {
		t.Fatalf("temp root = (%#v, %v)", cfg, err)
	}
}