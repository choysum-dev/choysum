// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/grpcclient/authpb"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
)

type guardACLUserServer struct {
	authpb.UnimplementedUserServer
	resp *authpb.User_CheckMethodAccess_Resp
}

func (s *guardACLUserServer) CheckMethodAccess(context.Context, *authpb.User_CheckMethodAccess_Req) (*authpb.User_CheckMethodAccess_Resp, error) {
	return s.resp, nil
}

func TestCheckMethodAccess_GRPCClientDecisionEnvelope(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcMethodAccess = true
	runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

	lis := bufconn.Listen(1024 * 1024)
	grpcServer := grpc.NewServer()
	authpb.RegisterUserServer(grpcServer, &guardACLUserServer{
		resp: &authpb.User_CheckMethodAccess_Resp{
			Result: &authpb.MethodAccessDecision{
				Allowed:    true,
				Reason:     "grpc_allow",
				HitRuleIds: []string{"rule-grpc"},
			},
		},
	})
	go func() { _ = grpcServer.Serve(lis) }()
	t.Cleanup(grpcServer.Stop)

	var conn *grpc.ClientConn
	t.Cleanup(func() {
		if conn != nil {
			_ = conn.Close()
		}
	})
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "auth.User" {
			return nil, errors.New("unexpected service")
		}
		if conn != nil {
			return conn, nil
		}
		c, err := grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
		if err != nil {
			return nil, err
		}
		conn = c
		return conn, nil
	}

	svc := &ApplicationService{
		runtimeScope:  runtimeScope,
		hasGrpcMethod: func(string) bool { return false }, // force typed gRPC client path
	}
	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)

	allowed, routing, diag, err := svc.guard().checkMethodAccess(
		ctx,
		runtimeScope,
		map[string]interface{}{"req": map[string]any{"depth": 0}},
		"/base.Company/Create",
		"co-1",
	)
	if err != nil {
		t.Fatalf("checkMethodAccess: %v", err)
	}
	if !allowed || routing != nil {
		t.Fatalf("allowed=%v routing=%#v", allowed, routing)
	}
	if diag.reason != "grpc_allow" || len(diag.hitRuleIds) != 1 || diag.hitRuleIds[0] != "rule-grpc" {
		t.Fatalf("diag = %+v", diag)
	}
}
