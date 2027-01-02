// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Sequence from '@/base/service/models/sequence';
import Language from '@/base/service/models/language';
import Company from '@/base/service/models/company';
import { ChoysumError } from '@/core/service/error';
import { companyCode8, expectBaseInvalidArgument, expectBaseNotFound, uid } from './_helpers';

test('base.sequence: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const created = await Sequence.Create(
    {
      Name: uid('SeqAct'),
      Code: `act.${companyCode8()}`,
      Padding: 3,
      NextNumber: '1',
      IsActive: true,
    } as any,
    ['Id', 'Code'] as any,
  );
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Sequence.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);

  const deactivated = await Sequence.Deactivate({ Ids: [id] });
  expect(deactivated.Records[0]).toEqual({ Id: id, Code: code, IsActive: false });
  const activated = await Sequence.Activate({ Ids: [id] });
  expect(activated.Records[0]).toEqual({ Id: id, Code: code, IsActive: true });
});

test('base.sequence: Activate/Deactivate require Ids and fail closed on a missing Id', async () => {
  await expectBaseInvalidArgument(async () => {
    await Sequence.Activate({ Ids: [''] });
  });
  await expectBaseInvalidArgument(async () => {
    await Sequence.Deactivate({ Ids: [] });
  });
  await expectBaseNotFound(async () => {
    await Sequence.Activate({ Ids: ['missing-sequence-id'] });
  });
  await expectBaseNotFound(async () => {
    await Sequence.Deactivate({ Ids: ['missing-sequence-id'] });
  });
});

test('base.sequence: Activate refuses a sequence whose company is inactive', async () => {
  const companies = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const companyId = String((companies?.[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(companyId).toBeTruthy();
  const created = await Sequence.Create(
    {
      Name: uid('SeqInactiveCo'),
      Code: `ina.${companyCode8()}`,
      Padding: 3,
      NextNumber: '1',
      CompanyId: companyId,
      IsActive: true,
    } as any,
    ['Id', 'CompanyId'] as any,
  );
  const id = String((created as any).Id);
  await Sequence.Deactivate({ Ids: [id] });

  const origBrowse = Company.Browse.bind(Company);
  (Company as any).Browse = async (browseId: unknown, fields?: unknown) => {
    const row = await origBrowse(browseId as any, fields as any);
    if (String((row as any)?.Id || browseId || '') === companyId) {
      return { ...(row as any), Id: companyId, IsActive: false };
    }
    return row;
  };
  try {
    let err: unknown;
    try {
      await Sequence.Activate({ Ids: [id] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/company is inactive/i);
  } finally {
    (Company as any).Browse = origBrowse;
  }
  expect(Boolean((await Sequence.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);
  await Sequence.Activate({ Ids: [id] });
});

test('base.sequence: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  const created = await Sequence.Create(
    {
      Name: uid('SeqBrowseMiss'),
      Code: `brw.${companyCode8()}`,
      Padding: 3,
      NextNumber: '1',
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
  const id = String((created as any).Id);
  const origBrowse = Sequence.Browse.bind(Sequence);
  (Sequence as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Sequence.Deactivate({ Ids: [id] });
    });
  } finally {
    (Sequence as any).Browse = origBrowse;
  }

  await Sequence.Deactivate({ Ids: [id] });
  (Sequence as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Sequence.Activate({ Ids: [id] });
    });
  } finally {
    (Sequence as any).Browse = origBrowse;
  }
  await Sequence.Activate({ Ids: [id] });
});

test('base.language: Activate/Deactivate fail closed on a missing Id', async () => {
  await expectBaseNotFound(async () => {
    await Language.Activate({ Ids: ['missing-language-id'] });
  });
  await expectBaseNotFound(async () => {
    await Language.Deactivate({ Ids: ['missing-language-id'] });
  });
});

test('base.language: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  const created = await Language.Create(
    {
      Name: uid('LangBrowseMiss'),
      Code: `b_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
  const id = String((created as any).Id);
  const origBrowse = Language.Browse.bind(Language);
  (Language as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Language.Deactivate({ Ids: [id] });
    });
  } finally {
    (Language as any).Browse = origBrowse;
  }
  await Language.Deactivate({ Ids: [id] });
  (Language as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Language.Activate({ Ids: [id] });
    });
  } finally {
    (Language as any).Browse = origBrowse;
  }
  await Language.Activate({ Ids: [id] });
  await Language.Deactivate({ Ids: [id] });
});
