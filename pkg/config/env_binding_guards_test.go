// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"reflect"
	"testing"

	"github.com/spf13/viper"
)

// TestBindStructEnvSkipsUnexportedFields must not call t.Parallel.
// t.Setenv updates the process environment.
func TestBindStructEnvSkipsUnexportedFields(t *testing.T) {
	type hiddenOnly struct {
		secret int `mapstructure:"secret"`
	}
	if err := bindStructEnv(nil, reflect.TypeOf(hiddenOnly{}), nil); err != nil {
		t.Fatalf("bindStructEnv(unexported only) = %v", err)
	}

	type mixed struct {
		secret  int    `mapstructure:"secret"`
		Visible string `mapstructure:"visible"`
		Nested  struct {
			Name string `mapstructure:"name"`
		} `mapstructure:"nested"`
	}
	v := viper.New()
	v.SetEnvPrefix("GUARDCFG")
	if err := bindStructEnv(v, reflect.TypeOf(mixed{}), nil); err != nil {
		t.Fatalf("bindStructEnv() error = %v", err)
	}

	t.Setenv("GUARDCFG_VISIBLE", "shown")
	t.Setenv("GUARDCFG_NESTED_NAME", "inner")
	t.Setenv("GUARDCFG_SECRET", "nope")

	if got := v.GetString("visible"); got != "shown" {
		t.Fatalf("visible = %q, want shown", got)
	}
	if got := v.GetString("nested.name"); got != "inner" {
		t.Fatalf("nested.name = %q, want inner", got)
	}
	if got := v.Get("secret"); got != nil {
		t.Fatalf("unexported secret was bound: %#v", got)
	}
}
