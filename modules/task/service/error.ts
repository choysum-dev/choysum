// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ErrorFactory, GrpcCode } from '@/core/service/error';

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

/** Stable domain name used by task service errors. */
export const TASK_DOMAIN = 'task' as const;

/** Task-domain error codes surfaced by service and model entry points. */
export namespace TaskErrCode {
  export const UNKNOWN = 'UNKNOWN';
  export const INVALID_ARGUMENT = 'INVALID_ARGUMENT';
  export const UNAUTHENTICATED = 'UNAUTHENTICATED';
  export const NOT_FOUND = 'NOT_FOUND';
  export const FAILED_PRECONDITION = 'FAILED_PRECONDITION';
  export const JOB_NOT_CANCELLABLE = 'JOB_NOT_CANCELLABLE';
  export const JOB_WRITE_FORBIDDEN = 'JOB_WRITE_FORBIDDEN';
  export const SCHEDULE_INACTIVE = 'SCHEDULE_INACTIVE';
  export const INVALID_CRON = 'INVALID_CRON';
  export const EXECUTION_WRITE_FORBIDDEN = 'EXECUTION_WRITE_FORBIDDEN';
  export const TRANSFER_WRITE_FORBIDDEN = 'TRANSFER_WRITE_FORBIDDEN';
}

export type TaskErrCodeType = (typeof TaskErrCode)[keyof typeof TaskErrCode];

const { newError, wrapError, isError } = ErrorFactory.createDomainHandlers<TaskErrCodeType>(TASK_DOMAIN);

export { newError as newTaskError, wrapError as wrapTaskError, isError as isTaskError };

/**
 * Throws a task-domain error with an optional gRPC code and metadata.
 */
export function throwTaskError(
  code: TaskErrCodeType,
  message: string,
  grpcCode: number = GrpcCode.InvalidArgument,
  metadata?: Record<string, unknown>,
): never {
  const err = newError({ code, message }).withGrpcCode(grpcCode);
  if (!metadata) throw err;
  const stringified: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata)) {
    stringified[k] = String(v ?? '');
  }
  throw err.withMetadata(stringified);
}
