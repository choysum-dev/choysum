// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package bus

// TopicDispatchWakeup accelerates the task dispatcher. String value is frozen;
// hybrid poll remains the multi-instance reliability path.
const TopicDispatchWakeup = "task.dispatch.wakeup"

// TopicMessageThreadChanged notifies a Form Comments thread that messages changed.
const TopicMessageThreadChanged = "message.thread.changed"

// TopicMessageNotificationUser notifies one user's Notifications Bell that rows changed.
const TopicMessageNotificationUser = "message.notification.user"

// TopicAuditRecordEventAppended notifies a Form Comments thread that record-event
// history was appended for a business record (best-effort; Unary remains authoritative).
const TopicAuditRecordEventAppended = "audit.record_event.appended"

// TopicMetaModuleOpChanged notifies that a Meta module operation row changed.
// Tip is best-effort and located by operationId (jobId may be attached for
// diagnostics). Authoritative status is meta_module_operation, not tip payload.
const TopicMetaModuleOpChanged = "meta.module_op.changed"
