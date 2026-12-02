// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package taskconfig

import (
	"testing"

	"github.com/spf13/viper"
)

func TestNewDefaultTaskConfig(t *testing.T) {
	t.Parallel()
	cfg := NewDefaultTaskConfig()
	if cfg == nil || cfg.Dispatch == nil || cfg.Schedule == nil || cfg.Worker == nil || cfg.Sanitize == nil || cfg.Retention == nil {
		t.Fatal("NewDefaultTaskConfig returned incomplete config")
	}
	if cfg.Dispatch.MaxConcurrency != 20 || cfg.Dispatch.PollIntervalMs != 5000 {
		t.Fatalf("dispatch defaults: %+v", cfg.Dispatch)
	}
	if cfg.Dispatch.DefaultJobTimeoutMs != 0 {
		t.Fatalf("DefaultJobTimeoutMs want 0, got %d", cfg.Dispatch.DefaultJobTimeoutMs)
	}
	if cfg.Schedule.MaxScheduleEnqueuesPerMinute != 60 {
		t.Fatalf("schedule default = %d", cfg.Schedule.MaxScheduleEnqueuesPerMinute)
	}
	if cfg.Worker.LeaseDurationMs != 60000 || cfg.Sanitize.ResultMaxBytes != 64*1024 {
		t.Fatalf("worker/sanitize defaults unexpected")
	}
	if cfg.Retention.TaskJob == nil || cfg.Retention.TaskExecution == nil {
		t.Fatal("retention entries missing")
	}
	if cfg.Retention.TaskJob.SucceededDays != 30 || cfg.Retention.TaskExecution.FailedDays != 30 {
		t.Fatalf("retention policy defaults: job=%+v exec=%+v", cfg.Retention.TaskJob, cfg.Retention.TaskExecution)
	}
	if cfg.Retention.TaskJob.Overrides == nil || cfg.Retention.TaskExecution.Overrides == nil {
		t.Fatal("retention override maps should be non-nil")
	}
}

func TestApplyViperDefaults(t *testing.T) {
	t.Parallel()
	ApplyViperDefaults(nil) // no-op

	v := viper.New()
	ApplyViperDefaults(v)
	if got := v.GetInt("task.dispatch.max_concurrency"); got != 20 {
		t.Fatalf("max_concurrency default = %d", got)
	}
	if got := v.GetInt("task.sanitize.result_json_max_bytes"); got != 65536 {
		t.Fatalf("result_json_max_bytes default = %d", got)
	}
	if got := v.GetInt("task.retention.task_job.failed_days"); got != 90 {
		t.Fatalf("task_job.failed_days default = %d", got)
	}
	if got := v.GetInt("task.retention.task_job_execution.succeeded_days"); got != 7 {
		t.Fatalf("task_job_execution.succeeded_days default = %d", got)
	}
	overrides := v.Get("task.retention.task_job.overrides")
	if overrides == nil {
		t.Fatal("task_job.overrides default missing")
	}
}

func TestMergeTaskConfigNilAndEarlyDispatch(t *testing.T) {
	t.Parallel()
	defaults := NewDefaultTaskConfig()
	if MergeTaskConfig(nil, nil) != nil {
		t.Fatal("both nil should return nil")
	}
	if got := MergeTaskConfig(nil, defaults); got != defaults {
		t.Fatal("nil cfg should return defaults")
	}
	partial := &TaskConfig{Dispatch: nil, Schedule: &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 1}}
	got := MergeTaskConfig(partial, defaults)
	if got.Dispatch != defaults.Dispatch {
		t.Fatal("nil Dispatch should take defaults.Dispatch")
	}
	// Early return after Dispatch assign — Schedule is left as provided.
	if got.Schedule.MaxScheduleEnqueuesPerMinute != 1 {
		t.Fatalf("schedule should remain caller value, got %d", got.Schedule.MaxScheduleEnqueuesPerMinute)
	}
}

func TestMergeTaskConfigDispatchAndScheduleFields(t *testing.T) {
	t.Parallel()
	defaults := NewDefaultTaskConfig()
	cfg := &TaskConfig{
		Dispatch: &TaskDispatchConfig{
			MaxConcurrency:       0,
			MaxConcurrencyPerApp: -1,
			PollIntervalMs:       0,
			FetchBatchSize:       0,
			ReadyQueueMax:        0,
			DefaultMaxAttempts:   0,
			RetryAfterMsCap:      0,
			BackoffMaxMs:         0,
			DefaultJobTimeoutMs:  -1, // only negative is replaced
			JobTokenTTLms:        0,
		},
		Schedule: nil,
		Worker:   &TaskWorkerConfig{HeartbeatIntervalMs: 1, LeaseDurationMs: 1, CancelPollIntervalMs: 1, AlreadyRunningRetryAfterMaxMs: 1},
		Sanitize: &TaskSanitizeConfig{PayloadMaxBytes: 1, ResultMaxBytes: 1, ErrorMaxBytes: 1},
		Retention: &TaskRetentionConfig{
			GCIntervalMs:  1,
			TaskJob:       &TaskRetentionEntry{TaskRetentionPolicy: TaskRetentionPolicy{SucceededDays: 1, FailedDays: 1, CancelledDays: 1}},
			TaskExecution: &TaskRetentionEntry{TaskRetentionPolicy: TaskRetentionPolicy{SucceededDays: 1, FailedDays: 1, CancelledDays: 1}},
		},
	}
	got := MergeTaskConfig(cfg, defaults)
	d := got.Dispatch
	if d.MaxConcurrency != defaults.Dispatch.MaxConcurrency ||
		d.MaxConcurrencyPerApp != defaults.Dispatch.MaxConcurrencyPerApp ||
		d.PollIntervalMs != defaults.Dispatch.PollIntervalMs ||
		d.FetchBatchSize != defaults.Dispatch.FetchBatchSize ||
		d.ReadyQueueMax != defaults.Dispatch.ReadyQueueMax ||
		d.DefaultMaxAttempts != defaults.Dispatch.DefaultMaxAttempts ||
		d.RetryAfterMsCap != defaults.Dispatch.RetryAfterMsCap ||
		d.BackoffMaxMs != defaults.Dispatch.BackoffMaxMs ||
		d.DefaultJobTimeoutMs != defaults.Dispatch.DefaultJobTimeoutMs ||
		d.JobTokenTTLms != defaults.Dispatch.JobTokenTTLms {
		t.Fatalf("dispatch merge incomplete: %+v", d)
	}
	if got.Schedule != defaults.Schedule {
		t.Fatal("nil Schedule should take defaults.Schedule")
	}

	// Positive DefaultJobTimeoutMs is kept (zero is also kept; only <0 merges).
	cfg2 := &TaskConfig{
		Dispatch: &TaskDispatchConfig{
			MaxConcurrency: 5, PollIntervalMs: 1, FetchBatchSize: 1, ReadyQueueMax: 1,
			DefaultMaxAttempts: 2, RetryAfterMsCap: 1, BackoffMaxMs: 1, DefaultJobTimeoutMs: 0, JobTokenTTLms: 1,
		},
		Schedule:  &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 0},
		Worker:    &TaskWorkerConfig{HeartbeatIntervalMs: 1, LeaseDurationMs: 1, CancelPollIntervalMs: 1, AlreadyRunningRetryAfterMaxMs: 1},
		Sanitize:  &TaskSanitizeConfig{PayloadMaxBytes: 1, ResultMaxBytes: 1, ErrorMaxBytes: 1},
		Retention: &TaskRetentionConfig{GCIntervalMs: 1, TaskJob: &TaskRetentionEntry{}, TaskExecution: &TaskRetentionEntry{}},
	}
	got2 := MergeTaskConfig(cfg2, defaults)
	if got2.Dispatch.DefaultJobTimeoutMs != 0 {
		t.Fatalf("zero DefaultJobTimeoutMs must be preserved, got %d", got2.Dispatch.DefaultJobTimeoutMs)
	}
	if got2.Schedule.MaxScheduleEnqueuesPerMinute != defaults.Schedule.MaxScheduleEnqueuesPerMinute {
		t.Fatalf("schedule <=0 should merge, got %d", got2.Schedule.MaxScheduleEnqueuesPerMinute)
	}
}

func TestMergeTaskConfigWorkerSanitizeRetention(t *testing.T) {
	t.Parallel()
	defaults := NewDefaultTaskConfig()

	earlyWorker := &TaskConfig{
		Dispatch: &TaskDispatchConfig{MaxConcurrency: 1, PollIntervalMs: 1, FetchBatchSize: 1, ReadyQueueMax: 1, DefaultMaxAttempts: 1, RetryAfterMsCap: 1, BackoffMaxMs: 1, JobTokenTTLms: 1},
		Schedule: &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 1},
		Worker:   nil,
	}
	got := MergeTaskConfig(earlyWorker, defaults)
	if got.Worker != defaults.Worker {
		t.Fatal("nil Worker should take defaults and return")
	}

	cfg := &TaskConfig{
		Dispatch: &TaskDispatchConfig{MaxConcurrency: 1, PollIntervalMs: 1, FetchBatchSize: 1, ReadyQueueMax: 1, DefaultMaxAttempts: 1, RetryAfterMsCap: 1, BackoffMaxMs: 1, JobTokenTTLms: 1},
		Schedule: &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 1},
		Worker:   &TaskWorkerConfig{}, // all <=0
		Sanitize: nil,
		Retention: &TaskRetentionConfig{
			GCIntervalMs: 0,
			TaskJob:      nil,
			TaskExecution: &TaskRetentionEntry{
				TaskRetentionPolicy: TaskRetentionPolicy{},
				Overrides: map[string]*TaskRetentionPolicy{
					"demo.Job": {SucceededDays: 0, FailedDays: 2, CancelledDays: 0},
					"nilPolicy": nil,
				},
			},
		},
	}
	got = MergeTaskConfig(cfg, defaults)
	if got.Worker.HeartbeatIntervalMs != defaults.Worker.HeartbeatIntervalMs ||
		got.Worker.LeaseDurationMs != defaults.Worker.LeaseDurationMs ||
		got.Worker.CancelPollIntervalMs != defaults.Worker.CancelPollIntervalMs ||
		got.Worker.AlreadyRunningRetryAfterMaxMs != defaults.Worker.AlreadyRunningRetryAfterMaxMs {
		t.Fatalf("worker merge incomplete: %+v", got.Worker)
	}
	if got.Sanitize != defaults.Sanitize {
		t.Fatal("nil Sanitize should take defaults")
	}
	if got.Retention.GCIntervalMs != defaults.Retention.GCIntervalMs {
		t.Fatalf("GCIntervalMs merge = %d", got.Retention.GCIntervalMs)
	}
	if got.Retention.TaskJob != defaults.Retention.TaskJob {
		t.Fatal("nil TaskJob should take defaults")
	}
	ov := got.Retention.TaskExecution.Overrides["demo.Job"]
	if ov == nil || ov.SucceededDays != defaults.Retention.TaskExecution.SucceededDays || ov.FailedDays != 2 || ov.CancelledDays != defaults.Retention.TaskExecution.CancelledDays {
		t.Fatalf("override merge unexpected: %+v", ov)
	}
	// nil override policy is replaced with the defaults policy values.
	if p := got.Retention.TaskExecution.Overrides["nilPolicy"]; p == nil || p.SucceededDays != defaults.Retention.TaskExecution.SucceededDays {
		t.Fatalf("nil override policy merge: %+v", p)
	}

	// Sanitize field-level merge + Retention nil early return.
	cfgSan := &TaskConfig{
		Dispatch:  &TaskDispatchConfig{MaxConcurrency: 1, PollIntervalMs: 1, FetchBatchSize: 1, ReadyQueueMax: 1, DefaultMaxAttempts: 1, RetryAfterMsCap: 1, BackoffMaxMs: 1, JobTokenTTLms: 1},
		Schedule:  &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 1},
		Worker:    &TaskWorkerConfig{HeartbeatIntervalMs: 1, LeaseDurationMs: 1, CancelPollIntervalMs: 1, AlreadyRunningRetryAfterMaxMs: 1},
		Sanitize:  &TaskSanitizeConfig{},
		Retention: nil,
	}
	gotSan := MergeTaskConfig(cfgSan, defaults)
	if gotSan.Sanitize.PayloadMaxBytes != defaults.Sanitize.PayloadMaxBytes ||
		gotSan.Sanitize.ResultMaxBytes != defaults.Sanitize.ResultMaxBytes ||
		gotSan.Sanitize.ErrorMaxBytes != defaults.Sanitize.ErrorMaxBytes {
		t.Fatalf("sanitize merge incomplete: %+v", gotSan.Sanitize)
	}
	if gotSan.Retention != defaults.Retention {
		t.Fatal("nil Retention should take defaults and return")
	}

	// TaskExecution nil takes defaults; TaskJob merges with empty overrides map init.
	cfgRet := &TaskConfig{
		Dispatch: &TaskDispatchConfig{MaxConcurrency: 1, PollIntervalMs: 1, FetchBatchSize: 1, ReadyQueueMax: 1, DefaultMaxAttempts: 1, RetryAfterMsCap: 1, BackoffMaxMs: 1, JobTokenTTLms: 1},
		Schedule: &TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 1},
		Worker:   &TaskWorkerConfig{HeartbeatIntervalMs: 1, LeaseDurationMs: 1, CancelPollIntervalMs: 1, AlreadyRunningRetryAfterMaxMs: 1},
		Sanitize: &TaskSanitizeConfig{PayloadMaxBytes: 1, ResultMaxBytes: 1, ErrorMaxBytes: 1},
		Retention: &TaskRetentionConfig{
			GCIntervalMs:  1,
			TaskJob:       &TaskRetentionEntry{Overrides: nil},
			TaskExecution: nil,
		},
	}
	gotRet := MergeTaskConfig(cfgRet, defaults)
	if gotRet.Retention.TaskExecution != defaults.Retention.TaskExecution {
		t.Fatal("nil TaskExecution should take defaults")
	}
	if gotRet.Retention.TaskJob.Overrides == nil {
		t.Fatal("TaskJob.Overrides should be initialized")
	}
	if gotRet.Retention.TaskJob.SucceededDays != defaults.Retention.TaskJob.SucceededDays {
		t.Fatalf("TaskJob policy merge = %+v", gotRet.Retention.TaskJob.TaskRetentionPolicy)
	}
}

func TestMergeRetentionEntryAndPolicyNilPaths(t *testing.T) {
	t.Parallel()
	defaults := &TaskRetentionEntry{TaskRetentionPolicy: TaskRetentionPolicy{SucceededDays: 9, FailedDays: 8, CancelledDays: 7}}
	if mergeRetentionEntry(nil, nil) != nil {
		t.Fatal("both nil entry")
	}
	if got := mergeRetentionEntry(nil, defaults); got != defaults {
		t.Fatal("nil entry returns defaults")
	}
	entry := &TaskRetentionEntry{TaskRetentionPolicy: TaskRetentionPolicy{SucceededDays: 1}}
	if got := mergeRetentionEntry(entry, nil); got != entry || got.SucceededDays != 1 {
		t.Fatal("nil defaults leaves entry")
	}

	if mergeRetentionPolicy(nil, nil) != nil {
		t.Fatal("both nil policy")
	}
	pol := &TaskRetentionPolicy{FailedDays: 3}
	if got := mergeRetentionPolicy(pol, nil); got != pol || got.FailedDays != 3 {
		t.Fatal("nil defaults leaves policy")
	}
	if got := mergeRetentionPolicy(nil, &TaskRetentionPolicy{SucceededDays: 4}); got == nil || got.SucceededDays != 4 {
		t.Fatalf("nil policy returns defaults: %+v", got)
	}
}
