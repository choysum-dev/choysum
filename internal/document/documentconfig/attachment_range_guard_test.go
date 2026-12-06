// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package documentconfig

import (
	"strings"
	"testing"
)

func TestValidateDocumentAttachmentConfigRangeGuards(t *testing.T) {
	base := *NewDefaultDocumentConfig().Attachment
	cases := []struct {
		name   string
		mutate func(*AttachmentConfig)
		want   string
	}{
		{name: "upload session", mutate: func(att *AttachmentConfig) { att.UploadSessionTTLSeconds = 1 }, want: "uploadSessionTtlSeconds"},
		{name: "finalize window", mutate: func(att *AttachmentConfig) { att.FinalizeBindWindowSeconds = 1 }, want: "finalizeBindWindowSeconds"},
		{name: "grace", mutate: func(att *AttachmentConfig) { att.UnboundObjectGraceSeconds = 1 }, want: "unboundObjectGraceSeconds"},
		{name: "ledger", mutate: func(att *AttachmentConfig) { att.MutationLedgerRetentionDays = 1 }, want: "mutationLedgerRetentionDays"},
		{name: "audit", mutate: func(att *AttachmentConfig) { att.AuditRetentionDays = 1 }, want: "auditRetentionDays"},
		{name: "cleanup base", mutate: func(att *AttachmentConfig) { att.CleanupRetryBaseSeconds = 1 }, want: "cleanupRetryBaseSeconds"},
		{name: "cleanup attempts", mutate: func(att *AttachmentConfig) { att.CleanupMaxAttempts = 100 }, want: "cleanupMaxAttempts"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			att := base
			tt.mutate(&att)
			err := ValidateDocumentAttachmentConfig(&att)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v", err)
			}
		})
	}
}

func TestMergeDocumentConfigNilAttachmentAndS3Copy(t *testing.T) {
	cfg := &DocumentConfig{Attachment: &AttachmentConfig{Backend: "db"}}
	got := MergeDocumentConfig(cfg, &DocumentConfig{})
	if got != cfg || got.Attachment.S3 != nil {
		t.Fatalf("nil defaults attachment = %#v", got.Attachment)
	}

	endpoint := "http://127.0.0.1:9000"
	defaults := &DocumentConfig{Attachment: &AttachmentConfig{S3: &AttachmentS3Config{Endpoint: endpoint}}}
	cfg = &DocumentConfig{Attachment: &AttachmentConfig{Backend: "s3"}}
	got = MergeDocumentConfig(cfg, defaults)
	if got.Attachment.S3 == nil || got.Attachment.S3.Endpoint != endpoint {
		t.Fatalf("s3 = %#v", got.Attachment.S3)
	}
	if got.Attachment.S3 == defaults.Attachment.S3 {
		t.Fatal("s3 config was not copied")
	}
}
