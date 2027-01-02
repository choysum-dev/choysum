// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp, type MountAppResult } from '@/web/web/__tests__/mountApp';
import UoMFactorPreview from './UoMFactorPreview.vue';

function previewText(mounted: MountAppResult): string {
  return mounted.q('[data-testid=uom-form-factor-preview]')?.textContent?.trim() || '';
}

test('UoMFactorPreview stays empty until a category is chosen', async () => {
  const mounted = mountApp(UoMFactorPreview as any, {
    props: { formData: { Name: 'Dozen', Factor: '12' } },
  });
  await flushPromises();
  expect(previewText(mounted)).toBe('');
  mounted.unmount();
});

test('UoMFactorPreview waits for lookup, then shows conversion against the reference unit', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  let resolveSearch: ((value: unknown) => void) | undefined;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: () =>
      new Promise(resolve => {
        resolveSearch = resolve;
      }),
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Dozen', Factor: '12', IsReference: false, CategoryId: 'cat-1' },
    },
    reactiveProps: true,
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('');
    resolveSearch?.({ rows: [{ Id: 'u-ref', Name: 'Units' }] });
    await flushPromises();
    expect(previewText(mounted)).toBe('1 Dozen = 12 Units');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview reports a missing reference only after a successful empty lookup', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => ({ rows: [] }),
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Dozen', Factor: '12', IsReference: false, CategoryId: 'cat-empty' },
    },
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('This category has no reference unit yet.');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview does not claim a missing reference when lookup fails', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => {
      throw new Error('search failed');
    },
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Dozen', Factor: '12', IsReference: false, CategoryId: 'cat-fail' },
    },
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('Could not load the category reference unit.');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview requires Factor 1 on the reference unit and prefers a persisted reference name', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => ({ rows: [{ Id: 'u-ref', Name: 'Units' }] }),
  });
  const invalid = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Id: 'u-ref', Name: 'Units', Factor: '12', IsReference: true, CategoryId: 'cat-ref' },
    },
  });
  const renamed = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Id: 'u-ref', Name: 'Piece', Factor: '1', IsReference: true, CategoryId: 'cat-ref' },
    },
  });
  const conflict = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Piece', Factor: '1', IsReference: true, CategoryId: 'cat-ref' },
    },
  });
  const invalidFactor = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Id: 'u-ref', Name: 'Units', Factor: 'n/a', IsReference: true, CategoryId: 'cat-ref' },
    },
  });
  const emptyFactor = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Id: 'u-ref', Name: 'Units', Factor: '', IsReference: true, CategoryId: 'cat-ref' },
    },
  });
  try {
    await flushPromises();
    expect(previewText(invalid)).toBe('Reference unit factor must be 1.');
    expect(previewText(renamed)).toBe('This unit is the category reference. Factor is 1.');
    expect(previewText(conflict)).toBe('1 Piece = 1 Units');
    expect(previewText(invalidFactor)).toBe('Reference unit factor must be 1.');
    expect(previewText(emptyFactor)).toBe('This unit is the category reference. Factor is 1.');
  } finally {
    invalid.unmount();
    renamed.unmount();
    conflict.unmount();
    invalidFactor.unmount();
    emptyFactor.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview stays blank when conversion draft is incomplete after lookup', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => ({ rows: [{ Id: 'u-ref', Name: 'Units' }] }),
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: '', Factor: '12', IsReference: false, CategoryId: 'cat-incomplete' },
    },
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview treats a non-array Search payload as an empty lookup', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => ({ total: 0 }),
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Dozen', Factor: '12', IsReference: false, CategoryId: 'cat-shape' },
    },
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('This category has no reference unit yet.');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('UoMFactorPreview accepts Search results returned as a bare row array', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Search: async () => [{ Id: 'u-ref', Name: 'Units' }],
  });
  const mounted = mountApp(UoMFactorPreview as any, {
    props: {
      formData: { Name: 'Dozen', Factor: '12', IsReference: false, CategoryId: { Id: 'cat-array' } },
    },
  });
  try {
    await flushPromises();
    expect(previewText(mounted)).toBe('1 Dozen = 12 Units');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});
