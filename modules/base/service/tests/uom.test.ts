// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import UoM from '@/base/service/models/uom';
import UoMCategory from '@/base/service/models/uom_category';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withContext } from '@/core/service/api/context';

import { expectRepoValidationFailed, uid } from './_helpers';

async function createCategory(): Promise<string> {
  const category = await UoMCategory.Create(
    {
      Name: uid('UomCategory'),
      Code: uid('UCODE').slice(-12),
    } as any,
    ['Id'] as any
  );
  return String((category as any).Id);
}

test('base.uom: validates Factor and Rounding must be positive', async () => {
  const categoryId = await createCategory();

  await expectRepoValidationFailed('create', async () => {
    await UoM.Create(
      {
        Name: uid('UomBadFactor'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '0',
      } as any,
      ['Id'] as any
    );
  }, 'Factor must be greater than 0');

  await expectRepoValidationFailed('create', async () => {
    await UoM.Create(
      {
        Name: uid('UomBadRounding'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '1',
        Rounding: '0',
      } as any,
      ['Id'] as any
    );
  });
});

test('base.uom: reference unit must have Factor=1 and category needs exactly one reference', async () => {
  const categoryId = await createCategory();

  await expectRepoValidationFailed('create', async () => {
    await UoM.Create(
      {
        Name: uid('UomNonRefFirst'),
        CategoryId: categoryId,
        IsReference: false,
        Factor: '2',
      } as any,
      ['Id'] as any
    );
  });

  await expectRepoValidationFailed('create', async () => {
    await UoM.Create(
      {
        Name: uid('UomBadRefFactor'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '2',
      } as any,
      ['Id'] as any
    );
  });

  const ref = await UoM.Create(
    {
      Name: uid('UomRef'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );

  await expectRepoValidationFailed('create', async () => {
    await UoM.Create(
      {
        Name: uid('UomSecondRef'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '1',
      } as any,
      ['Id'] as any
    );
  });

  await expectRepoValidationFailed('update', async () => {
    await UoM.UpdateById(
      String((ref as any).Id),
      {
        IsReference: false,
      } as any,
      ['Id'] as any
    );
  });
});

test('base.uom: non-reference update still enforces positive Factor', async () => {
  const categoryId = await createCategory();

  await UoM.Create(
    {
      Name: uid('UomRefOk'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );

  const secondary = await UoM.Create(
    {
      Name: uid('UomSecondary'),
      CategoryId: categoryId,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id'] as any
  );

  await expectRepoValidationFailed('update', async () => {
    await UoM.UpdateById(
      String((secondary as any).Id),
      {
        Factor: '-1',
      } as any,
      ['Id'] as any
    );
  });
});

test('base.uom_category: Units is the inverse OneToMany of CategoryId', () => {
  const units = MetadataStorage.instance.getModelMetadata(UoMCategory).fields.get('Units');
  expect(units?.type).toBe('OneToMany');
  expect(units?.relation?.inverseField).toBe('CategoryId');
  const target = units?.relation?.targetModel;
  const targetModel = typeof target === 'function' ? target() : target;
  expect(targetModel).toBe(UoM);
});

test('base.uom: Name is translate and may repeat within CategoryId', async () => {
  const nameField = MetadataStorage.instance.getModelMetadata(UoM).fields.get('Name');
  expect(nameField?.translate).toBe(true);
  expect(nameField?.column?.index).toBe('trigram');
  expect(nameField?.column?.uniqueIndex).toBeFalsy();

  const categoryA = await createCategory();
  const categoryB = await createCategory();

  const sharedName = `SameName_${uid('uomname')}`;
  const enName = uid('UomEn');
  const zhName = uid('UomZh');

  const created = await UoM.Create(
    {
      Name: { en_US: enName, zh_CN: zhName } as any,
      CategoryId: categoryA,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id', 'Name'] as any
  );
  expect(String((created as any).Name)).toBe(enName);

  const zhBrowse = await withContext({ lang: 'zh_CN' }, () =>
    UoM.Browse(String((created as any).Id), ['Id', 'Name'] as any)
  );
  expect(String((zhBrowse as any).Name)).toBe(zhName);

  // Same Name in the same category is allowed after translate migration
  await UoM.Create(
    {
      Name: sharedName,
      CategoryId: categoryA,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id'] as any
  );

  // Same Name in a different category is allowed
  await UoM.Create(
    {
      Name: sharedName,
      CategoryId: categoryB,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );
});

test('base.uom: UpdateById allows renaming to an existing Name within CategoryId', async () => {
  const categoryId = await createCategory();
  const nameA = `NameA_${uid('uoma')}`;
  const nameB = `NameB_${uid('uomb')}`;

  await UoM.Create(
    {
      Name: nameA,
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );

  const secondary = await UoM.Create(
    {
      Name: nameB,
      CategoryId: categoryId,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id'] as any
  );

  const updated = await UoM.UpdateById(
    String((secondary as any).Id),
    {
      Name: nameA,
      CategoryId: categoryId,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id', 'Name'] as any
  );
  expect(String((updated as any).Name)).toBe(nameA);
});

test('base.uom: Batch update can change Name across a category', async () => {
  const categoryId = await createCategory();

  await UoM.Create(
    {
      Name: uid('UomRefForBatch'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );

  await UoM.Create(
    {
      Name: uid('UomSecondaryForBatch'),
      CategoryId: categoryId,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id'] as any
  );

  const nextName = uid('NewName');
  await UoM.Update(
    {
      And: [['CategoryId', '=', categoryId]],
    } as any,
    {
      Name: nextName,
    } as any,
    ['Id'] as any
  );

  const rows = await UoM.Search(
    {
      And: [['CategoryId', '=', categoryId]],
    } as any,
    { fields: ['Id', 'Name', 'CategoryId'] as any, limit: 5 } as any
  );
  expect((rows || []).length).toBe(2);
  for (const row of rows || []) {
    expect(String((row as any).Name)).toBe(nextName);
  }
});

test('base.uom: ReferenceSlotKey backs one-reference-per-category uniqueness', async () => {
  const categoryId = await createCategory();

  const ref = await UoM.Create(
    {
      Name: uid('UomRefSlot'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id', 'ReferenceSlotKey', 'IsReference'] as any
  );
  expect((ref as any).ReferenceSlotKey).toBe('__REF__');

  const secondary = await UoM.Create(
    {
      Name: uid('UomNonRefSlot'),
      CategoryId: categoryId,
      IsReference: false,
      Factor: '2',
    } as any,
    ['Id', 'ReferenceSlotKey'] as any
  );
  expect((secondary as any).ReferenceSlotKey == null || (secondary as any).ReferenceSlotKey === '').toBe(true);

  const slotField = MetadataStorage.instance.getModelMetadata(UoM).fields.get('ReferenceSlotKey');
  expect(slotField?.column?.uniqueIndex).toBe('uidx_base_uom_category_reference_slot');
  const categoryField = MetadataStorage.instance.getModelMetadata(UoM).fields.get('CategoryId');
  expect(categoryField?.column?.uniqueIndex).toBe('uidx_base_uom_category_reference_slot');
});

test('base.uom: concurrent reference creates leave at most one reference', async () => {
  const categoryId = await createCategory();

  const results = await Promise.allSettled([
    UoM.Create(
      {
        Name: uid('UomRaceRefA'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '1',
      } as any,
      ['Id'] as any
    ),
    UoM.Create(
      {
        Name: uid('UomRaceRefB'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '1',
      } as any,
      ['Id'] as any
    ),
  ]);

  const fulfilled = results.filter(item => item.status === 'fulfilled');
  const rejected = results.filter(item => item.status === 'rejected');
  expect(fulfilled.length).toBe(1);
  expect(rejected.length).toBe(1);

  const refs = await UoM.Search(
    {
      And: [
        ['CategoryId', '=', categoryId],
        ['IsReference', '=', true],
      ],
    } as any,
    { fields: ['Id'] as any, limit: 5 } as any
  );
  expect((refs || []).length).toBe(1);
});

test('base.uom: CreateMany inserts the category reference before conversion units', async () => {
  const categoryId = await createCategory();
  const created = await UoM.CreateMany(
    [
      {
        Name: uid('UomDozenMany'),
        CategoryId: categoryId,
        IsReference: false,
        Factor: '12',
      },
      {
        Name: uid('UomUnitMany'),
        CategoryId: categoryId,
        IsReference: true,
        Factor: '1',
      },
    ] as any,
    ['Id', 'IsReference', 'Factor'] as any
  );
  expect(created.length).toBe(2);
  expect((created[0] as any)?.IsReference).toBe(false);
  expect((created[1] as any)?.IsReference).toBe(true);
});

test('base.uom: cannot delete the reference unit while other units remain', async () => {
  const categoryId = await createCategory();
  const ref = await UoM.Create(
    {
      Name: uid('UomRefKeep'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any
  );
  const dozen = await UoM.Create(
    {
      Name: uid('UomDozenKeep'),
      CategoryId: categoryId,
      IsReference: false,
      Factor: '12',
    } as any,
    ['Id'] as any
  );

  let err: unknown;
  try {
    await UoM.DeleteById(String((ref as any).Id));
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
  expect(String((err as { message?: string })?.message || err)).toMatch(/reference unit/i);

  await UoM.DeleteById(String((dozen as any).Id));
  await UoM.DeleteById(String((ref as any).Id));
  const leftover = await UoM.Search(['CategoryId', '=', categoryId] as any, { fields: ['Id'], limit: 5 } as any);
  expect((leftover || []).length).toBe(0);
});

test('base.uom: CreateMany of only conversion units keeps request order', async () => {
  const categoryId = await createCategory();
  await UoM.Create(
    {
      Name: uid('UomRefExisting'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any,
  );
  const created = await UoM.CreateMany(
    [
      {
        Name: uid('UomDozenOnly'),
        CategoryId: categoryId,
        IsReference: false,
        Factor: '12',
      },
      {
        Name: uid('UomHalfOnly'),
        CategoryId: categoryId,
        IsReference: false,
        Factor: '0.5',
      },
    ] as any,
    ['Id', 'IsReference'] as any,
  );
  expect(created.length).toBe(2);
  expect((created[0] as any)?.IsReference).toBe(false);
  expect((created[1] as any)?.IsReference).toBe(false);
});

test('base.uom: Delete by query refuses removing the reference while others remain', async () => {
  const categoryId = await createCategory();
  const ref = await UoM.Create(
    {
      Name: uid('UomRefQuery'),
      CategoryId: categoryId,
      IsReference: true,
      Factor: '1',
    } as any,
    ['Id'] as any,
  );
  await UoM.Create(
    {
      Name: uid('UomDozenQuery'),
      CategoryId: categoryId,
      IsReference: false,
      Factor: '12',
    } as any,
    ['Id'] as any,
  );

  let err: unknown;
  try {
    await UoM.Delete(['Id', '=', String((ref as any).Id)] as any);
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
  expect(String((err as { message?: string })?.message || err)).toMatch(/reference unit/i);

  const deleted = await UoM.Delete(['CategoryId', '=', categoryId] as any);
  expect(deleted).toBeGreaterThan(0);
});

async function unitNames(categoryId: string): Promise<string[]> {
  const rows = await UoM.Search(['CategoryId', '=', categoryId] as any, {
    fields: ['Name', 'IsReference'],
    limit: 10,
  } as any);
  return (rows || []).map(row => String((row as { Name?: unknown }).Name || '')).sort();
}

test('base.uom_category: nested Units writes create the reference unit before conversion units', async () => {
  const dozen = uid('UomDozenNested');
  const units = uid('UomUnitNested');
  const created = await UoMCategory.Create(
    {
      Name: uid('UomCategoryNestedCreate'),
      Code: uid('UCODE').slice(-12),
      Units: [
        { Name: dozen, IsReference: false, Factor: '12' },
        { Name: units, IsReference: true, Factor: '1' },
      ],
    } as any,
    ['Id'] as any,
  );
  expect((await unitNames(String((created as any).Id))).sort()).toEqual([dozen, units].sort());

  const arrayCategory = await createCategory();
  await UoMCategory.UpdateById(
    arrayCategory,
    {
      Units: [
        { Name: uid('UomDozenArray'), IsReference: false, Factor: '12' },
        { Name: uid('UomUnitArray'), IsReference: true, Factor: '1' },
      ],
    } as any,
    ['Id'] as any,
  );
  expect((await UoM.Search(['CategoryId', '=', arrayCategory] as any, { fields: ['Id'], limit: 5 } as any) || []).length).toBe(2);

  const createPatchCategory = await createCategory();
  await UoMCategory.Update(
    ['Id', '=', createPatchCategory] as any,
    {
      Units: {
        create: [
          { Name: uid('UomDozenCreatePatch'), IsReference: false, Factor: '12' },
          { Name: uid('UomUnitCreatePatch'), IsReference: true, Factor: '1' },
        ],
      },
    } as any,
    ['Id'] as any,
  );
  expect(
    (await UoM.Search(['CategoryId', '=', createPatchCategory] as any, { fields: ['Id'], limit: 5 } as any) || []).length,
  ).toBe(2);

  const replaceCategory = await createCategory();
  await UoMCategory.UpdateById(
    replaceCategory,
    {
      Units: {
        replace: [
          { Name: uid('UomDozenReplace'), IsReference: false, Factor: '12' },
          { Name: uid('UomUnitReplace'), IsReference: true, Factor: '1' },
        ],
      },
    } as any,
    ['Id'] as any,
  );
  expect(
    (await UoM.Search(['CategoryId', '=', replaceCategory] as any, { fields: ['Id'], limit: 5 } as any) || []).length,
  ).toBe(2);

  const many = await UoMCategory.CreateMany(
    [
      {
        Name: uid('UomCategoryManyA'),
        Code: uid('UCODE').slice(-12),
        Units: [
          { Name: uid('UomDozenManyA'), IsReference: false, Factor: '12' },
          { Name: uid('UomUnitManyA'), IsReference: true, Factor: '1' },
        ],
      },
      {
        Name: uid('UomCategoryManyB'),
        Code: uid('UCODE').slice(-12),
        Units: [
          { Name: uid('UomDozenManyB'), IsReference: false, Factor: '24' },
          { Name: uid('UomUnitManyB'), IsReference: true, Factor: '1' },
        ],
      },
    ] as any,
    ['Id'] as any,
  );
  expect(many.length).toBe(2);
  for (const row of many) {
    expect((await UoM.Search(['CategoryId', '=', String((row as any).Id)] as any, { fields: ['Id'], limit: 5 } as any) || []).length).toBe(
      2,
    );
  }

  const scalarCategory = await createCategory();
  await UoMCategory.UpdateById(scalarCategory, { Units: null } as any);
  expect((await UoM.Search(['CategoryId', '=', scalarCategory] as any, { fields: ['Id'], limit: 5 } as any) || []).length).toBe(0);
});
