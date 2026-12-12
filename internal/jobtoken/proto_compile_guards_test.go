// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import "testing"

func TestMemoryResolverRejectsUnknownProtoFile(t *testing.T) {
	t.Parallel()
	resolver := &memoryResolver{}
	if _, err := resolver.FindFileByPath("missing/job_token.proto"); err == nil {
		t.Fatal("expected error for unknown proto path")
	}
}

func TestJobTokenDescriptorHelpersReturnConcreteTypes(t *testing.T) {
	t.Parallel()
	md, err := MethodDesc()
	if err != nil || md == nil {
		t.Fatalf("MethodDesc = %v err=%v", md, err)
	}
	req, err := ReqDesc()
	if err != nil || req == nil {
		t.Fatalf("ReqDesc = %v err=%v", req, err)
	}
	resp, err := RespDesc()
	if err != nil || resp == nil {
		t.Fatalf("RespDesc = %v err=%v", resp, err)
	}
	if string(md.Input().FullName()) != string(req.FullName()) {
		t.Fatalf("method input %s != req %s", md.Input().FullName(), req.FullName())
	}
	if string(md.Output().FullName()) != string(resp.FullName()) {
		t.Fatalf("method output %s != resp %s", md.Output().FullName(), resp.FullName())
	}
}
