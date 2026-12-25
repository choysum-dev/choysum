// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func secretField(name, options string) *meta.Field {
	return &meta.Field{
		Name: name,
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: options,
			}},
		}},
	}
}

func TestBuildFieldResolvedSpecSecretValidationErrors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		field   string
		options string
		want    string
	}{
		{name: "not bool", field: "Token", options: `{"type":"varchar","secret":"yes"}`, want: "@Field(Token) secret must be a boolean"},
		{name: "one to many", field: "Lines", options: `{"type":"OneToMany","secret":true}`, want: "@Field(Lines) secret is not supported on OneToMany fields"},
		{name: "many to many", field: "Tags", options: `{"type":"ManyToMany","secret":true}`, want: "@Field(Tags) secret is not supported on ManyToMany fields"},
		{name: "properties", field: "Extra", options: `{"type":"properties","secret":true}`, want: "@Field(Extra) secret is not supported on properties fields"},
		{name: "comments", field: "Comments", options: `{"type":"comments","secret":true}`, want: "@Field(Comments) secret is not supported on comments fields"},
		{name: "tracking", field: "Token", options: `{"type":"varchar","secret":true,"tracking":true}`, want: "@Field(Token) cannot combine secret and tracking"},
		{name: "copy true", field: "Token", options: `{"type":"varchar","secret":true,"copy":true}`, want: "@Field(Token) secret cannot combine with copy: true"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := buildFieldResolvedSpec(secretField(tc.field, tc.options), nil, nil, "demo", "demo.scope", nil)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}
