// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tippb

import (
	"testing"
)

func TestTipGeneratedProtoAPI(t *testing.T) {
	t.Parallel()

	var nilTip *Tip
	if got := nilTip.GetTopic(); got != "" {
		t.Fatalf("nil GetTopic() = %q", got)
	}
	if got := nilTip.GetAtUnixMs(); got != 0 {
		t.Fatalf("nil GetAtUnixMs() = %d", got)
	}
	if got := nilTip.GetSource(); got != "" {
		t.Fatalf("nil GetSource() = %q", got)
	}
	if got := nilTip.GetModel(); got != "" {
		t.Fatalf("nil GetModel() = %q", got)
	}
	if got := nilTip.GetResId(); got != "" {
		t.Fatalf("nil GetResId() = %q", got)
	}
	if got := nilTip.GetMessageId(); got != "" {
		t.Fatalf("nil GetMessageId() = %q", got)
	}
	if got := nilTip.GetUserId(); got != "" {
		t.Fatalf("nil GetUserId() = %q", got)
	}
	if nilTip.ProtoReflect() == nil {
		t.Fatal("nil ProtoReflect() returned nil")
	}
	if _, idx := (*Tip)(nil).Descriptor(); len(idx) != 1 {
		t.Fatalf("nil Descriptor idx = %#v", idx)
	}
	(*Tip)(nil).ProtoMessage()

	tip := &Tip{
		Topic:     "topic",
		AtUnixMs:  42,
		Source:    "src",
		Model:     "model",
		ResId:     "res",
		MessageId: "msg",
		UserId:    "user",
	}
	if tip.GetTopic() != "topic" || tip.GetAtUnixMs() != 42 || tip.GetSource() != "src" ||
		tip.GetModel() != "model" || tip.GetResId() != "res" || tip.GetMessageId() != "msg" ||
		tip.GetUserId() != "user" {
		t.Fatalf("populated getters = %#v", tip)
	}
	ref := tip.ProtoReflect()
	if ref.Descriptor().FullName() != "tip.Tip" {
		t.Fatalf("descriptor full name = %v", ref.Descriptor().FullName())
	}
	if ref2 := tip.ProtoReflect(); ref2 == nil {
		t.Fatal("second ProtoReflect returned nil")
	}
	if tip.String() == "" {
		t.Fatal("String() empty")
	}
	tip.Reset()
	if tip.GetTopic() != "" {
		t.Fatal("Reset did not clear topic")
	}
	if _, idx := tip.Descriptor(); len(idx) != 1 {
		t.Fatalf("Descriptor idx = %#v", idx)
	}
}

func TestSubscribeThreadReqGeneratedProtoAPI(t *testing.T) {
	t.Parallel()
	var nilReq *SubscribeThreadReq
	if got := nilReq.GetModel(); got != "" {
		t.Fatalf("nil GetModel() = %q", got)
	}
	if got := nilReq.GetResId(); got != "" {
		t.Fatalf("nil GetResId() = %q", got)
	}
	if nilReq.ProtoReflect() == nil {
		t.Fatal("nil ProtoReflect() returned nil")
	}
	(*SubscribeThreadReq)(nil).ProtoMessage()

	req := &SubscribeThreadReq{Model: "m", ResId: "r"}
	if req.GetModel() != "m" || req.GetResId() != "r" {
		t.Fatalf("getters = %#v", req)
	}
	_ = req.ProtoReflect()
	_ = req.String()
	req.Reset()
	if req.GetModel() != "" {
		t.Fatal("Reset did not clear model")
	}
	if _, idx := req.Descriptor(); len(idx) != 1 {
		t.Fatalf("Descriptor idx = %#v", idx)
	}
}

func TestSubscribeNotificationsReqGeneratedProtoAPI(t *testing.T) {
	t.Parallel()
	var nilReq *SubscribeNotificationsReq
	if nilReq.ProtoReflect() == nil {
		t.Fatal("nil ProtoReflect() returned nil")
	}
	(*SubscribeNotificationsReq)(nil).ProtoMessage()
	req := &SubscribeNotificationsReq{}
	_ = req.ProtoReflect()
	_ = req.String()
	req.Reset()
	if _, idx := req.Descriptor(); len(idx) != 1 {
		t.Fatalf("Descriptor idx = %#v", idx)
	}
}

func TestSubscribeModuleOpReqGeneratedProtoAPI(t *testing.T) {
	t.Parallel()
	var nilReq *SubscribeModuleOpReq
	if got := nilReq.GetJobId(); got != "" {
		t.Fatalf("nil GetJobId() = %q", got)
	}
	if got := nilReq.GetOperationId(); got != "" {
		t.Fatalf("nil GetOperationId() = %q", got)
	}
	if nilReq.ProtoReflect() == nil {
		t.Fatal("nil ProtoReflect() returned nil")
	}
	(*SubscribeModuleOpReq)(nil).ProtoMessage()

	req := &SubscribeModuleOpReq{JobId: "job", OperationId: "op"}
	if req.GetJobId() != "job" || req.GetOperationId() != "op" {
		t.Fatalf("getters = %#v", req)
	}
	_ = req.ProtoReflect()
	_ = req.String()
	req.Reset()
	if req.GetJobId() != "" {
		t.Fatal("Reset did not clear job id")
	}
	if _, idx := req.Descriptor(); len(idx) != 1 {
		t.Fatalf("Descriptor idx = %#v", idx)
	}
}

func TestFileTipProtoDescriptor(t *testing.T) {
	t.Parallel()
	if File_tip_proto == nil {
		t.Fatal("File_tip_proto is nil")
	}
	if got := File_tip_proto.Path(); got != "tip.proto" {
		t.Fatalf("file path = %q", got)
	}
	msgs := File_tip_proto.Messages()
	var foundTip bool
	for i := 0; i < msgs.Len(); i++ {
		if string(msgs.Get(i).FullName()) == "tip.Tip" {
			foundTip = true
			break
		}
	}
	if !foundTip {
		t.Fatal("tip.Tip message not in file descriptor")
	}
}

func TestFileTipProtoInitEarlyReturn(t *testing.T) {
	t.Parallel()
	if File_tip_proto == nil {
		t.Fatal("expected file descriptor initialized")
	}
	saved := File_tip_proto
	file_tip_proto_init()
	if File_tip_proto != saved {
		t.Fatal("file_tip_proto_init mutated an already-initialized descriptor")
	}
}
