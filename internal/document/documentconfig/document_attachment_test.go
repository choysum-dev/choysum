// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package documentconfig

import (
	"bytes"
	"strings"
	"testing"

	authoptions "github.com/choysum-dev/choysum/internal/config/authoptions"
	"github.com/spf13/viper"
)

func TestNewDefaultDocumentConfigAndViperDefaults(t *testing.T) {
	cfg := NewDefaultDocumentConfig()
	if cfg == nil || cfg.Attachment == nil || cfg.Attachment.S3 == nil {
		t.Fatal("expected default attachment+s3")
	}
	if cfg.Attachment.Backend != "db" || cfg.Attachment.DownloadURLTTLSeconds != 120 {
		t.Fatalf("defaults = %#v", cfg.Attachment)
	}

	ApplyViperDefaults(nil)
	v := viper.New()
	ApplyViperDefaults(v)
	if got := v.GetString("document.attachment.backend"); got != "db" {
		t.Fatalf("viper backend = %q", got)
	}
	if got := v.GetInt("document.attachment.downloadUrlTtlSeconds"); got != 120 {
		t.Fatalf("viper ttl = %d", got)
	}
}

func TestApplyLegacyAttachmentCompat(t *testing.T) {
	ApplyLegacyAttachmentCompat(nil, viper.New(), &bytes.Buffer{})
	ApplyLegacyAttachmentCompat(&AttachmentConfig{}, nil, &bytes.Buffer{})

	v := viper.New()
	v.SetConfigType("yaml")
	if err := v.ReadConfig(strings.NewReader(`
document:
  attachment:
    signUrlTtlSeconds: 60
`)); err != nil {
		t.Fatalf("ReadConfig: %v", err)
	}
	att := &AttachmentConfig{Backend: "db", DownloadURLTTLSeconds: 120}
	var warn bytes.Buffer
	ApplyLegacyAttachmentCompat(att, v, &warn)
	if att.DownloadURLTTLSeconds != 60 {
		t.Fatalf("legacy ttl = %d", att.DownloadURLTTLSeconds)
	}
	if !strings.Contains(warn.String(), AttachmentLegacyTTLKey) || !strings.Contains(warn.String(), "deprecated") {
		t.Fatalf("warn = %q", warn.String())
	}

	vBoth := viper.New()
	vBoth.SetConfigType("yaml")
	if err := vBoth.ReadConfig(strings.NewReader(`
document:
  attachment:
    signUrlTtlSeconds: 60
    downloadUrlTtlSeconds: 90
`)); err != nil {
		t.Fatalf("ReadConfig both: %v", err)
	}
	attBoth := &AttachmentConfig{DownloadURLTTLSeconds: 90}
	warn.Reset()
	ApplyLegacyAttachmentCompat(attBoth, vBoth, &warn)
	if attBoth.DownloadURLTTLSeconds != 90 {
		t.Fatalf("both keys should keep new ttl, got %d", attBoth.DownloadURLTTLSeconds)
	}
	if !strings.Contains(warn.String(), "both") {
		t.Fatalf("both-keys warn = %q", warn.String())
	}

	vDB := viper.New()
	vDB.SetConfigType("yaml")
	if err := vDB.ReadConfig(strings.NewReader(`
document:
  attachment:
    backend: db
    s3:
      bucket: ignored
`)); err != nil {
		t.Fatalf("ReadConfig s3-ignored: %v", err)
	}
	warn.Reset()
	ApplyLegacyAttachmentCompat(&AttachmentConfig{Backend: "db"}, vDB, &warn)
	if !strings.Contains(warn.String(), "ignored when") {
		t.Fatalf("s3-ignored warn = %q", warn.String())
	}

	emitDocumentConfigWarning(nil, "noop %s", "x")
}

func TestHasAttachmentS3ConfigInFile(t *testing.T) {
	if HasAttachmentS3ConfigInFile(nil) {
		t.Fatal("nil viper")
	}
	v := viper.New()
	v.SetConfigType("yaml")
	if err := v.ReadConfig(strings.NewReader(`
document:
  attachment:
    s3:
      region: us-west-2
`)); err != nil {
		t.Fatalf("ReadConfig: %v", err)
	}
	if !HasAttachmentS3ConfigInFile(v) {
		t.Fatal("expected region key to count")
	}
}

func TestMergeDocumentConfig(t *testing.T) {
	def := NewDefaultDocumentConfig()
	if MergeDocumentConfig(nil, nil) != nil {
		t.Fatal("nil,nil")
	}
	if got := MergeDocumentConfig(nil, def); got != def {
		t.Fatal("nil cfg returns defaults")
	}
	if got := MergeDocumentConfig(&DocumentConfig{}, nil); got == nil || got.Attachment != nil {
		t.Fatalf("nil defaults = %#v", got)
	}

	cfg := &DocumentConfig{}
	got := MergeDocumentConfig(cfg, def)
	if got.Attachment == nil || got.Attachment.Backend != "db" {
		t.Fatalf("filled attachment = %#v", got.Attachment)
	}

	partial := &DocumentConfig{Attachment: &AttachmentConfig{Backend: " ", S3: &AttachmentS3Config{}}}
	got = MergeDocumentConfig(partial, def)
	if got.Attachment.Backend != "db" || got.Attachment.S3.Endpoint == "" || got.Attachment.MaxUploadBytes <= 0 {
		t.Fatalf("partial merge = %#v", got.Attachment)
	}

	noDefS3 := &DocumentConfig{Attachment: &AttachmentConfig{Backend: "db"}}
	got = MergeDocumentConfig(&DocumentConfig{Attachment: &AttachmentConfig{Backend: "s3"}}, noDefS3)
	if got.Attachment.S3 == nil {
		t.Fatal("expected empty s3 when defaults lack s3")
	}
}

func TestValidateDocumentAttachmentConfig(t *testing.T) {
	if err := ValidateDocumentAttachmentConfig(nil); err == nil {
		t.Fatal("nil att")
	}

	ok := NewDefaultDocumentConfig().Attachment
	if err := ValidateDocumentAttachmentConfig(ok); err != nil {
		t.Fatalf("default: %v", err)
	}

	badBackend := *ok
	badBackend.Backend = "gcs"
	if err := ValidateDocumentAttachmentConfig(&badBackend); err == nil || !strings.Contains(err.Error(), "backend") {
		t.Fatalf("bad backend = %v", err)
	}

	emptyBackend := *ok
	emptyBackend.Backend = " "
	if err := ValidateDocumentAttachmentConfig(&emptyBackend); err != nil || emptyBackend.Backend != "db" {
		t.Fatalf("empty backend normalize = %q err=%v", emptyBackend.Backend, err)
	}

	lowTTL := *ok
	lowTTL.DownloadURLTTLSeconds = 1
	if err := ValidateDocumentAttachmentConfig(&lowTTL); err == nil {
		t.Fatal("ttl range")
	}

	zeroUpload := *ok
	zeroUpload.MaxUploadBytes = 0
	if err := ValidateDocumentAttachmentConfig(&zeroUpload); err == nil || !strings.Contains(err.Error(), "maxUploadBytes") {
		t.Fatalf("maxUploadBytes = %v", err)
	}

	s3 := *ok
	s3.Backend = "s3"
	s3.S3 = nil
	if err := ValidateDocumentAttachmentConfig(&s3); err == nil || !strings.Contains(err.Error(), "s3 is required") {
		t.Fatalf("s3 nil = %v", err)
	}
	s3.S3 = &AttachmentS3Config{}
	if err := ValidateDocumentAttachmentConfig(&s3); err == nil || !strings.Contains(err.Error(), "endpoint") {
		t.Fatalf("s3 endpoint = %v", err)
	}
	s3.S3.Endpoint = "http://localhost:9000"
	if err := ValidateDocumentAttachmentConfig(&s3); err == nil || !strings.Contains(err.Error(), "bucket") {
		t.Fatalf("s3 bucket = %v", err)
	}
	s3.S3.Bucket = "b"
	if err := ValidateDocumentAttachmentConfig(&s3); err == nil || !strings.Contains(err.Error(), "accessKey") {
		t.Fatalf("s3 accessKey = %v", err)
	}
	s3.S3.AccessKey = "ak"
	if err := ValidateDocumentAttachmentConfig(&s3); err == nil || !strings.Contains(err.Error(), "secretKey") {
		t.Fatalf("s3 secretKey = %v", err)
	}
	s3.S3.SecretKey = "sk"
	if err := ValidateDocumentAttachmentConfig(&s3); err != nil {
		t.Fatalf("s3 ok: %v", err)
	}
}

func TestValidateAttachmentEntryPolicySkips(t *testing.T) {
	if err := ValidateAttachmentEntryPolicySkips(nil); err != nil {
		t.Fatalf("nil auth: %v", err)
	}
	if err := ValidateAttachmentEntryPolicySkips(&authoptions.AuthConfig{}); err != nil {
		t.Fatalf("nil policy: %v", err)
	}

	method := "document.AttachmentContent/PrepareUpload"
	authCfg := &authoptions.AuthConfig{
		GrpcEntryPolicy: map[string]*authoptions.EntryMethodConfig{
			method: {SkipAuthentication: true},
		},
	}
	if err := ValidateAttachmentEntryPolicySkips(authCfg); err == nil || !strings.Contains(err.Error(), "skipAuthentication") {
		t.Fatalf("skipAuth = %v", err)
	}
	authCfg.GrpcEntryPolicy[method] = &authoptions.EntryMethodConfig{SkipMethodAccess: true}
	if err := ValidateAttachmentEntryPolicySkips(authCfg); err == nil || !strings.Contains(err.Error(), "skipMethodAccess") {
		t.Fatalf("skipMethod = %v", err)
	}
	authCfg.GrpcEntryPolicy[method] = &authoptions.EntryMethodConfig{}
	if err := ValidateAttachmentEntryPolicySkips(authCfg); err != nil {
		t.Fatalf("allowed: %v", err)
	}
}

func TestValidateAttachmentEntryPolicySkipsFromRaw(t *testing.T) {
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(nil); err != nil {
		t.Fatal(err)
	}
	v := viper.New()
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err != nil {
		t.Fatal(err)
	}

	v.Set("auth.grpcEntryPolicy", map[string]any{
		"document.AttachmentContent/PrepareUpload": map[string]any{
			"skipAuthentication": true,
		},
	})
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err == nil || !strings.Contains(err.Error(), "skipAuthentication") {
		t.Fatalf("flat skipAuth = %v", err)
	}

	v.Set("auth.grpcEntryPolicy", map[string]any{
		"document": map[string]any{
			"AttachmentBinding/Unbind": map[string]any{"skipMethodAccess": true},
		},
	})
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err == nil || !strings.Contains(err.Error(), "skipMethodAccess") {
		t.Fatalf("nested skipMethod = %v", err)
	}

	// Non-map roots / non-bool fields are ignored.
	v.Set("auth.grpcEntryPolicy", "nope")
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err != nil {
		t.Fatalf("non-map: %v", err)
	}
	v.Set("auth.grpcEntryPolicy", map[interface{}]interface{}{
		"document.AttachmentContent/FinalizeUpload": map[interface{}]interface{}{
			"skipAuthentication": "yes",
		},
	})
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err != nil {
		t.Fatalf("non-bool skip: %v", err)
	}
	v.Set("auth.grpcEntryPolicy", map[interface{}]interface{}{
		"document.AttachmentContent/FinalizeUpload": map[interface{}]interface{}{
			"skipAuthentication": true,
		},
	})
	if err := ValidateAttachmentEntryPolicySkipsFromRaw(v); err == nil || !strings.Contains(err.Error(), "skipAuthentication") {
		t.Fatalf("map[interface{}] bool skipAuth = %v", err)
	}
}

func TestNormalizeEntryMethodKeyHelpers(t *testing.T) {
	if got := normalizeEntryMethodKey(" /Foo/Bar "); got != "foo/bar" {
		t.Fatalf("normalize = %q", got)
	}
	if _, ok := toStringAnyMap(123); ok {
		t.Fatal("toStringAnyMap int")
	}
}

func TestLookupMethodSkipFlags_I16(t *testing.T) {
	t.Parallel()
	raw := map[string]any{
		"svc": map[string]any{
			"Method": map[string]any{
				"skipAuthentication": true,
				"skipMethodAccess":   false,
			},
		},
		"flat": map[interface{}]interface{}{
			"skipAuthentication": true,
		},
	}
	auth, method, found := lookupMethodSkipFlagsFromRaw(raw, "svc.Method")
	if !found || !auth || method {
		t.Fatalf("nested = auth=%v method=%v found=%v", auth, method, found)
	}
	auth, method, found = lookupMethodSkipFlagsFromRaw(raw, "flat")
	if !found || !auth || method {
		t.Fatalf("flat = auth=%v method=%v found=%v", auth, method, found)
	}
	if _, _, found := lookupMethodSkipFlagsFromRaw(raw, "missing"); found {
		t.Fatal("missing should not be found")
	}
	if _, _, found := lookupMethodSkipFlagsFromRaw(raw, "svc.Other"); found {
		t.Fatal("partial nest miss should not be found")
	}
	if _, _, found := lookupMethodSkipFlagsFromRaw(map[string]any{"svc": "not-a-map"}, "svc.Method"); found {
		t.Fatal("non-map nest should not be found")
	}
	got, ok := toStringAnyMap(map[interface{}]interface{}{1: "a", "b": 2})
	if !ok {
		t.Fatal("map[interface{}]interface{} should convert")
	}
	if len(got) != 2 || got["1"] != "a" || got["b"] != 2 {
		t.Fatalf("converted map = %#v, want keys \"1\"=\"a\" and \"b\"=2", got)
	}
	if auth, method, found := extractSkipFlags("nope"); found || auth || method {
		t.Fatalf("extract non-map = %v %v %v", auth, method, found)
	}
}
