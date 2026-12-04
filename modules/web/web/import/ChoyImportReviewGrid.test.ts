// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, provide } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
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
    expect(mounted.q('[data-testid=choy-import-review-grid-empty]')).toBeNull();
    expect(mounted.q('[data-testid=choy-import-review-grid-empty-table]')).not.toBeNull();
    expect(mounted.q('.import-review-table')).not.toBeNull();
    const emptyBody = mounted.q('[data-testid=choy-import-review-grid-empty-body]') as HTMLElement | null;
    expect(emptyBody).not.toBeNull();
    expect(String(emptyBody!.style.minHeight || '')).toBe('160px');
    // Header chrome stays with a muted mapping hint (not the old "No columns").
    expect(mounted.q('.import-review-table')).not.toBeNull();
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

  test('uses field path labels in header selects', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: {
        headers: ['Username'],
        sampleRows: [['admin']],
        fieldOptions: [
          { value: 'Username', label: 'Username (Username)' },
          { value: 'UpdatedAt', label: 'Updated At (UpdatedAt)' },
        ],
        mapping: { Username: 'Username' },
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      effectiveFieldOptions?: Array<{ value: string; label: string }>;
    };
    expect(ss.effectiveFieldOptions?.[0]?.label).toBe('Username');
    expect(ss.effectiveFieldOptions?.[1]?.label).toBe('UpdatedAt');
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

  test('shows identity mapping labels under an alien upload form-root', async () => {
    // ImportPanel nests the grid under the CSV upload FormView; SelectionField must
    // not read that form-root or identity mapping stays invisible (placeholder only).
    const uploadStore = createUiModelStore({
      storeId: 'ui-model:import-review-grid-nested-upload',
      fields: [{ name: 'ImportFile', label: 'Import file', type: 'binary' }],
      initialValues: { ImportFile: null },
    });
    const Host = defineComponent({
      name: 'ImportReviewGridAlienFormHost',
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'create' });
        provide('form-root', {
          get mode() {
            return 'edit' as const;
          },
          get draft() {
            return uploadStore.getValues();
          },
          getField(path: string) {
            return uploadStore.getField(path);
          },
          setField(path: string, value: unknown) {
            uploadStore.setField(path, value);
          },
          onChange(_cb: (nextDraft: unknown) => void) {},
        });
        return () =>
          h(ChoyImportReviewGrid as any, {
            headers: ['Name', 'Code'],
            sampleRows: [['Acme', 'acme']],
            fieldOptions: [
              { value: 'Name', label: 'Name' },
              { value: 'Code', label: 'Code' },
            ],
            mapping: { Name: 'Name', Code: 'Code' },
          });
      },
    });
    const mounted = mountApp(Host as any, {});
    await flushPromises();
    await flushPromises();
    const nameTrigger = mounted.q('[data-testid=import-review-map-Name]');
    const codeTrigger = mounted.q('[data-testid=import-review-map-Code]');
    expect(nameTrigger).not.toBeNull();
    expect(codeTrigger).not.toBeNull();
    const nameText = String(nameTrigger?.textContent || '');
    const codeText = String(codeTrigger?.textContent || '');
    expect(nameText.includes('Name')).toBe(true);
    expect(codeText.includes('Code')).toBe(true);
    expect(nameText.includes('Select a field') || nameText.includes('选择字段')).toBe(false);
    expect(codeText.includes('Select a field') || codeText.includes('选择字段')).toBe(false);
    mounted.unmount();
  });
});
