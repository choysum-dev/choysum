// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Sequence from '@/base/service/models/sequence';
import { ChoysumError } from '@/core/service/error';

import { companyCode8, uid } from './_helpers';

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
