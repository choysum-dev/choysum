// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { CreateWebClient } from '@/core/web/rpc/client_factory';
import { ImportHub } from '@/core/web/import/pb/import_pb';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ImportPanel from './ImportPanel.vue';

function unwrapRef<T>(v: T | { value: T } | undefined | null): T | undefined {
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  if ('value' in (v as object)) return (v as { value: T }).value;
  return v as T;
}

function stubImportHub() {
  const hub = CreateWebClient(ImportHub)() as any;
  const originals = { run: hub.run, preview: hub.preview, describeImportFields: hub.describeImportFields };
  hub.describeImportFields = async () => ({ fields: [{ path: 'Name', label: 'Name' }], defaultFields: ['Name'] });
  hub.preview = async () => ({ report: { stats: { ok: 1, error: 0, total: 1 }, messages: [] } });
  hub.run = async () => ({ report: { stats: { ok: 1, error: 0, total: 1 }, messages: [] } });
  return () => {
    hub.run = originals.run;
    hub.preview = originals.preview;
    hub.describeImportFields = originals.describeImportFields;
  };
}

function mountImport(extra: Record<string, unknown> = {}) {
  return mountApp(ImportPanel as any, {
    props: {
      model: 'partner.Partner',
      companyId: 'c1',
      modelValue: false,
      ...extra,
    },
    reactiveProps: true,
  });
}

describe('ImportPanel upload FormView shell', () => {
  test('preparePanelOpen builds upload form when dialog opens', async () => {
    const m = mountImport();
    await flushPromises();
    expect(unwrapRef(m.setupState().uploadFormStore)).toBeNull();

    (m.props as { modelValue: boolean }).modelValue = true;
    await flushPromises();
    expect(unwrapRef(m.setupState().uploadFormStore)).toBeTruthy();
    m.unmount();
  });

  test('commitImport surfaces stripped transport errors on banner', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.run = async () => {
      throw new Error('[invalid_argument] commit broke');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        sourceRef: { value: string } | string;
        commitImport: () => Promise<void>;
        importError: { value: string } | string;
        step: { value: number } | number;
      };
      const refTarget = s.sourceRef;
      if (refTarget && typeof refTarget === 'object' && 'value' in refTarget) {
        refTarget.value = 'doc-ref';
      } else {
        (s as { sourceRef: string }).sourceRef = 'doc-ref';
      }
      await s.commitImport();
      await flushPromises();
      const importErr = unwrapRef((s as any).importError) as string | undefined;
      expect(String(importErr || '')).toContain('commit broke');
      expect(String(importErr || '')).not.toContain('[invalid_argument]');
      expect(Number(unwrapRef((s as any).step))).toBe(2);
      m.unmount();
    } finally {
      restoreHub();
    }
  });
});