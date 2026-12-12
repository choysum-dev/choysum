// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package otelmw

import (
	"context"
	"errors"
	"testing"

	"go.opentelemetry.io/otel/exporters/stdout/stdoutmetric"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdkresource "go.opentelemetry.io/otel/sdk/resource"
)

func TestNewTelemetryResourceInitFailure(t *testing.T) {
	orig := otelResourceNew
	otelResourceNew = func(context.Context, ...sdkresource.Option) (*sdkresource.Resource, error) {
		return nil, errors.New("resource init failed")
	}
	t.Cleanup(func() { otelResourceNew = orig })

	if _, err := NewTelemetry("broken-resource", false); err == nil {
		t.Fatal("expected resource init error")
	}
}

func TestNewTelemetryExporterInitFailures(t *testing.T) {
	t.Run("stdout trace exporter", func(t *testing.T) {
		orig := otelStdoutTraceNew
		otelStdoutTraceNew = func(...stdouttrace.Option) (*stdouttrace.Exporter, error) {
			return nil, errors.New("trace exporter failed")
		}
		t.Cleanup(func() { otelStdoutTraceNew = orig })

		if _, err := NewTelemetry("broken-trace", false); err == nil {
			t.Fatal("expected trace exporter error")
		}
	})

	t.Run("stdout metric exporter", func(t *testing.T) {
		orig := otelStdoutMetricNew
		otelStdoutMetricNew = func(...stdoutmetric.Option) (sdkmetric.Exporter, error) {
			return nil, errors.New("metric exporter failed")
		}
		t.Cleanup(func() { otelStdoutMetricNew = orig })

		if _, err := NewTelemetry("broken-metric", false); err == nil {
			t.Fatal("expected metric exporter error")
		}
	})
}
