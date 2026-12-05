// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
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
});
