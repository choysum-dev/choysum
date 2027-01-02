// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { resolveValidationSummary } from '@/core/service/api/validation';

export function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${token}`;
}

function shortToken(size: number): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const base = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  const raw = String(base)
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  const tail = raw.slice(-size);
  return `${tail}${'X'.repeat(size)}`.slice(0, size);
}

const issuedCurrencyCodes = new Set<string>(['Q1D']);

/** Three-char code with at least one digit, unique within this test process. */
export function currencyCode3(): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    const code = shortToken(3);
    // Skip letter-only tokens so generated codes stay distinct from ISO 4217 seeds.
    if (/^[A-Z]{3}$/.test(code) || issuedCurrencyCodes.has(code)) continue;
    issuedCurrencyCodes.add(code);
    return code;
  }
  throw new Error('unable to allocate a unique test currency code');
}

export function companyCode8(): string {
  return shortToken(8);
}

export function countryCode8(): string {
  return shortToken(8);
}

export function countryCode2(): string {
  return shortToken(2);
}

export type RepoValidationMode = 'create' | 'update';

/**
 * Assert a repository write failed validation and, when given, that the
 * user-visible text includes a stable domain message fragment.
 */
export async function expectRepoValidationFailed(
  modeOrFn: RepoValidationMode | (() => Promise<void>),
  fnOrMessage?: (() => Promise<void>) | string,
  maybeMessage?: string
): Promise<void> {
  let mode: RepoValidationMode | undefined;
  let fn: () => Promise<void>;
  let messageIncludes: string | undefined;
  if (typeof modeOrFn === 'function') {
    fn = modeOrFn;
    messageIncludes = typeof fnOrMessage === 'string' ? fnOrMessage : undefined;
  } else {
    mode = modeOrFn;
    if (typeof fnOrMessage !== 'function') {
      throw new Error('expectRepoValidationFailed requires a callback');
    }
    fn = fnOrMessage;
    messageIncludes = maybeMessage;
  }

  let error: unknown;
  try {
    await fn();
  } catch (err) {
    error = err;
  }

  expect(error instanceof ChoysumError).toBe(true);
  const oe = error as ChoysumError;
  expect(oe.domain).toBe('core.repository');
  expect(oe.code).toBe('validation_failed');
  if (mode) {
    expect(oe.metadata?.mode).toBe(mode);
  }
  const summary = resolveValidationSummary(oe);
  const codes = summary.issues.map(item => String(item?.code || ''));
  expect(codes.some(code => code === 'constraint_execution_failed' || code.startsWith('kernel_') || code.startsWith('sql_'))).toBe(true);
  const blob = [
    String(oe.message || ''),
    ...summary.issues.map(item => String(item?.message || '')),
  ].join('\n');
  expect(blob.trim().length > 0).toBe(true);
  if (messageIncludes) {
    expect(blob).toContain(messageIncludes);
  }
}

export async function expectBaseInvalidArgument(fn: () => Promise<any>): Promise<void> {
  try {
    await fn();
    throw new Error('expected InvalidArgument error');
  } catch (err) {
    expect(err instanceof ChoysumError).toBe(true);
    const oe = err as ChoysumError;
    expect(oe.domain).toBe('base');
    expect(oe.code).toBe('INVALID_ARGUMENT');
  }
}

export async function expectBaseNotFound(fn: () => Promise<any>): Promise<void> {
  try {
    await fn();
    throw new Error('expected NotFound error');
  } catch (err) {
    expect(err instanceof ChoysumError).toBe(true);
    const oe = err as ChoysumError;
    expect(oe.domain).toBe('base');
    expect(oe.code).toBe('NOT_FOUND');
  }
}

export function isOptimisticLockConflict(err: unknown): boolean {
  const message = String((err as Error)?.message || err || '');
  return message.includes('has been modified') || message.includes('modified by another user');
}

export async function updateInstanceWithRetry(
  inst: any,
  pendingChanges: Record<string, unknown>,
  options?: Record<string, unknown>,
  maxAttempts = 5
): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    Object.keys(pendingChanges || {}).forEach(key => {
      inst[key] = pendingChanges[key];
    });
    try {
      if (options) {
        await inst.update(options);
      } else {
        await inst.update();
      }
      return;
    } catch (err) {
      lastErr = err;
      if (!isOptimisticLockConflict(err)) {
        throw err;
      }
      if (attempt === maxAttempts) {
        break;
      }
      if (options) {
        await inst.reload(options);
      } else {
        await inst.reload();
      }
    }
  }

  // Last-resort deflake path: if optimistic lock keeps failing, write once
  // via static UpdateById and refresh instance state.
  if (isOptimisticLockConflict(lastErr)) {
    const ctor = inst?.constructor as { UpdateById?: (id: string, values: unknown, fields?: unknown, opts?: unknown) => Promise<unknown> } | undefined;
    const id = String(inst?.Id || '').trim();
    if (ctor && typeof ctor.UpdateById === 'function' && id) {
      await ctor.UpdateById(id, pendingChanges as unknown, ['Id'] as unknown, options as unknown);
      if (typeof inst?.reload === 'function') {
        if (options) {
          await inst.reload(options);
        } else {
          await inst.reload();
        }
      }
      return;
    }
  }

  throw lastErr;
}
