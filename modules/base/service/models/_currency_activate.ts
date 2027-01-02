// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { condition } from '@/core/service/api/query';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';
import type Currency from './currency';

/** Currency row loaded for Activate/Deactivate batching. */
export type CurrencyActiveRow = {
  Id: string;
  Code: string;
  IsActive: boolean;
};

async function currencyModel() {
  const { default: Currency } = await import('./currency');
  return Currency;
}

async function companyModel() {
  const { default: Company } = await import('./company');
  return Company;
}

/** Trim, drop blanks, and keep the first occurrence of each currency Id. */
export function normalizeCurrencyIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadCurrencyActiveRows(ids: string[]): Promise<CurrencyActiveRow[]> {
  const Currency = await currencyModel();
  const found = await Currency.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Code', 'IsActive'],
    limit: ids.length,
  } as any);
  const byId = new Map<string, CurrencyActiveRow>();
  for (const row of found || []) {
    const id = String((row as { Id?: unknown }).Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      Id: id,
      Code: String((row as { Code?: unknown }).Code || ''),
      IsActive: (row as { IsActive?: unknown }).IsActive !== false,
    });
  }
  const ordered: CurrencyActiveRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Currency not found', { scope: 'service/models/currency' }));
    }
    ordered.push(row!);
  }
  return ordered;
}

/**
 * Per-row refcounted gate for Activate/Deactivate → UpdateById.
 * Keyed by Currency Id so a concurrent Activate on A cannot authorize UpdateById(IsActive) on B.
 */
const currencyIsActiveInternalIds = new Map<string, number>();

/** True when Activate/Deactivate currently authorize an IsActive write on this currency. */
export function isCurrencyIsActiveInternalWrite(id: string | null | undefined): boolean {
  const key = String(id || '').trim();
  return !!key && (currencyIsActiveInternalIds.get(key) || 0) > 0;
}

/** Run `fn` while IsActive writes on `id` are allowed. */
export async function withCurrencyIsActiveInternalWrite<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const key = String(id || '').trim();
  if (!key) return await fn();
  currencyIsActiveInternalIds.set(key, (currencyIsActiveInternalIds.get(key) || 0) + 1);
  try {
    return await fn();
  } finally {
    const next = (currencyIsActiveInternalIds.get(key) || 1) - 1;
    if (next > 0) currencyIsActiveInternalIds.set(key, next);
    else currencyIsActiveInternalIds.delete(key);
  }
}

/**
 * Refuse deactivating the last active currency, or a currency still used as a
 * company's reporting currency.
 */
export async function assertCurrencyCanDeactivate(currencyId: string): Promise<void> {
  const id = String(currencyId || '').trim();
  if (!id) return;
  await assertCurrenciesCanDeactivate([id]);
}

/**
 * Pre-check a Deactivate batch: at least one currency stays active after the
 * whole set, and no remaining company still reports in a selected currency.
 */
export async function assertCurrenciesCanDeactivate(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  if (!idSet.size) return;

  const Currency = await currencyModel();
  const activeRows = await Currency.Search(['IsActive', '=', true] as any, {
    fields: ['Id'],
    limit: 10000,
  } as any);
  const remaining = (activeRows || []).filter(row => !idSet.has(String((row as { Id?: unknown }).Id || '').trim()));
  if (!remaining.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('At least one currency must stay active', { scope: 'service/models/currency' }),
    );
  }

  const Company = await companyModel();
  const used = await Company.Search(
    condition({
      And: [['CurrencyId', 'in', ids]],
    }) as any,
    { fields: ['Id'], limit: 1 } as any,
  );
  if (used?.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a currency that is a company reporting currency', { scope: 'service/models/currency' }),
    );
  }
}
