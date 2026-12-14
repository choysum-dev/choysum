// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, watchEffect } from 'vue';
import * as VueRouter from 'vue-router';

import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoyVarcharField from '@/web/web/components/field/ChoyVarcharField.vue';
import { listRegisteredModelNames } from '@/web/web/stores/registry';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function loginFields() {
  return [
    { name: 'Username', label: 'Username', type: 'varchar' as const },
    { name: 'RememberMe', label: 'Remember me', type: 'boolean' as const },
  ];
}

test('createUiModelStore reads and writes declared fields only', () => {
  const store = createUiModelStore({
    fields: loginFields(),
    initialValues: { Username: 'admin', Extra: 'drop-me' },
  });

  expect(store.getValues()).toEqual({ Username: 'admin', RememberMe: false });
  expect(store.getField('Extra')).toBeUndefined();
  expect(Object.prototype.hasOwnProperty.call(store.getValues(), 'Extra')).toBe(false);

  store.setField('Username', 'alice');
  store.setField('RememberMe', true);
  store.setField('Extra', 'nope');
  expect(store.getField('Username')).toBe('alice');
  expect(store.getField('RememberMe')).toBe(true);
  expect(store.getValues().Extra).toBeUndefined();
});

test('createUiModelStore supports checklist and binary wizard types', () => {
  const store = createUiModelStore({
    fields: [
      { name: 'FieldPaths', label: 'Fields', type: 'checklist' },
      { name: 'ImportFile', label: 'CSV', type: 'binary' },
    ],
  });
  expect(store.getField('FieldPaths')).toEqual([]);
  expect(store.getField('ImportFile')).toBeNull();
  expect(store.getFieldMeta('FieldPaths')?.typeAnnotation).toBe('string[]');
  expect(store.getFieldMeta('ImportFile')?.type).toBe('binary');

  store.setField('FieldPaths', ['Name', 'Code']);
  store.setField('ImportFile', { kind: 'set', fileName: 'a.csv', attachmentObjectId: 'att-1' });
  expect(store.getField('FieldPaths')).toEqual(['Name', 'Code']);
  expect((store.getField('ImportFile') as any)?.attachmentObjectId).toBe('att-1');
});

test('createUiModelStore treats undefined initialValues as type defaults', () => {
  const store = createUiModelStore({
    fields: loginFields(),
    initialValues: { Username: undefined, RememberMe: undefined },
  });
  expect(store.getField('Username')).toBe('');
  expect(store.getField('RememberMe')).toBe(false);

  const fromNull = createUiModelStore({
    fields: loginFields(),
    initialValues: { Username: null, RememberMe: null },
  });
  expect(fromNull.getField('Username')).toBe('');
  expect(fromNull.getField('RememberMe')).toBe(false);
});

test('createUiModelStore does not treat inherited Object keys as fields', () => {
  const initialValues = Object.create(null) as Record<string, unknown>;
  initialValues['__proto__'] = 'own';
  const store = createUiModelStore({
    fields: [{ name: '__proto__', label: 'Proto', type: 'varchar' }],
    initialValues,
  });
  expect(store.getField('__proto__')).toBe('own');
  expect(store.getFieldMeta('__proto__')?.string).toBe('Proto');
  expect(store.getFieldMeta('toString')).toBeUndefined();
  expect(store.getFieldMeta('constructor')).toBeUndefined();
  expect(store.getField('toString')).toBeUndefined();
});

test('createUiModelStore metadata is FieldsGet-shaped without RPC methods succeeding', async () => {
  const store = createUiModelStore({ fields: loginFields() });
  const usernameMeta = store.getFieldMeta('Username');
  expect(usernameMeta?.type).toBe('varchar');
  expect(usernameMeta?.string).toBe('Username');
  expect(usernameMeta?.typeAnnotation).toBe('string');
  expect(store.getFieldMeta('RememberMe')?.type).toBe('boolean');
  const slice = await store.ensureFieldsGet(['Username']);
  expect(slice.Username?.string).toBe('Username');
  expect(slice.RememberMe).toBeUndefined();
  expect(typeof (store as any).DefaultGet).not.toBe('function');
  expect(() => store.Browse('1')).toThrow(/does not support Browse/);
  expect(() => store.Create({})).toThrow(/does not support Create/);
  expect(() => store.UpdateById('1', {})).toThrow(/does not support UpdateById/);
});

test('createUiModelStore is not registered as a model factory', () => {
  const before = listRegisteredModelNames();
  const store = createUiModelStore({ fields: loginFields(), storeId: 'ui-model:unit' });
  expect(store.storeId).toBe('ui-model:unit');
  expect(listRegisteredModelNames()).toEqual(before);
});

test('createUiModelStore covers helpers, context, and remaining RPC stubs', async () => {
  const empty = createUiModelStore({ fields: undefined as any });
  expect(empty.fieldNames).toEqual([]);
  expect(empty.getValues()).toEqual({});
  expect(empty.storeId.startsWith('ui-model:')).toBe(true);

  const blankId = createUiModelStore({ fields: loginFields(), storeId: '   ' });
  expect(blankId.storeId.startsWith('ui-model:')).toBe(true);

  const store = createUiModelStore({
    fields: [{ name: 'Username', label: 'Username', type: 'varchar', help: 'login id' }],
  });
  expect(store.getFieldMeta('Username')?.help).toBe('login id');
  expect(store.getFieldMeta('')).toBeUndefined();
  expect(store.getFieldMeta('   ')).toBeUndefined();
  expect(store.getField('')).toBeUndefined();
  expect(store.getFieldsGetTranslatedString('Username')).toBeUndefined();
  expect(store.getFieldsGetTranslatedHelp('Username')).toBeUndefined();
  store.clearFieldsGetCache();
  store.destroy();

  const all = await store.ensureFieldsGet();
  expect(all.Username?.string).toBe('Username');
  expect(await store.FieldsGet([])).toEqual(all);
  const slice = await store.ensureFieldsGet(['', 'Nope', 'Username']);
  expect(slice.Username?.string).toBe('Username');
  expect(Object.keys(slice)).toEqual(['Username']);

  store.setContext(null as any);
  expect(store.getContext()).toEqual({});
  store.setContext({ lang: 'zh_CN' });
  expect(store.getContext()).toEqual({ lang: 'zh_CN' });
  const seen = await store.withContext({ company: '1' }, async () => store.getContext());
  expect(seen).toEqual({ lang: 'zh_CN', company: '1' });
  expect(store.getContext()).toEqual({ lang: 'zh_CN' });
  await store
    .withContext({ company: '2' }, async () => {
      throw new Error('boom');
    })
    .then(
      () => {
        throw new Error('expected withContext to reject');
      },
      err => {
        expect((err as Error).message).toBe('boom');
      }
    );
  expect(store.getContext()).toEqual({ lang: 'zh_CN' });

  expect(await store.Onchange({} as any, [] as any)).toEqual({ value: undefined, messages: [] });

  const stubs = [
    'BrowseMany',
    'CreateMany',
    'Update',
    'Copy',
    'NameSearch',
    'NameCreate',
    'Count',
    'Search',
    'ReadGroup',
    'ReadGroupCount',
    'Delete',
    'DeleteById',
    'Restore',
    'RestoreById',
    'GetFieldTranslations',
    'UpdateFieldTranslations',
    'GetFieldCompanyValues',
    'UpdateFieldCompanyValues',
    'ResolveProperties',
  ] as const;
  for (const method of stubs) {
    expect(() => (store as any)[method]()).toThrow(new RegExp(`does not support ${method}`));
  }
});

test('createUiModelStore rejects duplicate or empty field names', () => {
  expect(() =>
    createUiModelStore({
      fields: [
        { name: 'Username', label: 'A', type: 'varchar' },
        { name: 'Username', label: 'B', type: 'varchar' },
      ],
    })
  ).toThrow(/duplicate field/);
  expect(() => createUiModelStore({ fields: [{ name: '  ', label: 'X', type: 'varchar' }] })).toThrow(
    /non-empty/
  );
  expect(() =>
    createUiModelStore({ fields: [{ name: 'Age', label: 'Age', type: 'number' as any }] })
  ).toThrow(/unsupported field type/);
  expect(() => createUiModelStore({ fields: [null as any] })).toThrow(/must be an object/);
});

test('createUiModelStore pure-scalar types set defaults and selection meta', () => {
  const store = createUiModelStore({
    fields: [
      { name: 'Title', label: 'Title', type: 'char', size: 32 },
      { name: 'Body', label: 'Body', type: 'text' },
      {
        name: 'Kind',
        label: 'Kind',
        type: 'selection',
        selection: [
          { value: 'a', label: 'A', group: 'Scalars' },
          { value: 'xid', label: 'External ID', group: '  External ID  ' },
        ],
      },
      { name: 'Count', label: 'Count', type: 'integer' },
      { name: 'Big', label: 'Big', type: 'bigint' },
      { name: 'Amt', label: 'Amt', type: 'float' },
      { name: 'Day', label: 'Day', type: 'date' },
      { name: 'At', label: 'At', type: 'datetime' },
      { name: 'Clock', label: 'Clock', type: 'time' },
      { name: 'Html', label: 'Html', type: 'html' },
      { name: 'Payload', label: 'Payload', type: 'jsonobject' },
    ],
  });

  expect(store.getField('Title')).toBe('');
  expect(store.getFieldMeta('Title')?.size).toBe(32);
  expect(store.getFieldMeta('Title')?.typeAnnotation).toBe('string');
  expect(store.getField('Body')).toBe('');
  expect(store.getField('Kind')).toBeNull();
  expect(store.getFieldMeta('Kind')?.selectionKind).toBe('static');
  expect(store.getFieldMeta('Kind')?.selection).toEqual([
    { value: 'a', label: 'A', group: 'Scalars' },
    { value: 'xid', label: 'External ID', group: 'External ID' },
  ]);
  expect(store.getField('Count')).toBeNull();
  expect(store.getFieldMeta('Count')?.typeAnnotation).toBe('number');
  expect(store.getField('Big')).toBeNull();
  expect(store.getFieldMeta('Big')?.typeAnnotation).toBe('string');
  expect(store.getField('Amt')).toBeNull();
  expect(store.getField('Day')).toBeNull();
  expect(store.getField('At')).toBeNull();
  expect(store.getField('Clock')).toBeNull();
  expect(store.getField('Html')).toBe('');
  expect(store.getField('Payload')).toEqual({});
  expect(store.getFieldMeta('Payload')?.typeAnnotation).toBe('object');
});

test('createUiModelStore selection requires a selection array', () => {
  expect(() =>
    createUiModelStore({ fields: [{ name: 'Kind', label: 'Kind', type: 'selection' }] })
  ).toThrow(/requires a selection array/);
});

test('createUiModelStore setFieldSelection replaces options reactively', () => {
  const store = createUiModelStore({
    fields: [
      { name: 'Kind', label: 'Kind', type: 'selection', selection: [] },
      { name: 'Note', label: 'Note', type: 'varchar' },
    ],
  });
  expect(store.getFieldMeta('Kind')?.selection).toEqual([]);
  let seen = -1;
  const stop = watchEffect(() => {
    seen = store.getFieldMeta('Kind')?.selection?.length ?? -1;
  }, { flush: 'sync' });
  store.setFieldSelection('Kind', [
    { value: 'a', label: 'A', group: 'Scalars' },
    { value: 1 as any, label: undefined as any },
  ]);
  expect(store.getFieldMeta('Kind')?.selection).toEqual([
    { value: 'a', label: 'A', group: 'Scalars' },
    { value: '1', label: '1' },
  ]);
  expect(seen).toBe(2);
  stop();
  expect(() => store.setFieldSelection('Note', [])).toThrow(/is not a selection field/);
});

describe('createUiModelStore + ChoyFormView', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('embedded create FormView seeds draft and ChoyFieldBase shows metadata label', async () => {
    const store = createUiModelStore({
      fields: loginFields(),
      initialValues: { Username: 'admin' },
    });
    const onActionError = fnRecorder();
    const { router } = createFeStubRouter({
      route: { name: 'login', path: '/web/login', fullPath: '/web/login', params: {}, query: {}, meta: {} },
    });

    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyFormView as any,
            {
              store,
              viewMode: 'create',
              embedded: true,
              showHeader: false,
              showActions: false,
              showMessages: false,
              resolveRecordIdFromRoute: false,
              initialValues: { Username: 'admin' },
              onActionError,
            },
            {
              default: () => h(ChoyVarcharField as any, { store, prop: 'Username' }),
            }
          );
      },
    });

    const wrapper = mountApp(Host as any, { plugins: [createPinia(), router] });
    await flushPromises();

    expect(onActionError.calls.length).toBe(0);
    expect(wrapper.text()).toContain('Username');
    const input = wrapper.q('input.choy-varchar-input') as HTMLInputElement | null;
    expect(input).toBeTruthy();
    expect(input!.value).toBe('admin');

    wrapper.unmount();
  });
});
