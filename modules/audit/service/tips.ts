// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';

/** Frozen tip topic for Form / Comments record-event refresh (matches pkg/bus). */
export const TOPIC_AUDIT_RECORD_EVENT_APPENDED = 'audit.record_event.appended';

/** Tip source stamped on RecordEvent.Append publishes. */
export const AUDIT_RECORD_EVENT_TIP_SOURCE = 'audit.RecordEvent';

export type PublishTipFn = (event: {
  topic: string;
  source: string;
  at?: number;
  payload?: Record<string, string>;
}) => void | Promise<void>;

let publishTipOverride: PublishTipFn | null | undefined;

/**
 * Test-only override for tip Publish.
 * undefined = live $choysum.bus.publish; null = force missing bus; function = stub.
 */
export function __setAuditPublishTipForTest(fn: PublishTipFn | null | undefined): void {
  publishTipOverride = fn;
}

export function resolvePublishTip(): PublishTipFn | null {
  if (publishTipOverride !== undefined) return publishTipOverride;
  const bus = resolveChoysum()?.bus;
  const publish = bus?.publish;
  return typeof publish === 'function' ? publish.bind(bus) : null;
}

function parseAtMillis(at: Date | string | number | null | undefined): number | undefined {
  if (at instanceof Date && !Number.isNaN(at.getTime())) {
    return at.getTime();
  }
  if (typeof at === 'number' && Number.isFinite(at)) {
    return at;
  }
  if (typeof at === 'string' && at.trim()) {
    const parsed = Date.parse(at);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Best-effort thread tip after a successful RecordEvent append. Never throws; tip is not authoritative.
 */
export async function publishRecordEventAppendedTip(created: {
  Id?: string | null;
  Model?: string | null;
  ResId?: string | null;
  ChangeSetId?: string | null;
  CreatedAt?: Date | string | number | null;
}): Promise<void> {
  const publish = resolvePublishTip();
  if (!publish) return;
  const recordEventId = String(created.Id || '').trim();
  const model = String(created.Model || '').trim();
  const resId = String(created.ResId || '').trim();
  const changeSetId = String(created.ChangeSetId || '').trim();
  if (!recordEventId || !model || !resId) return;
  const at = parseAtMillis(created.CreatedAt);
  try {
    await publish({
      topic: TOPIC_AUDIT_RECORD_EVENT_APPENDED,
      source: AUDIT_RECORD_EVENT_TIP_SOURCE,
      ...(at != null ? { at } : {}),
      payload: {
        model,
        resId,
        recordEventId,
        ...(changeSetId ? { changeSetId } : {}),
      },
    });
  } catch {
    // Tip is best-effort; authoritative state remains the RecordEvent row.
  }
}
