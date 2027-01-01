// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Generic ORM NotFound / InvalidArgument codes. The base domain uses
 * SCREAMING_SNAKE; other domains keep PascalCase until a platform-wide cut.
 */
export function ormGenericErrorCode(domain: string, kind: 'NotFound' | 'InvalidArgument'): string {
  if (domain === 'base') {
    return kind === 'NotFound' ? 'NOT_FOUND' : 'INVALID_ARGUMENT';
  }
  return kind;
}
