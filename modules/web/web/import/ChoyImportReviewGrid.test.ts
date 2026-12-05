// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import ChoyImportReviewGrid from './ChoyImportReviewGrid.vue';

describe('ChoyImportReviewGrid', () => {
  test('defaults known headers to identity and unknown to ignore, emits mapping', async () => {
    const onUpdate = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name', 'Extra'],
        sampleRows: [['Acme', 'note']],
        fieldOptions: [
          { value: 'Name', label: 'Name (Name)' },
          { value: 'Code', label: 'Code (Code)' },
        ],
        'onUpdate:mapping': (m: Record<string, string>) => {
          onUpdate.calls.push({ ...m });
        },
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-import-review-grid]')).not.toBeNull();
    expect(onUpdate.calls.length).toBeGreaterThan(0);
    const last = onUpdate.calls[onUpdate.calls.length - 1]!;
    expect(last.Name).toBe('Name');
    expect(last.Extra).toBe('');
    mounted.unmount();
  });

  test('respects controlled mapping overrides', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name', 'Code'],
        sampleRows: [],
        fieldOptions: [
          { value: 'Name', label: 'Name' },
          { value: 'Code', label: 'Code' },
        ],
        mapping: { Name: '', Code: 'Code' },
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore?: { getField: (n: string) => unknown } | null;
      mappingPropByHeader?: Record<string, string>;
    };
    const store = ss.mappingFormStore;
    const propsBy = ss.mappingPropByHeader || {};
    // Empty mapping path → null store cell (placeholder); mapped path stays selected.
    expect(store?.getField(propsBy.Name || 'Name') ?? null).toBeNull();
    expect(String(store?.getField(propsBy.Code || 'Code') ?? '')).toBe('Code');
    mounted.unmount();
  });

  test('shows empty-table skeleton when headers are missing', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: { headers: [], sampleRows: [], fieldOptions: [] },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-import-review-grid]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-import-review-grid-empty-table]')).not.toBeNull();
    expect(mounted.q('.import-review-mapping-form')).toBeNull();
    const emptyBody = mounted.q('[data-testid=choy-import-review-grid-empty-body]') as HTMLElement | null;
    expect(emptyBody).not.toBeNull();
    expect(String(emptyBody!.style.minHeight || '')).toBe('160px');
    const text = mounted.el.textContent || '';
    expect(text.includes('No columns') || text.includes('无列')).toBe(false);
    expect(text.includes('Column mapping') || text.includes('列映射')).toBe(true);
    expect(
      text.includes('Upload a file to review column mappings.') ||
        text.includes('请上传文件，以便核对映射'),
    ).toBe(true);
    const ss = mounted.setupState() as { mappingFormStore?: { value?: unknown } | unknown };
    const store =
      ss.mappingFormStore && typeof ss.mappingFormStore === 'object' && 'value' in (ss.mappingFormStore as object)
        ? (ss.mappingFormStore as { value: unknown }).value
        : ss.mappingFormStore;
    expect(store == null).toBe(true);
    mounted.unmount();
  });

  test('falls back to header identity options when catalog is empty', async () => {
    const onUpdate = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Username', 'ExtraNote'],
        sampleRows: [['admin', 'x']],
        fieldOptions: [],
        'onUpdate:mapping': (m: Record<string, string>) => {
          onUpdate.calls.push({ ...m });
        },
      },
    });
    await flushPromises();
    const last = onUpdate.calls[onUpdate.calls.length - 1]!;
    expect(last.Username).toBe('Username');
    expect(last.ExtraNote).toBe('ExtraNote');
    mounted.unmount();
  });

  test('keeps CSV headers in options even when catalog omits them', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name', 'Code'],
        sampleRows: [['n', 'c']],
        fieldOptions: [{ value: 'Code', label: 'Code' }],
        mapping: { Name: 'Name', Code: 'Code' },
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      effectiveFieldOptions?: Array<{ value: string; label: string }>;
      mappingFormStore?: { getField: (n: string) => unknown } | null;
      mappingPropByHeader?: Record<string, string>;
    };
    const values = new Set((ss.effectiveFieldOptions || []).map(o => o.value));
    expect(values.has('Name')).toBe(true);
    expect(values.has('Code')).toBe(true);
    const propsBy = ss.mappingPropByHeader || {};
    expect(String(ss.mappingFormStore?.getField(propsBy.Name || 'Name') ?? '')).toBe('Name');
    expect(String(ss.mappingFormStore?.getField(propsBy.Code || 'Code') ?? '')).toBe('Code');
    mounted.unmount();
  });

  test('keeps translated label (path) titles in header selects', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Username'],
        sampleRows: [['admin']],
        fieldOptions: [
          { value: 'Username', label: '用户名 (Username)' },
          { value: 'UpdatedAt', label: '更新时间 (UpdatedAt)' },
        ],
        mapping: { Username: 'Username' },
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      effectiveFieldOptions?: Array<{ value: string; label: string }>;
    };
    expect(ss.effectiveFieldOptions?.[0]?.label).toBe('用户名 (Username)');
    expect(ss.effectiveFieldOptions?.[1]?.label).toBe('更新时间 (UpdatedAt)');
    mounted.unmount();
  });

  test('treats empty mapping path as ignored for map-state', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name', 'Extra'],
        sampleRows: [['Acme', 'note']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name', Extra: '' },
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      isIgnoredHeader?: (header: string) => boolean;
    };
    expect(ss.isIgnoredHeader?.('Name')).toBe(false);
    expect(ss.isIgnoredHeader?.('Extra')).toBe(true);
    mounted.unmount();
  });

  test('re-applies identity mapping after catalog options refresh', async () => {
    const onUpdate = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      reactiveProps: true,
      props: {
        headers: ['Name', 'Code', 'Extra'],
        sampleRows: [['n', 'c', 'x']],
        fieldOptions: [] as Array<{ value: string; label: string }>,
        mapping: { Name: 'Name', Code: 'Code', Extra: 'Extra' },
        'onUpdate:mapping': (m: Record<string, string>) => {
          onUpdate.calls.push({ ...m });
        },
      },
    });
    await flushPromises();
    // Catalog arrives — CSV header identities stay selectable so controlled mapping is not wiped.
    (mounted.props as { fieldOptions: Array<{ value: string; label: string }> }).fieldOptions = [
      { value: 'Code', label: 'Code' },
      { value: 'UpdatedAt', label: 'UpdatedAt' },
    ];
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore?: { getField: (n: string) => unknown } | null;
      mappingPropByHeader?: Record<string, string>;
    };
    const propsBy = ss.mappingPropByHeader || {};
    expect(String(ss.mappingFormStore?.getField(propsBy.Code || 'Code') ?? '')).toBe('Code');
    expect(String(ss.mappingFormStore?.getField(propsBy.Name || 'Name') ?? '')).toBe('Name');
    expect(String(ss.mappingFormStore?.getField(propsBy.Extra || 'Extra') ?? '')).toBe('Extra');
    const last = onUpdate.calls[onUpdate.calls.length - 1];
    if (last) {
      expect(last.Code).toBe('Code');
      expect(last.Name).toBe('Name');
      expect(last.Extra).toBe('Extra');
    }
    mounted.unmount();
  });

  test('keeps controlled identity mapping after store settle', async () => {
    const onUpdate = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Username', 'Email', 'Avatar'],
        sampleRows: [['admin', 'a@b.c', '']],
        fieldOptions: [
          { value: 'Username', label: 'Username' },
          { value: 'Email', label: 'Email' },
        ],
        mapping: { Username: 'Username', Email: 'Email', Avatar: '' },
        'onUpdate:mapping': (m: Record<string, string>) => {
          onUpdate.calls.push({ ...m });
        },
      },
    });
    await flushPromises();
    await flushPromises();
    for (const call of onUpdate.calls) {
      expect(call.Username).toBe('Username');
      expect(call.Email).toBe('Email');
    }
    const ss = mounted.setupState() as {
      mappingFormStore?: { getField: (n: string) => unknown } | null;
      mappingPropByHeader?: Record<string, string>;
    };
    const propsBy = ss.mappingPropByHeader || {};
    expect(String(ss.mappingFormStore?.getField(propsBy.Username || 'Username') ?? '')).toBe('Username');
    expect(String(ss.mappingFormStore?.getField(propsBy.Email || 'Email') ?? '')).toBe('Email');
    expect(ss.mappingFormStore?.getField(propsBy.Avatar || 'Avatar') ?? null).toBeNull();
    mounted.unmount();
  });

  test('shows sample caption for peeked rows only', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name'],
        sampleRows: [['a'], ['b'], ['c']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name' },
      },
    });
    await flushPromises();
    const caption = mounted.q('[data-testid=import-review-sample-caption]');
    expect(caption).not.toBeNull();
    const text = String(caption?.textContent || '');
    expect(text.includes('3')).toBe(true);
    expect(text.includes('90')).toBe(false);
    expect(
      text.includes('sample') || text.includes('样例') || text.includes('Showing') || text.includes('显示'),
    ).toBe(true);
    mounted.unmount();
  });

  test('locks mapped table height to the 5-row peek budget', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name'],
        sampleRows: [['only-one']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name' },
      },
    });
    await flushPromises();
    const host = mounted.q('[data-testid=choy-import-review-grid-mapped-table]') as HTMLElement | null;
    expect(host).not.toBeNull();
    // header 64 + 5*32 body = 224
    expect(String(host?.style?.height || '')).toBe('224px');
    mounted.unmount();
  });

  test('keeps identity values on a locally owned mapping store', async () => {
    // Standalone mounts own mappingFormStore; ImportPanel instead passes a parent store
    // wrapped in a sibling mapping ChoyFormView.
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name', 'Code'],
        sampleRows: [['Acme', 'acme']],
        fieldOptions: [
          { value: 'Name', label: 'Name' },
          { value: 'Code', label: 'Code' },
        ],
        mapping: { Name: 'Name', Code: 'Code' },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore?: { getField: (n: string) => unknown; storeId?: string } | null;
      mappingPropByHeader?: Record<string, string>;
    };
    expect(ss.mappingFormStore != null).toBe(true);
    const propsBy = ss.mappingPropByHeader || {};
    expect(String(ss.mappingFormStore?.getField(propsBy.Name || 'Name') ?? '')).toBe('Name');
    expect(String(ss.mappingFormStore?.getField(propsBy.Code || 'Code') ?? '')).toBe('Code');
    expect(mounted.q('.import-review-table--mapped')).not.toBeNull();
    mounted.unmount();
  });

  test('sanitizes missing props and resolves store values without a parent map', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      reactiveProps: true,
      props: {
        headers: ['***', '9', 'Name'],
        sampleRows: [['only']],
        fieldOptions: [] as Array<{ value: string; label?: string }>,
        mapping: {} as Record<string, string>,
        mappingStore: null,
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      columns: Array<{ header: string; prop: string }>;
      tableRows: Array<Record<string, unknown>>;
      mappingPropByHeader: Record<string, string>;
      selectionItems: Array<{ value: string }>;
      effectiveFieldOptions: Array<{ value: string; label: string }>;
      sanitizeHeaderFieldName: (header: string, used: Set<string>) => string;
      selectionValueSet: (items: Array<{ value?: string }>) => Set<string>;
      desiredStoreValueForHeader: (header: string, valid: Set<string>) => string | null;
      readMappingFromStore: () => Record<string, string>;
      applyDesiredMappingToStore: (valid: Set<string>) => void;
    };
    expect(ss.mappingPropByHeader).toEqual({});
    expect(ss.columns.map(col => col.prop)).toEqual(['column', 'c_9', 'Name']);
    expect(ss.tableRows[0]?.['***']).toBe('only');
    expect(ss.tableRows[0]?.Name).toBe('');
    expect(ss.tableRows[0]?.['9']).toBe('');
    const used = new Set<string>();
    expect(ss.sanitizeHeaderFieldName('Full Name', used)).toBe('Full_Name');
    expect(ss.sanitizeHeaderFieldName('Full-Name', used)).toBe('Full_Name_2');
    expect(ss.sanitizeHeaderFieldName('!!!', used)).toBe('column');
    const valid = ss.selectionValueSet(ss.selectionItems);
    expect(ss.desiredStoreValueForHeader('Name', valid)).toBe('Name');
    expect(ss.desiredStoreValueForHeader('Missing', valid)).toBeNull();
    expect(ss.readMappingFromStore().Name).toBe('Name');
    ss.applyDesiredMappingToStore(valid);

    (mounted.props as { fieldOptions: Array<{ value: string; label?: string }> }).fieldOptions = [
      { value: 'Name', label: '' },
      { value: ' ', label: 'skip' },
    ];
    (mounted.props as { mapping: Record<string, string> }).mapping = {
      Name: 'Name',
      Extra: '',
      Missing: 'NotAField',
    };
    await flushPromises();
    const validAfter = ss.selectionValueSet(ss.selectionItems);
    expect(ss.effectiveFieldOptions.some(o => o.value === ' ')).toBe(false);
    expect(ss.effectiveFieldOptions.find(o => o.value === 'Name')?.label).toBe('Name');
    expect(ss.desiredStoreValueForHeader('Name', validAfter)).toBe('Name');
    expect(ss.desiredStoreValueForHeader('Extra', validAfter)).toBeNull();
    expect(ss.desiredStoreValueForHeader('Missing', validAfter)).toBeNull();
    expect(ss.desiredStoreValueForHeader('Other', validAfter)).toBeNull();
    mounted.unmount();
  });

  test('parent mapping store prefers an explicit prop map and writes differing values', async () => {
    const store = createUiModelStore({
      storeId: 'parent-import-map',
      fields: [
        { name: 'Name', label: 'Name', type: 'selection', selection: [{ value: 'Name', label: 'Name' }] },
        { name: 'Extra', label: 'Extra', type: 'selection', selection: [{ value: 'Name', label: 'Name' }] },
      ],
      initialValues: { Name: null, Extra: null },
    });
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      reactiveProps: true,
      props: {
        headers: ['Name', 'Extra'],
        sampleRows: [['Acme']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name', Extra: '' },
        mappingStore: store,
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingPropByHeader: Record<string, string>;
      columns: Array<{ header: string; prop: string }>;
      selectionItems: Array<{ value: string }>;
      selectionValueSet: (items: Array<{ value?: string }>) => Set<string>;
      applyDesiredMappingToStore: (valid: Set<string>) => void;
    };
    expect(ss.mappingPropByHeader).toEqual({ Name: 'Name', Extra: 'Extra' });
    (mounted.props as { mappingPropByHeader: Record<string, string> }).mappingPropByHeader = { Name: 'Name' };
    await flushPromises();
    expect(ss.mappingPropByHeader.Extra).toBeUndefined();
    expect(ss.columns.find(col => col.header === 'Extra')?.prop).toBe('Extra');
    store.setField('Name', null);
    ss.applyDesiredMappingToStore(ss.selectionValueSet(ss.selectionItems));
    expect(store.getField('Name')).toBe('Name');
    expect(store.getField('Extra')).toBeNull();
    mounted.unmount();
  });

  test('rebuild settle restores parent mapping after a suppressed wipe', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name'],
        sampleRows: [['Acme']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name' },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore: { getField: (name: string) => unknown; setField: (name: string, value: unknown) => void };
      mappingPropByHeader: Record<string, string>;
      rebuildMappingFormStore: () => void;
    };
    const prop = ss.mappingPropByHeader.Name!;
    // Wipe while rebuild suppress is still held so releaseSuppressEmit re-applies parent mapping.
    ss.rebuildMappingFormStore();
    ss.mappingFormStore.setField(prop, null);
    expect(ss.mappingFormStore.getField(prop)).toBeNull();
    await flushPromises();
    await flushPromises();
    expect(ss.mappingFormStore.getField(prop)).toBe('Name');
    mounted.unmount();
  });

  test('intentional clear of the last mapped column emits ignore', async () => {
    const onChange = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Name'],
        sampleRows: [['Acme']],
        fieldOptions: [{ value: 'Name', label: 'Name' }],
        mapping: { Name: 'Name' },
        onMappingChange: (next: Record<string, string>) => {
          onChange.calls.push({ ...next });
        },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore: { getField: (name: string) => unknown; setField: (name: string, value: unknown) => void };
      mappingPropByHeader: Record<string, string>;
      onMappingStoreChange: () => void;
    };
    const prop = ss.mappingPropByHeader.Name!;
    onChange.calls.length = 0;
    ss.mappingFormStore.setField(prop, null);
    ss.onMappingStoreChange();
    await flushPromises();
    expect(ss.mappingFormStore.getField(prop)).toBeNull();
    expect(onChange.calls.some(m => !String(m.Name ?? '').trim())).toBe(true);
    mounted.unmount();
  });

  test('emits the current mapping and resyncs when mapping or the parent store changes', async () => {
    const onUpdate = { calls: [] as Record<string, string>[] };
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      reactiveProps: true,
      props: {
        headers: ['Name'],
        sampleRows: [['Acme']],
        fieldOptions: [
          { value: 'Name', label: 'Name' },
          { value: 'Code', label: 'Code' },
        ],
        mapping: { Name: 'Name' },
        'onUpdate:mapping': (mapping: Record<string, string>) => {
          onUpdate.calls.push({ ...mapping });
        },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as {
      mappingFormStore: { getField: (name: string) => unknown };
      mappingPropByHeader: Record<string, string>;
      onMappingStoreChange: () => void;
    };
    const before = onUpdate.calls.length;
    ss.onMappingStoreChange();
    expect(onUpdate.calls.length).toBeGreaterThan(before);
    expect(onUpdate.calls[onUpdate.calls.length - 1]?.Name).toBe('Name');

    (mounted.props as { mapping: Record<string, string> }).mapping = { Name: 'Code' };
    await flushPromises();
    const prop = ss.mappingPropByHeader.Name!;
    expect(ss.mappingFormStore.getField(prop)).toBe('Code');

    const store = createUiModelStore({
      storeId: 'parent-import-map-swap',
      fields: [
        {
          name: 'Name',
          label: 'Name',
          type: 'selection',
          selection: [
            { value: 'Name', label: 'Name' },
            { value: 'Code', label: 'Code' },
          ],
        },
      ],
      initialValues: { Name: null },
    });
    (mounted.props as { mappingStore: unknown }).mappingStore = store;
    await flushPromises();
    expect(store.getField('Name')).toBe('Code');
    mounted.unmount();
  });
});
