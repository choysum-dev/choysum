// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { condition } from '@/core/service/api/query';
import { createServiceByModel, getServiceFactory } from '@/core/service/rpc';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';
import { createCatalogIsActiveWriteGate } from './_catalog_activate';

export const languageIsActiveGate = createCatalogIsActiveWriteGate();

async function languageModel() {
  const { default: Language } = await import('./language');
  return Language;
}

/** Refuse deactivating a language still preferred by users/contacts. */
export async function assertLanguageNotReferencedOnDeactivate(languageId: string): Promise<void> {
  const id = String(languageId || '').trim();
  if (!id) return;
  await assertLanguagesNotReferencedOnDeactivate([id]);
}

/** Batch variant of the user/contact language preference guard. */
export async function assertLanguagesNotReferencedOnDeactivate(ids: string[]): Promise<void> {
  if (!ids.length) return;

  if (getServiceFactory('auth.User')) {
    const User = createServiceByModel<any>('auth.User');
    const activeUsers = await User.Count(
      condition({
        And: [
          ['LanguageId', 'in', ids],
          ['IsActive', '=', true],
        ],
      }) as any,
    );
    if (activeUsers > 0) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Cannot deactivate a language that is currently used by users.', {
          scope: 'service/models/language',
        }),
      );
    }

    const anyUsers = await User.Count(['LanguageId', 'in', ids] as any);
    if (anyUsers > 0) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Cannot deactivate a language that is still referenced by inactive users.', {
          scope: 'service/models/language',
        }),
      );
    }
  }

  if (getServiceFactory('partner.Partner')) {
    const Partner = createServiceByModel<any>('partner.Partner');
    const activePartners = await Partner.Count(
      condition({
        And: [
          ['LanguageId', 'in', ids],
          ['IsActive', '=', true],
        ],
      }) as any,
    );
    if (activePartners > 0) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Cannot deactivate a language that is currently used by contacts.', {
          scope: 'service/models/language',
        }),
      );
    }
  }
}

/** Single-row deactivate checks used by the Language constraint. */
export async function assertLanguageCanDeactivate(languageId: string): Promise<void> {
  const id = String(languageId || '').trim();
  if (!id) return;
  await assertLanguagesCanDeactivate([id]);
}

/**
 * Pre-check a Deactivate batch: at least one language stays active, en_US stays
 * active, and no user/contact still prefers a selected language.
 */
export async function assertLanguagesCanDeactivate(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  if (!idSet.size) return;

  const Language = await languageModel();
  const rows = await Language.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Code'],
    limit: ids.length,
  } as any);
  for (const row of rows || []) {
    if (String((row as { Code?: unknown }).Code || '') === 'en_US') {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('The root language en_US cannot be deactivated', { scope: 'service/models/language' }),
      );
    }
  }

  const activeRows = await Language.Search(['IsActive', '=', true] as any, {
    fields: ['Id'],
    limit: 10000,
  } as any);
  const remaining = (activeRows || []).filter(row => !idSet.has(String((row as { Id?: unknown }).Id || '').trim()));
  if (!remaining.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('At least one language must stay active', { scope: 'service/models/language' }),
    );
  }

  await assertLanguagesNotReferencedOnDeactivate(ids);
}
