// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ErrorFactory } from '@/core/service/error';

export {
  ChoysumError,
  GrpcCode,
  errorAs,
  isErrorOf,
  createDomainErrorHandlers,
  ErrorFactory,
  generateErrorId,
  validateErrorCode,
} from '@/core/service/error';
export type { ErrorCodePattern, ErrorOptions } from '@/core/service/error';

/** Stable domain name used by sandbox service errors. */
export const SANDBOX_DOMAIN = 'sandbox' as const;

/** Sandbox-domain error codes surfaced by model write paths. */
export namespace SandboxErrCode {
  export const UNKNOWN = 'UNKNOWN';
  export const INVALID_ARGUMENT = 'INVALID_ARGUMENT';
}

/** Union of sandbox-domain error code values. */
export type SandboxErrCodeType = (typeof SandboxErrCode)[keyof typeof SandboxErrCode];

const { newError, wrapError, isError } = ErrorFactory.createDomainHandlers<SandboxErrCodeType>(SANDBOX_DOMAIN);

/** Domain-scoped sandbox error helpers. */
export { newError as newSandboxError, wrapError as wrapSandboxError, isError as isSandboxError };

/**
 * Construct and throw a sandbox-domain error with optional gRPC code and metadata.
 */
export function throwSandboxError(
  code: SandboxErrCodeType,
  message: string,
  grpcCode?: number,
  metadata?: Record<string, unknown>,
): never {
  const err = newError({ code, message }).withGrpcCode(grpcCode ?? 2 /* UNKNOWN */);
  if (!metadata) throw err;
  const stringified: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata)) {
    stringified[k] = String(v ?? '');
  }
  throw err.withMetadata(stringified);
}
