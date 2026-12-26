// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Code, ConnectError } from '@connectrpc/connect';
import { ChoysumError, GrpcCode } from '../../error';

/**
 * True when the current server rejected the stored session (invalid, missing,
 * or unverifiable tokens). Network and domain failures stay false so callers
 * can keep a still-present local session.
 */
export function isSessionRejectedError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current != null; depth += 1) {
    if (current instanceof ConnectError && current.code === Code.Unauthenticated) {
      return true;
    }
    if (current instanceof ChoysumError && current.grpcCode === GrpcCode.Unauthenticated) {
      return true;
    }
    const code = (current as { code?: unknown }).code;
    if (code === Code.Unauthenticated) {
      return true;
    }
    const msg = current instanceof Error ? String(current.message || '') : String(current);
    if (
      /\[unauthenticated\]/i.test(msg) ||
      /missing authentication token/i.test(msg) ||
      /token signature is invalid/i.test(msg)
    ) {
      return true;
    }
    const cause = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
    if (cause !== undefined) {
      current = cause;
      continue;
    }
    break;
  }
  return false;
}
