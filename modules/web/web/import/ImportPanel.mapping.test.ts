// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { CreateWebClient } from '@/core/web/rpc/client_factory';
import { ImportHub } from '@/core/web/import/pb/import_pb';
import { replaceStoreFactory } from '@/core/web/stores/registry';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import ImportPanel from './ImportPanel.vue';

type PanelSetup = Record<string, any>;

function unwrapRef<T>(v: T | { value: T } | null | undefined): T | undefined {
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  if ('value' in (v as object)) return (v as { value: T }).value;
  return v as T;
}

function writeSetup(s: PanelSetup, key: string, next: unknown): void {
  const cur = s[key];
  if (cur && typeof cur === 'object' && 'value' in cur && !Array.isArray(cur)) {
    cur.value = next;
    return;
  }
  s[key] = next;
}

function ensureFilePolyfill(): void {
  const g = globalThis as any;
  if (typeof g.Blob !== 'function') {
    g.Blob = class Blob {
      parts: unknown[];
      type: string;
      size: number;
      constructor(parts: unknown[] = [], opts?: { type?: string }) {
        this.parts = parts;
        this.type = opts?.type || '';
        this.size = parts.reduce((n: number, p) => n + String(p ?? '').length, 0);
      }
      async arrayBuffer(): Promise<ArrayBuffer> {
        const text = this.parts.map(p => String(p ?? '')).join('');
        const bytes = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
        return bytes.buffer;
      }
      async text(): Promise<string> {
        return this.parts.map(p => String(p ?? '')).join('');
      }
    };
  } else if (typeof g.Blob.prototype.text !== 'function') {
    g.Blob.prototype.text = async function text(this: { arrayBuffer?: () => Promise<ArrayBuffer>; parts?: unknown[] }) {
      if (typeof this.arrayBuffer === 'function') {
        const buf = await this.arrayBuffer();
        return new TextDecoder('utf-8').decode(buf);
      }
      return (this.parts || []).map((p: unknown) => String(p ?? '')).join('');
    };
  }
  if (typeof g.File !== 'function') {
    g.File = class File extends g.Blob {
      name: string;
      constructor(parts: unknown[], name: string, opts?: { type?: string }) {
        super(parts, opts);
        this.name = name || '';
      }
    };
  }
}

function stubImportHub() {
  const hub = CreateWebClient(ImportHub)() as any;
  const originals = {
    describeImportFields: hub.describeImportFields,
    parseHeaders: hub.parseHeaders,
    preview: hub.preview,
    run: hub.run,
  };
  hub.describeImportFields = async () => ({
    fields: [
      { path: 'Name', label: 'Name' },
      { path: 'Email', label: 'Email' },
      { path: 'DefaultCurrencyId/Code', label: 'Currency Code' },
    ],
    defaultFields: ['Name'],
  });
  hub.parseHeaders = async () => ({ headers: ['Name', 'Email', 'Extra'] });
  hub.preview = async () => ({
    report: { stats: { ok: 1, error: 0, total: 1 }, messages: [] },
  });
  hub.run = async () => ({
    report: { stats: { ok: 1, error: 0, total: 1 }, messages: [] },
  });
  return () => {
    hub.describeImportFields = originals.describeImportFields;
    hub.parseHeaders = originals.parseHeaders;
    hub.preview = originals.preview;
    hub.run = originals.run;
  };
}

function mountPanel() {
  return mountApp(ImportPanel as any, {
    props: {
      model: 'partner.Partner',
      companyId: 'c1',
      modelValue: true,
    },
  });
}

describe('ImportPanel review mapping', () => {
  test('buildInitialMapping identities known paths and ignores unknown', () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'catalogFields', [
        { path: 'Name', label: 'Name' },
        { path: 'DefaultCurrencyId/Code', label: 'Currency' },
      ]);
      writeSetup(s, 'catalogDefaults', []);
      const mapping = s.buildInitialMapping(['Name', 'DefaultCurrencyId/Code', 'Extra']);
      expect(mapping).toEqual({
        Name: 'Name',
        'DefaultCurrencyId/Code': 'DefaultCurrencyId/Code',
        Extra: '',
      });
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('buildInitialMapping maps catalogDefaults even when absent from field tree', () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'catalogFields', [{ path: 'Username', label: 'Username' }]);
      writeSetup(s, 'catalogDefaults', ['Username', 'Email', 'Phone', 'CompanyId']);
      const mapping = s.buildInitialMapping([
        'Avatar',
        'Username',
        'CompanyId',
        'Email',
        'Phone',
        'FullName',
        'CreatedAt',
      ]);
      expect(mapping).toEqual({
        Avatar: '',
        Username: 'Username',
        CompanyId: 'CompanyId',
        Email: 'Email',
        Phone: 'Phone',
        FullName: '',
        CreatedAt: '',
      });
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('goBackToUpload keeps file and source while returning to upload step', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      expect(typeof s.goBackToUpload).toBe('function');
      writeSetup(s, 'step', 1);
      writeSetup(s, 'sourceRef', 'src-kept');
      writeSetup(s, 'headers', ['Username']);
      writeSetup(s, 'columnMappingState', { Username: 'Username' });
      writeSetup(s, 'selectedFile', { name: 'user.csv' } as any);
      s.goBackToUpload();
      expect(Number(unwrapRef(s.step))).toBe(0);
      expect(unwrapRef(s.sourceRef)).toBe('src-kept');
      expect(unwrapRef(s.headers)).toEqual(['Username']);
      expect((unwrapRef(s.selectedFile) as { name?: string } | null)?.name).toBe('user.csv');
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('onReviewMappingChange clears preview and tracks ignored warning', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'headers', ['Name', 'Extra']);
      writeSetup(s, 'columnMappingState', { Name: 'Name', Extra: '' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 } });
      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'step', 1);

      s.onReviewMappingChange({ Name: 'Name', Extra: 'Name' });
      expect(unwrapRef(s.previewReport)).toBeNull();
      expect(unwrapRef(s.columnMappingState)).toEqual({ Name: 'Name', Extra: 'Name' });

      s.onReviewMappingChange({ Name: 'Name', Extra: '' });
      expect(unwrapRef(s.columnMappingState)).toEqual({ Name: 'Name', Extra: '' });
      expect(unwrapRef(s.hasMappedColumn)).toBe(true);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('onFooterCancel closes via defineModel', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      await s.onFooterCancel();
      expect(s.visible === false || s.modelValue === false).toBe(true);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadAndPreview peeks sample rows and maps export-style headers', async () => {
    ensureFilePolyfill();
    const restoreHub = stubImportHub();
    const prepare = fnRecorder(async () => ({
      uploadId: 'up-1',
      uploadTarget: { method: 'PUT', url: 'https://example.com/u', headers: {} },
    }));
    const finalize = fnRecorder(async () => ({ AttachmentContentId: 'src-1' }));
    const restoreAttach = replaceStoreFactory('document.AttachmentContent', () => ({
      PrepareUpload: prepare,
      FinalizeUpload: finalize,
    }));
    const origFetch = globalThis.fetch;
    globalThis.fetch = fnRecorder(async () => ({ ok: true, status: 200 })) as any;

    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      const file = new (globalThis as any).File(
        ['Name,Email,Extra\nAcme,a@x,note\n'],
        'rows.csv',
        { type: 'text/csv' },
      );
      s.applySelectedUploadFile({ raw: file, name: 'rows.csv' });
      await s.uploadAndPreview();
      await flushPromises();
      expect(unwrapRef(s.sourceRef)).toBe('src-1');
      expect(unwrapRef(s.headers)).toEqual(['Name', 'Email', 'Extra']);
      expect(unwrapRef(s.columnMappingState)).toEqual({
        Name: 'Name',
        Email: 'Email',
        Extra: '',
      });
      expect((unwrapRef(s.sampleRows) || []).length).toBeGreaterThan(0);
      expect(Number(unwrapRef(s.step))).toBe(1);
      expect(unwrapRef(s.hasMappedColumn)).toBe(true);

      await s.commitImport();
      await flushPromises();
      expect(unwrapRef(s.importDone)).toBe(true);
      m.unmount();
    } finally {
      globalThis.fetch = origFetch;
      restoreAttach();
      restoreHub();
    }
  });

  test('all ignored columns disable Import', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'headers', ['Extra']);
      writeSetup(s, 'columnMappingState', { Extra: '' });
      writeSetup(s, 'previewReport', { stats: { ok: 0, error: 0, total: 0 } });
      writeSetup(s, 'step', 1);
      expect(unwrapRef(s.hasMappedColumn)).toBe(false);
      expect(unwrapRef(s.canImport)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });
});
