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

function asSetup(m: ReturnType<typeof mountPanel>) {
  return m.setupState() as Record<string, unknown>;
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
});