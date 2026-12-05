// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { ensureAbortController } from '@/core/web/testing/qjs_polyfills';
import { CreateWebClient } from '@/core/web/rpc/client_factory';
import { ExportHub } from '@/core/web/export/client';
import ExportPanel from './ExportPanel.vue';

function unwrapRef<T>(v: T | { value: T } | undefined | null): T | undefined {
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  const obj = v as object;
  if ('value' in obj) return (obj as { value: T }).value;
  return v as T;
}

function mountPanel(extra: Record<string, unknown> = {}) {
  return mountApp(ExportPanel as any, {
    props: {
      model: 'partner.Partner',
      companyId: 'c1',
      modelValue: true,
      defaultFields: ['Name', 'Email'],
      ...extra,
    },
    reactiveProps: true,
  });
}

function asSetup(m: ReturnType<typeof mountPanel>): any {
  return m.setupState() as any;
}

function installFieldsGetStore(factory: (model: string, opts?: unknown) => unknown): () => void {
  const g = globalThis as any;
  const prev = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = factory;
  return () => {
    if (prev === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = prev;
  };
}

ensureAbortController();

describe('ExportPanel export RPC flow', () => {
  let hub: any;

  beforeEach(() => {
    ensureAbortController();
    hub = CreateWebClient(ExportHub)() as any;
    hub.describeFields = async () => ({
      fields: [
        { path: 'Name', label: 'Name' },
        { path: 'Parent', label: 'Parent', expandable: true },
      ],
    });
  });

  test('commitExport downloads CSV and closes when run returns bytes', async () => {
    hub.run = async () => ({
      csvData: new Uint8Array([10, 20]),
      report: { stats: { ok: 1, error: 0, total: 1 } },
    });
    const m = mountPanel();
    await flushPromises();
    await asSetup(m).commitExport?.();
    await flushPromises();
    expect(unwrapRef(asSetup(m).visible)).toBe(false);
    m.unmount();
  });

  test('commitExport shows artifact success without closing', async () => {
    hub.run = async () => ({
      report: { stats: { ok: 1, error: 0, total: 1 }, artifactRef: 'doc-42' },
    });
    const m = mountPanel();
    await flushPromises();
    await asSetup(m).commitExport?.();
    await flushPromises();
    expect(unwrapRef(asSetup(m).exportDone)).toBe(true);
    expect(String(unwrapRef(asSetup(m).exportSuccessSubtitle) || '')).toContain('doc-42');
    expect(unwrapRef(asSetup(m).visible)).toBe(true);
    m.unmount();
  });

  test('commitExport surfaces report errors in banner', async () => {
    hub.run = async () => ({
      report: {
        stats: { ok: 0, error: 1, total: 1 },
        messages: [{ text: 'export boom', type_: 1 }],
      },
    });
    const m = mountPanel();
    await flushPromises();
    await asSetup(m).commitExport?.();
    await flushPromises();
    expect(String(unwrapRef(asSetup(m).bannerError) || '')).toMatch(/boom|error/i);
    expect(unwrapRef(asSetup(m).exportDone)).toBe(false);
    m.unmount();
  });

  test('commitExport shows no-file banner when response lacks bytes and artifact', async () => {
    hub.run = async () => ({ report: { stats: { ok: 0, error: 0, total: 0 } } });
    const m = mountPanel();
    await flushPromises();
    await asSetup(m).commitExport?.();
    await flushPromises();
    const err = String(unwrapRef(asSetup(m).bannerError) || '');
    expect(err.length).toBeGreaterThan(0);
    m.unmount();
  });

  test('loadFieldChildren maps expandable nodes and ignores empty parent path', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    expect(await s.loadFieldChildren?.(null)).toEqual([]);
    hub.describeFields = async (_req: unknown, _opt?: unknown) => ({
      fields: [{ path: 'Parent/Code', label: 'Parent / Code', expandable: false }],
    });
    const rows = await s.loadFieldChildren?.({ path: 'Parent' });
    expect(rows?.[0]?.path).toBe('Parent/Code');
    m.unmount();
  });

  test('loadFields failure sets banner when describe throws', async () => {
    hub.describeFields = async () => {
      throw new Error('fields down');
    };
    const m = mountPanel();
    await flushPromises();
    expect(String(unwrapRef(asSetup(m).bannerError) || '')).toContain('fields down');
    m.unmount();
  });

  test('soft loadFields preserves selection and skips loading overlay', async () => {
    const m = mountPanel({ defaultFields: ['Name', 'Email'] });
    await flushPromises();
    const s = asSetup(m);
    s.applyFieldPaths?.(['Name', 'Email']);
    let describeCalls = 0;
    hub.describeFields = async () => {
      describeCalls += 1;
      return {
        fields: [
          { path: 'Name', label: 'Name' },
          { path: 'Email', label: 'Email' },
          { path: 'ExternalId', label: 'External Id' },
        ],
      };
    };
    const pending = s.loadFields?.({ soft: true, preserveSelection: true });
    expect(unwrapRef(s.fieldsLoading)).toBe(false);
    await pending;
    await flushPromises();
    expect(describeCalls).toBe(1);
    expect(unwrapRef(s.fieldsLoading)).toBe(false);
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Name', 'Email']);
    expect((unwrapRef(s.fieldTree) as Array<{ path: string }>).some(n => n.path === 'ExternalId')).toBe(
      true,
    );
    m.unmount();
  });

  test('import-compatible soft reload drops paths that left the catalog', async () => {
    const m = mountPanel({ defaultFields: ['Username', 'FullName', 'CreatedAt'] });
    await flushPromises();
    const s = asSetup(m);
    s.applyFieldPaths?.(['Username', 'FullName', 'CreatedAt', 'Email']);
    const store = unwrapRef(s.templateSaveFormStore) as {
      setField: (n: string, v: unknown) => void;
    } | null;
    store?.setField('ImportCompatible', true);
    hub.describeFields = async () => ({
      fields: [
        { path: 'Username', label: 'Username' },
        { path: 'Email', label: 'Email' },
        { path: 'Phone', label: 'Phone' },
      ],
    });
    await s.loadFields?.({ soft: true, preserveSelection: true });
    await flushPromises();
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Username', 'Email']);
    expect(unwrapRef(s.fieldsLoading)).toBe(false);
    m.unmount();
  });

  test('disabling import-compatible re-adds only auto-pruned paths', async () => {
    const m = mountPanel({ defaultFields: ['Username', 'FullName', 'CreatedAt'] });
    await flushPromises();
    const s = asSetup(m);
    const before = ['Username', 'FullName', 'CreatedAt', 'Email'];
    s.applyFieldPaths?.(before);
    const store = unwrapRef(s.templateSaveFormStore) as {
      setField: (n: string, v: unknown) => void;
    } | null;
    store?.setField('ImportCompatible', true);
    hub.describeFields = async () => ({
      fields: [
        { path: 'Username', label: 'Username' },
        { path: 'Email', label: 'Email' },
        { path: 'Phone', label: 'Phone' },
      ],
    });
    await s.loadFields?.({ soft: true, preserveSelection: true });
    await flushPromises();
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Username', 'Email']);
    // User adds Phone and removes Email while import-compatible is on.
    s.applyFieldPaths?.(['Username', 'Phone']);
    const autoRemoved = ['FullName', 'CreatedAt'];
    const merged = ['Username', 'Phone', ...autoRemoved];
    store?.setField('ImportCompatible', false);
    hub.describeFields = async () => ({
      fields: [
        { path: 'Username', label: 'Username' },
        { path: 'FullName', label: 'Full Name' },
        { path: 'CreatedAt', label: 'Created At' },
        { path: 'Email', label: 'Email' },
        { path: 'Phone', label: 'Phone' },
      ],
    });
    await s.loadFields?.({ soft: true, preserveSelection: true, restoreSelection: merged });
    await flushPromises();
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Username', 'Phone', 'FullName', 'CreatedAt']);
    m.unmount();
  });

  test('defaultFields watcher fills empty selection after open', async () => {
    const m = mountApp(ExportPanel as any, {
      props: {
        model: 'partner.Partner',
        companyId: 'c1',
        modelValue: true,
        defaultFields: [],
      },
      reactiveProps: true,
    });
    await flushPromises();
    const store = unwrapRef(asSetup(m).templateSaveFormStore) as { setField: (n: string, v: unknown) => void; getField: (n: string) => unknown } | null;
    store?.setField('FieldPaths', []);
    (m.props as { defaultFields: string[] }).defaultFields = ['Late', 'Column'];
    await flushPromises();
    expect(unwrapRef(asSetup(m).selectedFieldPaths)).toEqual(['Late', 'Column']);
    m.unmount();
  });

  test('applyFieldPaths replaces selected paths', async () => {
    const m = mountPanel({ defaultFields: ['Email'] });
    await flushPromises();
    const s = asSetup(m);
    s.applyFieldPaths?.(['Applied', 'Name']);
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Applied', 'Name']);
    m.unmount();
  });

  test('commitExport sets banner when run throws', async () => {
    hub.run = async () => {
      throw new Error('run exploded');
    };
    const m = mountPanel();
    await flushPromises();
    await asSetup(m).commitExport?.();
    await flushPromises();
    expect(String(unwrapRef(asSetup(m).bannerError) || '')).toContain('run exploded');
    m.unmount();
  });

  test('loadFieldChildren surfaces describe errors on banner', async () => {
    const m = mountPanel();
    await flushPromises();
    hub.describeFields = async () => {
      throw new Error('children down');
    };
    await asSetup(m).loadFieldChildren?.({ path: 'Parent' });
    await flushPromises();
    expect(String(unwrapRef(asSetup(m).bannerError) || '')).toContain('children down');
    m.unmount();
  });

  test('describeFields maps nested children on initial load', async () => {
    hub.describeFields = async () => ({
      fields: [
        {
          path: 'Parent',
          label: 'Parent',
          expandable: true,
          children: [{ path: 'Parent/Code', label: 'Parent / Code', expandable: false }],
        },
      ],
    });
    const m = mountPanel();
    await flushPromises();
    const tree = unwrapRef(asSetup(m).fieldTree) as Array<{ path: string; children?: unknown[] }>;
    expect(tree?.[0]?.children?.length).toBe(1);
    m.unmount();
  });

  test('defaultFields watcher ignores empty arrays', async () => {
    const m = mountPanel({ defaultFields: ['Name'] });
    await flushPromises();
    const before = [...(unwrapRef(asSetup(m).selectedFieldPaths) || [])];
    (m.props as { defaultFields: string[] }).defaultFields = [];
    await flushPromises();
    expect(unwrapRef(asSetup(m).selectedFieldPaths)).toEqual(before);
    m.unmount();
  });

  test('refreshFieldTitles keeps trimmed FieldsGet strings', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    const restore = installFieldsGetStore(() => ({
      metadata: { fields: { Name: {}, Space: {}, Missing: {} } },
      ensureFieldsGet: async () => ({}),
      getFieldsGetTranslatedString(name: string) {
        if (name === 'Name') return '  名称  ';
        if (name === 'Space') return ' \t ';
        return undefined;
      },
    }));
    try {
      await s.refreshFieldTitles();
      expect(unwrapRef(s.fieldTitleByName)).toEqual({ Name: '名称' });
      await s.loadFields();
      await flushPromises();
      const tree = unwrapRef(s.fieldTree) as Array<{ path: string; label: string }>;
      expect(tree.find(node => node.path === 'Name')?.label).toBe('名称 (Name)');
    } finally {
      restore();
      m.unmount();
    }
  });

  test('loadFields returns when the session ends during title refresh', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    const before = (unwrapRef(s.fieldTree) as Array<{ path: string }>).map(node => node.path);
    let calls = 0;
    hub.describeFields = async () => {
      calls += 1;
      return { fields: [{ path: 'ShouldNotApply', label: 'ShouldNotApply' }] };
    };
    const restore = installFieldsGetStore(() => ({
      metadata: { fields: { Name: {} } },
      ensureFieldsGet: async () => {
        s.invalidateSession();
      },
      getFieldsGetTranslatedString() {
        return '名称';
      },
    }));
    try {
      await s.loadFields();
      await flushPromises();
      expect(calls).toBe(0);
      expect((unwrapRef(s.fieldTree) as Array<{ path: string }>).map(node => node.path)).toEqual(before);
    } finally {
      restore();
      m.unmount();
    }
  });

  test('import-compatible toggle records pruned paths and restores only those', async () => {
    const m = mountPanel({ defaultFields: ['Username', 'FullName'] });
    await flushPromises();
    const s = asSetup(m);
    s.applyFieldPaths(['Username', 'FullName', 'CreatedAt']);
    hub.describeFields = async () => ({
      fields: [{ path: 'Username', label: 'Username' }],
    });
    const store = unwrapRef(s.templateSaveFormStore) as {
      setField: (name: string, value: unknown) => void;
    };
    store.setField('ImportCompatible', true);
    await flushPromises();
    await flushPromises();
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Username']);
    expect(unwrapRef(s.importCompatibleAutoRemoved)).toEqual(['FullName', 'CreatedAt']);

    store.setField('ImportCompatible', false);
    await flushPromises();
    await flushPromises();
    expect(unwrapRef(s.selectedFieldPaths)).toEqual(['Username', 'FullName', 'CreatedAt']);
    expect(unwrapRef(s.importCompatibleAutoRemoved)).toBeNull();
    m.unmount();
  });
});