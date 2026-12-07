// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"strings"
	"testing"

	"github.com/spf13/viper"
)

func TestDocumentAttachmentRejectsTypedEntryPolicySkips(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name       string
		method     string
		policy     EntryMethodConfig
		wantErrSub string
	}{
		{
			name:       "skip authentication",
			method:     "document.AttachmentContent/PrepareUpload",
			policy:     EntryMethodConfig{SkipAuthentication: true},
			wantErrSub: `auth.grpcEntryPolicy["document.AttachmentContent/PrepareUpload"].skipAuthentication must be false`,
		},
		{
			name:       "skip method access",
			method:     "document.AttachmentBinding/Bind",
			policy:     EntryMethodConfig{SkipMethodAccess: true},
			wantErrSub: `auth.grpcEntryPolicy["document.AttachmentBinding/Bind"].skipMethodAccess must be false`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg := &Config{
				Auth: &AuthConfig{
					GrpcEntryPolicy: map[string]*EntryMethodConfig{
						tc.method: &tc.policy,
					},
				},
			}
			err := cfg.normalizeAndValidateDocumentAttachmentConfig(viper.New())
			if err == nil || !strings.Contains(err.Error(), tc.wantErrSub) {
				t.Fatalf("normalizeAndValidateDocumentAttachmentConfig() err = %v", err)
			}
		})
	}
}
