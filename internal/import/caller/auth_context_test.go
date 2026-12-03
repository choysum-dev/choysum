// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller_test

import (
	"context"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/pkg/auth"
)

type authRPCTestIdentity struct {
	userID   string
	tokenID  string
	metadata map[string]interface{}
}

func (i authRPCTestIdentity) GetUserID() string                   { return i.userID }
func (i authRPCTestIdentity) GetTokenID() string                  { return i.tokenID }
func (i authRPCTestIdentity) GetMetadata() map[string]interface{} { return i.metadata }
func (i authRPCTestIdentity) IsValid() bool                       { return i.userID != "" }

func TestAuthRPCContext_IncludesReqCarrier(t *testing.T) {
	t.Parallel()
	ctx := auth.ContextWithIdentity(context.Background(), authRPCTestIdentity{
		userID:  "user-1",
		tokenID: "tok-1",
		metadata: map[string]interface{}{
			"activeCompanyId":   "co-1",
			"enabledCompanyIds": []string{"co-1", "co-2"},
			"allowedCompanyIds": []any{"co-1", "co-2"},
		},
	})

	got := importcaller.AuthRPCContext(ctx, "")
	identity, ok := got["identity"].(map[string]any)
	if !ok || identity["userId"] != "user-1" || identity["tokenId"] != "tok-1" {
		t.Fatalf("identity = %#v", got["identity"])
	}
	baseCtx, ok := got["ctx"].(map[string]any)
	if !ok || baseCtx["activeCompanyId"] != "co-1" {
		t.Fatalf("ctx = %#v", got["ctx"])
	}
	reqMeta, ok := got["req"].(map[string]any)
	if !ok {
		t.Fatal("req carrier missing: RecordRule bypass needs a mutable req map")
	}
	if reqMeta["kind"] != "hub" {
		t.Fatalf("req.kind = %#v, want hub", reqMeta["kind"])
	}
	if depth, ok := reqMeta["depth"].(int); !ok || depth != 0 {
		t.Fatalf("req.depth = %#v, want 0", reqMeta["depth"])
	}

	merged := importcaller.MergeExportContext(got)
	if _, ok := merged["req"].(map[string]any); !ok {
		t.Fatalf("MergeExportContext must preserve req, got %#v", merged["req"])
	}
	if _, ok := merged["identity"].(map[string]any); !ok {
		t.Fatalf("MergeExportContext must preserve identity, got %#v", merged["identity"])
	}
}

func TestAuthRPCContext_ExplicitCompanyOverridesMetadata(t *testing.T) {
	t.Parallel()
	ctx := auth.ContextWithIdentity(context.Background(), authRPCTestIdentity{
		userID: "user-1",
		metadata: map[string]interface{}{
			"activeCompanyId":   "co-meta",
			"enabledCompanyIds": []string{"co-meta", "co-other"},
		},
	})
	got := importcaller.AuthRPCContext(ctx, " co-explicit ")
	baseCtx, _ := got["ctx"].(map[string]any)
	if baseCtx["activeCompanyId"] != "co-explicit" {
		t.Fatalf("activeCompanyId = %#v", baseCtx["activeCompanyId"])
	}
	enabled, ok := baseCtx["enabledCompanyIds"].([]string)
	if !ok || len(enabled) != 1 || enabled[0] != "co-explicit" {
		t.Fatalf("enabledCompanyIds = %#v, want exclusive [co-explicit]", baseCtx["enabledCompanyIds"])
	}
}

func TestAuthRPCContext_CompanyIdMetadataFallback(t *testing.T) {
	t.Parallel()
	ctx := auth.ContextWithIdentity(context.Background(), authRPCTestIdentity{
		userID: "user-1",
		metadata: map[string]interface{}{
			"companyId": "  co-fallback  ",
		},
	})
	got := importcaller.AuthRPCContext(ctx, "")
	baseCtx, _ := got["ctx"].(map[string]any)
	if baseCtx["activeCompanyId"] != "co-fallback" {
		t.Fatalf("activeCompanyId = %#v", baseCtx["activeCompanyId"])
	}
	enabled, ok := baseCtx["enabledCompanyIds"].([]string)
	if !ok || len(enabled) != 1 || enabled[0] != "co-fallback" {
		t.Fatalf("enabledCompanyIds = %#v", baseCtx["enabledCompanyIds"])
	}
}
