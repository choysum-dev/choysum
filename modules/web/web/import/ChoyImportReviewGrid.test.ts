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
    expect(store?.getField(propsBy.Name || 'Name') ?? null).toBeNull();
    expect(String(store?.getField(propsBy.Code || 'Code') ?? '')).toBe('Code');
    mounted.unmount();
  });

  test('shows empty state when headers are missing', async () => {
    const mounted = mountApp(ChoyImportReviewGrid as any, {
      props: { headers: [], sampleRows: [], fieldOptions: [] },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-import-review-grid-empty]')).not.toBeNull();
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

  test('keeps controlled identity mapping after FormView settle', async () => {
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
});
