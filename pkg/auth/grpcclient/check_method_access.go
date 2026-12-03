// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcclient

import (
	"context"

	"github.com/choysum-dev/choysum/pkg/auth/grpcclient/authpb"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"google.golang.org/grpc/metadata"
)

// MethodAccessDecision is the ACL outcome for a gRPC service method check.
// It mirrors auth.User.CheckMethodAccess / runtime MethodAccessDecision.
type MethodAccessDecision struct {
	Allowed    bool
	Reason     string
	HitRuleIds []string
}

func cloneMetadata(md metadata.MD) metadata.MD {
	if md == nil {
		return metadata.MD{}
	}
	out := metadata.MD{}
	for k, vv := range md {
		cp := make([]string, len(vv))
		copy(cp, vv)
		out[k] = cp
	}
	return out
}

func decisionFromProto(result *authpb.MethodAccessDecision) MethodAccessDecision {
	if result == nil {
		return MethodAccessDecision{}
	}
	hitRuleIds := result.GetHitRuleIds()
	if len(hitRuleIds) > 0 {
		hitRuleIds = append([]string(nil), hitRuleIds...)
	}
	return MethodAccessDecision{
		Allowed:    result.GetAllowed(),
		Reason:     result.GetReason(),
		HitRuleIds: hitRuleIds,
	}
}

// CheckMethodAccess calls auth.User.CheckMethodAccess over gRPC using typed request/response.
//
// Fail-closed is enforced by the caller: errors are returned for the caller to treat as deny.
func CheckMethodAccess(ctx context.Context, companyId, serviceFullName string) (MethodAccessDecision, error) {
	conn, err := client.Dial(ctx, "auth.User")
	if err != nil {
		return MethodAccessDecision{}, err
	}
	grpcClient := authpb.NewUserClient(conn)

	req := &authpb.User_CheckMethodAccess_Req{
		CompanyId:       companyId,
		ServiceFullName: serviceFullName,
	}
	outCtx := ctx
	if in, ok := metadata.FromIncomingContext(ctx); ok {
		outCtx = metadata.NewOutgoingContext(ctx, cloneMetadata(in))
	}

	resp, err := grpcClient.CheckMethodAccess(outCtx, req)
	if err != nil {
		return MethodAccessDecision{}, err
	}
	return decisionFromProto(resp.GetResult()), nil
}
