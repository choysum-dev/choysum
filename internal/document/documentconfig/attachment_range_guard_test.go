// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package documentconfig

import (
	"strings"
	"testing"
)

func TestValidateDocumentAttachmentConfigRangeGuards(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*AttachmentConfig)
		want   string
	}{
		{name: "upload session low", mutate: func(att *AttachmentConfig) { att.UploadSessionTTLSeconds = 1 }, want: "uploadSessionTtlSeconds"},
		{name: "upload session high", mutate: func(att *AttachmentConfig) { att.UploadSessionTTLSeconds = 3601 }, want: "uploadSessionTtlSeconds"},
		{name: "finalize window low", mutate: func(att *AttachmentConfig) { att.FinalizeBindWindowSeconds = 1 }, want: "finalizeBindWindowSeconds"},
		{name: "finalize window high", mutate: func(att *AttachmentConfig) { att.FinalizeBindWindowSeconds = 3601 }, want: "finalizeBindWindowSeconds"},
		{name: "grace low", mutate: func(att *AttachmentConfig) { att.UnboundObjectGraceSeconds = 1 }, want: "unboundObjectGraceSeconds"},
		{name: "grace high", mutate: func(att *AttachmentConfig) { att.UnboundObjectGraceSeconds = 604801 }, want: "unboundObjectGraceSeconds"},
		{name: "ledger low", mutate: func(att *AttachmentConfig) { att.MutationLedgerRetentionDays = 1 }, want: "mutationLedgerRetentionDays"},
		{name: "ledger high", mutate: func(att *AttachmentConfig) { att.MutationLedgerRetentionDays = 181 }, want: "mutationLedgerRetentionDays"},
		{name: "audit low", mutate: func(att *AttachmentConfig) { att.AuditRetentionDays = 1 }, want: "auditRetentionDays"},
		{name: "audit high", mutate: func(att *AttachmentConfig) { att.AuditRetentionDays = 731 }, want: "auditRetentionDays"},
		{name: "cleanup base low", mutate: func(att *AttachmentConfig) { att.CleanupRetryBaseSeconds = 1 }, want: "cleanupRetryBaseSeconds"},
		{name: "cleanup base high", mutate: func(att *AttachmentConfig) { att.CleanupRetryBaseSeconds = 301 }, want: "cleanupRetryBaseSeconds"},
		{name: "cleanup attempts high", mutate: func(att *AttachmentConfig) { att.CleanupMaxAttempts = 100 }, want: "cleanupMaxAttempts"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			att := *NewDefaultDocumentConfig().Attachment
			tt.mutate(&att)
			err := ValidateDocumentAttachmentConfig(&att)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v", err)
			}
		})
	}
}

func TestValidateDocumentAttachmentConfigAcceptsBounds(t *testing.T) {
	for _, ttl := range []int{60, 3600} {
		att := *NewDefaultDocumentConfig().Attachment
		att.UploadSessionTTLSeconds = ttl
		if err := ValidateDocumentAttachmentConfig(&att); err != nil {
			t.Fatalf("upload session %d = %v", ttl, err)
		}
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
