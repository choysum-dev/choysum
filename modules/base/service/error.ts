// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ErrorFactory } from '../../core/service/error';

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

/** Base module error domain. */
export const BASE_DOMAIN = 'base' as const;

/**
 * Base-domain error codes.
 * Keep InvalidArgument / NotFound / FailedPrecondition / Conflict / Aborted
 * aligned with existing callers and tests until a hard-cut rename.
 */
export namespace BaseErrCode {
  export const UNKNOWN = 'UNKNOWN';
  export const INVALID_ARGUMENT = 'InvalidArgument';
  export const NOT_FOUND = 'NotFound';
  export const FAILED_PRECONDITION = 'FailedPrecondition';
  export const CONFLICT = 'Conflict';
  export const ABORTED = 'Aborted';
  export const COMPANY_OUT_OF_SCOPE = 'COMPANY_OUT_OF_SCOPE';
  export const SEQUENCE_INACTIVE = 'SEQUENCE_INACTIVE';
  export const SEQUENCE_NOT_FOUND = 'SEQUENCE_NOT_FOUND';
}

export type BaseErrCodeType = (typeof BaseErrCode)[keyof typeof BaseErrCode];

const { newError, wrapError, isError } = ErrorFactory.createDomainHandlers<BaseErrCodeType>(BASE_DOMAIN);

export { newError as newBaseError, wrapError as wrapBaseError, isError as isBaseError };
