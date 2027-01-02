// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Language from '@/base/service/models/language';
import { ChoysumError } from '@/core/service/error';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withContext } from '@/core/service/api/context';
import {
  getServiceFactory,
  registerServiceFactory,
  unregisterServiceFactory,
} from '@/core/service/rpc';

import { companyCode8, expectRepoValidationFailed, uid } from './_helpers';

test('base.language: NumberPreview is a non-searchable runtime compute', () => {
  const meta = MetadataStorage.instance.getModelMetadata(Language);
  const handler = meta.computeHandlers?.get('NumberPreview') as { store?: boolean; searchable?: boolean } | undefined;
  expect(handler?.store).toBe(false);
  expect(handler?.searchable).toBe(false);
});

test('base.language: Direction selection uses _lt msgid labels', () => {
  const field = MetadataStorage.instance.getModelMetadata(Language).fields.get('Direction');
  const selection = field?.selection as Array<{ value: string; label: string; labelText?: { src?: string; scope?: string } }> | undefined;

  expect(selection?.map(item => item.value)).toEqual(['ltr', 'rtl']);
  expect(selection?.map(item => item.label)).toEqual(['Left to right', 'Right to left']);
  expect(selection?.every(item => item.labelText?.src === item.label)).toBe(true);
  expect(selection?.every(item => item.labelText?.scope === 'base.model.Language.fields')).toBe(true);
});

test('base.language: Grouping must be a JSON list of non-negative integers', async () => {
  let error: unknown;
  try {
    await Language.Create(
      {
        Name: uid('Language'),
        Code: companyCode8(),
        Grouping: 'thousands',
      } as any,
      ['Id'] as any
    );
  } catch (err) {
    error = err;
  }
  expect(error instanceof ChoysumError).toBe(true);

  for (const grouping of ['[true]', '["3"]', '[1.5]', '{"0":3}']) {
    let groupingError: unknown;
    try {
      await Language.Create(
        {
          Name: uid('Language'),
          Code: companyCode8(),
          Grouping: grouping,
        } as any,
        ['Id'] as any
      );
    } catch (err) {
      groupingError = err;
    }
    expect(groupingError instanceof ChoysumError).toBe(true);
  }
});

test('base.language: Direction invalid is rejected', async () => {
  await expectRepoValidationFailed('create', async () => {
    await Language.Create(
      {
        Name: uid('Language'),
        Code: companyCode8(),
        Direction: 'sideways' as any,
      } as any,
      ['Id'] as any
    );
  }, 'Direction must be ltr or rtl');
});

test('base.language: Direction ltr is accepted', async () => {
  const created = await Language.Create(
    {
      Name: uid('Language'),
      Code: companyCode8(),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id', 'Direction'] as any
  );

  expect(String((created as any).Direction)).toBe('ltr');
});

test('base.language: CurrencySymbolPosition selection uses _lt msgid labels', () => {
  const field = MetadataStorage.instance.getModelMetadata(Language).fields.get('CurrencySymbolPosition');
  const selection = field?.selection as Array<{ value: string; label: string; labelText?: { src?: string; scope?: string } }> | undefined;

  expect(selection?.map(item => item.value)).toEqual(['before', 'after']);
  expect(selection?.map(item => item.label)).toEqual(['Before amount', 'After amount']);
  expect(selection?.every(item => item.labelText?.src === item.label)).toBe(true);
  expect(selection?.every(item => item.labelText?.scope === 'base.model.Language.fields')).toBe(true);
});

test('base.language: CurrencySymbolPosition invalid is rejected', async () => {
  await expectRepoValidationFailed('create', async () => {
    await Language.Create(
      {
        Name: uid('Language'),
        Code: companyCode8(),
        Direction: 'ltr' as any,
        CurrencySymbolPosition: 'middle' as any,
      } as any,
      ['Id'] as any
    );
  }, 'CurrencySymbolPosition must be before or after');
});

test('base.language: CurrencySymbolPosition defaults + spacing defaults', async () => {
  const created = await Language.Create(
    {
      Name: uid('Language'),
      Code: companyCode8(),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id', 'CurrencySymbolPosition', 'CurrencySymbolSpacing', 'Grouping'] as any
  );

  expect(String((created as any).CurrencySymbolPosition)).toBe('before');
  expect(Boolean((created as any).CurrencySymbolSpacing)).toBe(false);
  expect(String((created as any).Grouping)).toBe('[3,0]');
});

test('base.language: CurrencySymbolPosition blank is rejected', async () => {
  await expectRepoValidationFailed('create', async () => {
    await Language.Create(
      {
        Name: uid('LanguageBlank'),
        Code: companyCode8(),
        Direction: 'ltr' as any,
        CurrencySymbolPosition: '' as any,
        IsActive: true,
      } as any,
      ['Id', 'CurrencySymbolPosition'] as any
    );
  }, 'outside the allowed selection values');
});

test('base.language: Create with format fields succeeds', async () => {
  const created = await Language.Create(
    {
      Name: uid('LanguageFmt'),
      Code: companyCode8(),
      Direction: 'ltr' as any,
      IsActive: true,
      DecimalSeparator: '.',
      ThousandSeparator: ',',
      Grouping: '[3,0]',
      DateFormat: 'YYYY-MM-DD',
      TimeFormat: 'HH:mm:ss',
      FirstDayOfWeek: '1',
      CurrencySymbolPosition: 'before' as any,
      CurrencySymbolSpacing: false,
    } as any,
    ['Id', 'Code', 'DecimalSeparator', 'ThousandSeparator', 'Grouping', 'FirstDayOfWeek'] as any
  );

  expect(String((created as any).DecimalSeparator)).toBe('.');
  expect(String((created as any).ThousandSeparator)).toBe(',');
  expect(String((created as any).Grouping)).toBe('[3,0]');
  expect(Number((created as any).FirstDayOfWeek)).toBe(1);
});

test('base.language: PersonNameFormat rejects invalid templates', async () => {
  const code = `p_${companyCode8()}`.slice(0, 16);
  let caught: any;
  try {
    await Language.Create(
      {
        Name: uid('LangPersonName'),
        Code: code,
        Direction: 'ltr' as any,
        IsActive: true,
        PersonNameFormat: 'no-tokens-here',
      } as any,
      ['Id', 'PersonNameFormat'] as any
    );
  } catch (err) {
    caught = err;
  }
  expect(!!caught).toBe(true);
  expect(String(caught?.message || caught || '')).toMatch(/FirstName|LastName|Person name format/i);
});

test('base.language: GetActiveLanguages projects PersonNameFormat', async () => {
  const code = `n_${companyCode8()}`.slice(0, 16);
  await Language.Create(
    {
      Name: uid('LangNameFmt'),
      Code: code,
      Direction: 'ltr' as any,
      IsActive: true,
      PersonNameFormat: '{LastName}{FirstName}',
    } as any,
    ['Id'] as any
  );
  const rows = await Language.GetActiveLanguages();
  const hit = rows.find(r => r.Code === code);
  expect(hit?.PersonNameFormat).toBe('{LastName}{FirstName}');
});

test('base.language: GetActiveLanguages returns only active rows', async () => {
  const suffix = companyCode8();
  await Language.Create(
    {
      Name: uid('LangActive'),
      Code: `a_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  await Language.Create(
    {
      Name: uid('LangInactive'),
      Code: `i_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: false,
    } as any,
    ['Id'] as any
  );

  const rows = await Language.GetActiveLanguages();
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.every(r => r.Code && r.Name)).toBe(true);
  expect(rows.some(r => r.Code === `i_${suffix}`.slice(0, 16))).toBe(false);
  expect(rows.some(r => r.Code === `a_${suffix}`.slice(0, 16))).toBe(true);
});

test('base.language: Name translate metadata is enabled', () => {
  const field = MetadataStorage.instance.getModelMetadata(Language).fields.get('Name');
  expect(field?.translate).toBe(true);
  expect(field?.type).toBe('varchar');
  expect(field?.column?.size).toBeUndefined();
  expect(field?.column?.index).toBe('trigram');
  expect(field?.storageHints?.size).toBe(100);
});

test('base.language: Name bilingual write/read unwraps by lang', async () => {
  const code = `t_${companyCode8()}`.slice(0, 16);
  const enName = uid('LangEn');
  const zhName = uid('LangZh');

  const created = await Language.Create(
    {
      Name: { en_US: enName, zh_CN: zhName } as any,
      Code: code,
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id', 'Name', 'Code'] as any
  );
  expect(String((created as any).Name)).toBe(enName);

  const id = String((created as any).Id);
  const enBrowse = await withContext({ lang: 'en_US' }, () => Language.Browse(id, ['Id', 'Name'] as any));
  expect(String((enBrowse as any).Name)).toBe(enName);

  const zhBrowse = await withContext({ lang: 'zh_CN' }, () => Language.Browse(id, ['Id', 'Name'] as any));
  expect(String((zhBrowse as any).Name)).toBe(zhName);

  const fallbackBrowse = await withContext({ lang: 'fr_FR' }, () => Language.Browse(id, ['Id', 'Name'] as any));
  expect(String((fallbackBrowse as any).Name)).toBe(enName);

  await withContext({ lang: 'zh_CN' }, async () => {
    await Language.UpdateById(id, { Name: `${zhName}_upd` } as any, ['Id', 'Name'] as any);
  });
  const afterZh = await withContext({ lang: 'zh_CN' }, () => Language.Browse(id, ['Id', 'Name'] as any));
  expect(String((afterZh as any).Name)).toBe(`${zhName}_upd`);
  const afterEn = await withContext({ lang: 'en_US' }, () => Language.Browse(id, ['Id', 'Name'] as any));
  expect(String((afterEn as any).Name)).toBe(enName);

  const hit = await withContext({ lang: 'zh_CN' }, () =>
    Language.Search(['Name', 'ilike', `${zhName}_upd`] as any, { fields: ['Id', 'Name', 'Code'], limit: 5 } as any)
  );
  expect(hit?.some((r: any) => String(r.Code) === code)).toBe(true);

  // UI keyword search historically compiled DisplayName SqlCompute → bare Name jsonb LIKE.
  const hitDisplayName = await Language.Search(['DisplayName', 'like', `%${enName}%`] as any, {
    fields: ['Id', 'Code'],
    limit: 5,
  } as any);
  expect(hitDisplayName?.some((r: any) => String(r.Code) === code)).toBe(true);

  const active = await withContext({ lang: 'zh_CN' }, () => Language.GetActiveLanguages());
  const row = active.find(r => r.Code === code);
  expect(row?.Name).toBe(`${zhName}_upd`);
});

test('base.language: Get/UpdateFieldTranslations maintain lang map', async () => {
  const code = `f_${companyCode8()}`.slice(0, 16);
  const created = await Language.Create(
    {
      Name: { en_US: 'Alpha', zh_CN: '阿尔法' } as any,
      Code: code,
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const id = String((created as any).Id);

  const all = await Language.GetFieldTranslations(id, 'Name');
  expect(all).toEqual({ en_US: 'Alpha', zh_CN: '阿尔法' });
  expect(await Language.GetFieldTranslations(id, 'Name', ['zh_CN'])).toEqual({ zh_CN: '阿尔法' });

  await Language.UpdateFieldTranslations(id, 'Name', {
    zh_CN: '甲',
    fr_FR: 'AlphaFR',
  });
  expect(await Language.GetFieldTranslations(id, 'Name')).toEqual({
    en_US: 'Alpha',
    zh_CN: '甲',
    fr_FR: 'AlphaFR',
  });

  await Language.UpdateFieldTranslations(id, 'Name', { fr_FR: false, de_DE: '' });
  expect(await Language.GetFieldTranslations(id, 'Name')).toEqual({
    en_US: 'Alpha',
    zh_CN: '甲',
    de_DE: '',
  });

  let baseDeleteErr: unknown;
  try {
    await Language.UpdateFieldTranslations(id, 'Name', { en_US: false });
  } catch (err) {
    baseDeleteErr = err;
  }
  expect(String((baseDeleteErr as Error)?.message || baseDeleteErr)).toMatch(/cannot delete base language|en_US/);

  const zh = await withContext({ lang: 'zh_CN' }, () => Language.Browse(id, ['Name'] as any));
  expect(String((zh as any).Name)).toBe('甲');
});

test('base.language: Deactivate blocks deactivating en_US', async () => {
  const enRows = await Language.Search(['Code', '=', 'en_US'] as any, { fields: ['Id', 'Code', 'IsActive'], limit: 1 } as any);
  expect(enRows?.length).toBe(1);
  const enId = String((enRows[0] as any).Id);

  // Ensure another active language exists so "last active" is not the failure mode.
  await Language.Create(
    {
      Name: uid('LangKeepActive'),
      Code: `k_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  let error: unknown;
  try {
    await Language.Deactivate({ Ids: [enId] });
  } catch (err) {
    error = err;
  }

  expect(error instanceof ChoysumError).toBe(true);
  const oe = error as ChoysumError;
  expect(String(oe.message || '')).toMatch(/en_US|root language/i);

  const after = await Language.Browse(enId, ['Id', 'IsActive'] as any);
  expect(Boolean((after as any).IsActive)).toBe(true);
});

test('base.language: Deactivate blocks when an active user prefers the language', async () => {
  const { createServiceByModel, getServiceFactory } = await import('@/core/service/rpc');
  if (!getServiceFactory('auth.User') || !getServiceFactory('base.Company')) {
    return;
  }

  const User = createServiceByModel<any>('auth.User');
  const Company = createServiceByModel<any>('base.Company');
  const companies = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const companyId = String((companies?.[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(companyId).toBeTruthy();

  const created = await Language.Create(
    {
      Name: uid('LangInUse'),
      Code: `u_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id', 'Code'] as any
  );
  const langId = String((created as any).Id);
  const username = `lu_${companyCode8()}`.slice(0, 20);

  await User.Create(
    {
      Username: username,
      Email: `${username}@example.com`,
      PasswordHash: 'test',
      FirstName: 'Lang',
      LastName: 'User',
      LanguageId: langId,
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  let error: unknown;
  try {
    await Language.Deactivate({ Ids: [langId] });
  } catch (err) {
    error = err;
  }
  expect(error instanceof ChoysumError).toBe(true);
  expect(String((error as ChoysumError).message || '')).toMatch(/used by users/i);
  expect(Boolean((await Language.Browse(langId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.language: Deactivate blocks when a partner prefers the language', async () => {
  const { createServiceByModel, getServiceFactory } = await import('@/core/service/rpc');
  if (!getServiceFactory('partner.Partner') || !getServiceFactory('base.Company')) {
    return;
  }

  const Partner = createServiceByModel<any>('partner.Partner');
  const Company = createServiceByModel<any>('base.Company');
  const companies = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const companyId = String((companies?.[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(companyId).toBeTruthy();

  const created = await Language.Create(
    {
      Name: uid('LangPartner'),
      Code: `p_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id', 'Code'] as any
  );
  const langId = String((created as any).Id);
  const code = `LP${companyCode8()}`.slice(0, 16);

  await withContext({ activeCompanyId: companyId }, () =>
    Partner.Create(
      {
        Name: uid('LangPartner'),
        Code: code,
        CompanyId: companyId,
        LanguageId: langId,
      } as any,
      ['Id'] as any
    )
  );

  let error: unknown;
  try {
    await Language.Deactivate({ Ids: [langId] });
  } catch (err) {
    error = err;
  }
  expect(error instanceof ChoysumError).toBe(true);
  expect(String((error as ChoysumError).message || '')).toMatch(/used by contacts/i);
  expect(Boolean((await Language.Browse(langId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.language: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const suffix = companyCode8();
  const created = await Language.Create(
    {
      Name: uid('LangAct'),
      Code: `x_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: false,
    } as any,
    ['Id', 'Code', 'IsActive'] as any
  );
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Language.UpdateById(id, { IsActive: true } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
  expect(Boolean((await Language.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

  const activated = await Language.Activate({ Ids: [id] });
  expect(activated.Records).toEqual([{ Id: id, Code: code, IsActive: true }]);
  expect(Boolean((await Language.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
  expect((await Language.GetActiveLanguages()).some(r => r.Code === code)).toBe(true);

  // Idempotent Activate.
  const again = await Language.Activate({ Ids: [id] });
  expect(again.Records[0]?.IsActive).toBe(true);

  const deactivated = await Language.Deactivate({ Ids: [id] });
  expect(deactivated.Records).toEqual([{ Id: id, Code: code, IsActive: false }]);
  expect(Boolean((await Language.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);
  expect((await Language.GetActiveLanguages()).some(r => r.Code === code)).toBe(false);

  // Name-only Update still works.
  await Language.UpdateById(id, { Name: uid('LangActRenamed') } as any, ['Id', 'Name'] as any);
  expect(Boolean((await Language.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);
});

test('base.language: Activate/Deactivate require Ids', async () => {
  let activateErr: unknown;
  try {
    await Language.Activate({ Ids: [''] });
  } catch (err) {
    activateErr = err;
  }
  expect(activateErr instanceof ChoysumError).toBe(true);
  expect((activateErr as ChoysumError).code).toBe('INVALID_ARGUMENT');
  expect(String((activateErr as ChoysumError).message || '')).toMatch(/Ids is required/i);

  let deactivateErr: unknown;
  try {
    await Language.Deactivate({ Ids: [] });
  } catch (err) {
    deactivateErr = err;
  }
  expect(deactivateErr instanceof ChoysumError).toBe(true);
  expect((deactivateErr as ChoysumError).code).toBe('INVALID_ARGUMENT');
  expect(String((deactivateErr as ChoysumError).message || '')).toMatch(/Ids is required/i);
});

test('base.language: Activate on one row does not authorize UpdateById IsActive on another', async () => {
  const suffix = companyCode8();
  const a = await Language.Create(
    {
      Name: uid('LangGateA'),
      Code: `ga_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: false,
    } as any,
    ['Id'] as any
  );
  const b = await Language.Create(
    {
      Name: uid('LangGateB'),
      Code: `gb_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: false,
    } as any,
    ['Id'] as any
  );
  const idA = String((a as any).Id);
  const idB = String((b as any).Id);

  await Language.Activate({ Ids: [idA] });
  let bypassErr: unknown;
  try {
    await Language.UpdateById(idB, { IsActive: true } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
  expect(Boolean((await Language.Browse(idB, ['IsActive'] as any) as any).IsActive)).toBe(false);
  expect(Boolean((await Language.Browse(idA, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.language: ReloadTerminology resolves Code/Id, stubs host, leaves IsActive', async () => {
  const suffix = companyCode8();
  const created = await Language.Create(
    {
      Name: uid('LangReload'),
      Code: `rl_${suffix}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: false,
    } as any,
    ['Id', 'Code', 'IsActive'] as any
  );
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  const root = globalThis as any;
  const prev = root.$choysum;
  const calls: string[] = [];
  root.$choysum = {
    ...(prev || {}),
    i18n: {
      ...(prev?.i18n || {}),
      reloadTerminologyForLang: async (lang: string) => {
        calls.push(lang);
        return {
          code: lang,
          modulesScanned: 3,
          modulesWithPo: 2,
          upserted: 5,
          skippedOverride: 1,
          rejectedNoCtxt: 0,
          skippedObsolete: 0,
          purgedRetired: 0,
        };
      },
    },
  };
  try {
    let missing: unknown;
    try {
      await Language.ReloadTerminology({});
    } catch (err) {
      missing = err;
    }
    expect(missing instanceof ChoysumError).toBe(true);
    expect(String((missing as ChoysumError).message || '')).toMatch(/Code or LanguageId/i);

    const byId = await Language.ReloadTerminology({ LanguageId: id });
    expect(byId.Code).toBe(code);
    expect(byId.ModulesScanned).toBe(3);
    expect(byId.ModulesWithPo).toBe(2);
    expect(byId.Upserted).toBe(5);
    expect(byId.SkippedOverride).toBe(1);
    expect(calls).toEqual([code]);

    const byCode = await Language.ReloadTerminology({ Code: code });
    expect(byCode.Upserted).toBe(5);
    expect(calls).toEqual([code, code]);

    expect(Boolean((await Language.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

    let missingHost: unknown;
    const i18nPrev = root.$choysum.i18n;
    root.$choysum.i18n = { ...(i18nPrev || {}) };
    delete root.$choysum.i18n.reloadTerminologyForLang;
    try {
      await Language.ReloadTerminology({ Code: code });
    } catch (err) {
      missingHost = err;
    }
    expect(missingHost instanceof ChoysumError).toBe(true);
    expect(String((missingHost as ChoysumError).message || '')).toMatch(/not available/i);

    let notFound: unknown;
    root.$choysum.i18n = {
      ...(i18nPrev || {}),
      reloadTerminologyForLang: async (lang: string) => {
        calls.push(lang);
        return { code: lang, modulesScanned: 0, modulesWithPo: 0, upserted: 0 };
      },
    };
    try {
      await Language.ReloadTerminology({ LanguageId: 'missing-lang-id-xyz' });
    } catch (err) {
      notFound = err;
    }
    expect(notFound instanceof ChoysumError).toBe(true);
    expect(String((notFound as ChoysumError).message || '')).toMatch(/not found/i);
  } finally {
    root.$choysum = prev;
  }
});

test('base.language: Deactivate blocks when an inactive user still prefers the language', async () => {
  const { createServiceByModel, getServiceFactory: getFactory } = await import('@/core/service/rpc');
  if (!getFactory('auth.User') || !getFactory('base.Company')) {
    return;
  }

  const User = createServiceByModel<any>('auth.User');
  const Company = createServiceByModel<any>('base.Company');
  const companies = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const companyId = String((companies?.[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(companyId).toBeTruthy();

  const created = await Language.Create(
    {
      Name: uid('LangInactiveUser'),
      Code: `i_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
  const langId = String((created as any).Id);
  const username = `li_${companyCode8()}`.slice(0, 20);
  await User.Create(
    {
      Username: username,
      Email: `${username}@example.com`,
      PasswordHash: 'test',
      FirstName: 'Lang',
      LastName: 'Idle',
      LanguageId: langId,
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: false,
    } as any,
    ['Id'] as any,
  );

  let error: unknown;
  try {
    await Language.Deactivate({ Ids: [langId] });
  } catch (err) {
    error = err;
  }
  expect(error instanceof ChoysumError).toBe(true);
  expect(String((error as ChoysumError).message || '')).toMatch(/inactive users/i);
});

test('base.language: Deactivate blocks when a contact prefers the language via a stub factory', async () => {
  const previous = getServiceFactory('partner.Partner');
  if (previous) unregisterServiceFactory('partner.Partner');
  registerServiceFactory('partner.Partner', () => ({
    Count: async () => 1,
  }));
  const created = await Language.Create(
    {
      Name: uid('LangPartnerStub'),
      Code: `s_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
  const langId = String((created as any).Id);
  try {
    let error: unknown;
    try {
      await Language.Deactivate({ Ids: [langId] });
    } catch (err) {
      error = err;
    }
    expect(error instanceof ChoysumError).toBe(true);
    expect(String((error as ChoysumError).message || '')).toMatch(/used by contacts/i);
  } finally {
    unregisterServiceFactory('partner.Partner');
    if (previous) registerServiceFactory('partner.Partner', previous);
  }
});

test('base.language: Deactivate cannot turn off every remaining active language', async () => {
  const keep = await Language.Create(
    {
      Name: uid('LangLastKeep'),
      Code: `l_${companyCode8()}`.slice(0, 16),
      Direction: 'ltr' as any,
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
  const keepId = String((keep as any).Id);
  const origSearch = Language.Search.bind(Language);
  (Language as any).Search = async (cond: unknown, opts?: unknown) => {
    const rows = await origSearch(cond as any, opts as any);
    if (JSON.stringify(cond).includes('IsActive')) {
      return (rows || []).filter((row: { Id?: unknown }) => String(row.Id || '').trim() === keepId);
    }
    return rows;
  };
  try {
    let error: unknown;
    try {
      await Language.Deactivate({ Ids: [keepId] });
    } catch (err) {
      error = err;
    }
    expect(error instanceof ChoysumError).toBe(true);
    expect(String((error as ChoysumError).message || '')).toMatch(/stay active/i);
  } finally {
    (Language as any).Search = origSearch;
    await Language.Deactivate({ Ids: [keepId] });
  }
});
