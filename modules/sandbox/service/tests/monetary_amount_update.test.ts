// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import SandboxRecord from '@/sandbox/service/models/sandbox_record';
import { MetadataStorage } from '@/core/service/api/metadata';
import { getCurrencyFieldName } from '@/core/service/orm/metadata/decimal_like';

test('sandbox.SandboxRecord Amount metadata exposes currencyField CurrencyId', () => {
  const meta = MetadataStorage.instance.getModelMetadata(SandboxRecord as any);
  const amount = meta?.fields?.get('Amount');
  expect(amount?.type).toBe('monetary');
  expect(getCurrencyFieldName(amount?.column)).toBe('CurrencyId');
});

test('sandbox.SandboxRecord Update Amount with existing CurrencyId does not require currency in patch', async () => {
  const rows = await SandboxRecord.Search(['Code', '=', 'SAMPLE'] as any, {
    fields: ['Id', 'Amount', 'CurrencyId'],
    limit: 1,
  } as any);
  const record = rows[0];
  expect(record).toBeTruthy();
  expect(record!.CurrencyId).toBeTruthy();

  const id = String(record!.Id);
  const previous = record!.Amount;
  const nextAmount = '12.34';
  try {
    await SandboxRecord.UpdateById(id, { Amount: nextAmount } as any);
    const refreshed = await SandboxRecord.Browse(id, ['Amount', 'CurrencyId']);
    expect(String(refreshed.Amount)).toBe(nextAmount);
    expect(refreshed.CurrencyId).toBeTruthy();
  } finally {
    if (previous != null) {
      await SandboxRecord.UpdateById(id, { Amount: previous } as any);
    }
  }
});
