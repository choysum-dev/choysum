// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

var errContractMarshal = errors.New("contract marshal guard")

func restoreContractMarshalHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		depends, entry, data, demo, external jsonMarshalFn
	}{
		jsonMarshalDependsFn, jsonMarshalEntryPointsFn, jsonMarshalDataFn,
		jsonMarshalDemoFn, jsonMarshalExternalDepsFn,
	}
	t.Cleanup(func() {
		jsonMarshalDependsFn = orig.depends
		jsonMarshalEntryPointsFn = orig.entry
		jsonMarshalDataFn = orig.data
		jsonMarshalDemoFn = orig.demo
		jsonMarshalExternalDepsFn = orig.external
	})
}

func basePkg() *PackageJSON {
	return &PackageJSON{
		Name:    "@choysum-dev/demo",
		Version: "1.0.0",
		Choysum: ChoysumMeta{
			ModuleName:  "demo",
			Application: "demo",
			Depends:     []string{"core"},
			EntryPoints: map[string]string{"web": "web/index.ts"},
			Data:        []string{"data/bootstrap.json"},
			Demo:        []string{"demo/demo.json"},
		},
	}
}

func TestPackageJSONToModuleMarshalFailures(t *testing.T) {
	cases := []struct {
		name string
		hook func()
		want string
	}{
		{
			name: "depends",
			hook: func() { jsonMarshalDependsFn = func(any) ([]byte, error) { return nil, errContractMarshal } },
			want: "marshal depends",
		},
		{
			name: "entryPoints",
			hook: func() {
				jsonMarshalDependsFn = json.Marshal
				jsonMarshalEntryPointsFn = func(any) ([]byte, error) { return nil, errContractMarshal }
			},
			want: "marshal entryPoints",
		},
		{
			name: "data",
			hook: func() {
				jsonMarshalDependsFn = json.Marshal
				jsonMarshalEntryPointsFn = json.Marshal
				jsonMarshalDataFn = func(any) ([]byte, error) { return nil, errContractMarshal }
			},
			want: "marshal data",
		},
		{
			name: "demo",
			hook: func() {
				jsonMarshalDependsFn = json.Marshal
				jsonMarshalEntryPointsFn = json.Marshal
				jsonMarshalDataFn = json.Marshal
				jsonMarshalDemoFn = func(any) ([]byte, error) { return nil, errContractMarshal }
			},
			want: "marshal demo",
		},
		{
			name: "externalDependencies",
			hook: func() {
				jsonMarshalDependsFn = json.Marshal
				jsonMarshalEntryPointsFn = json.Marshal
				jsonMarshalDataFn = json.Marshal
				jsonMarshalDemoFn = json.Marshal
				jsonMarshalExternalDepsFn = func(any) ([]byte, error) { return nil, errContractMarshal }
			},
			want: "marshal externalDependencies",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			restoreContractMarshalHooks(t)
			tc.hook()
			if _, err := PackageJSONToModule(basePkg(), "/tmp/modules/demo", nil); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("PackageJSONToModule() err = %v, want %q", err, tc.want)
			}
		})
	}
}

func TestPackageJSONToModuleNormalizeVersionFailureAfterValidate(t *testing.T) {
	restoreContractMarshalHooks(t)
	validatePackageJSONFn = func(*PackageJSON) error { return nil }
	normalizeVersionForModuleFn = func(string) (string, error) { return "", errContractMarshal }
	t.Cleanup(func() {
		validatePackageJSONFn = ValidatePackageJSON
		normalizeVersionForModuleFn = NormalizeVersion
	})
	if _, err := PackageJSONToModule(basePkg(), "/tmp/modules/demo", nil); err == nil || !errors.Is(err, errContractMarshal) {
		t.Fatalf("normalize err = %v", err)
	}
}
