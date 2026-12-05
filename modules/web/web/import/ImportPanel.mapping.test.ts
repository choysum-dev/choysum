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

function mountPanel(extra: Record<string, unknown> = {}) {
  return mountApp(ImportPanel as any, {
    props: {
      model: 'partner.Partner',
      companyId: 'c1',
      modelValue: true,
      ...extra,
    },
  });
}

describe('ImportPanel review mapping', () => {
  test('buildInitialMapping identities known paths and ignores unknown', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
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
      await flushPromises();
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('buildInitialMapping maps catalogDefaults even when absent from field tree', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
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
      await flushPromises();
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('onReviewMappingChange clears preview and asks to re-validate', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'headers', ['Name', 'Extra']);
      writeSetup(s, 'columnMappingState', { Name: 'Name', Extra: '' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 } });
      writeSetup(s, 'sourceRef', 'src-1');

      s.onReviewMappingChange({ Name: 'Name', Extra: 'Name' });
      expect(unwrapRef(s.previewReport)).toBeNull();
      expect(unwrapRef(s.mappingNeedsRevalidate)).toBe(true);
      expect(String(unwrapRef(s.footerHint) || '')).toMatch(/Mapping changed|映射已更改/);
      expect(unwrapRef(s.columnMappingState)).toEqual({ Name: 'Name', Extra: 'Name' });

      s.onReviewMappingChange({ Name: 'Name', Extra: '' });
      expect(unwrapRef(s.columnMappingState)).toEqual({ Name: 'Name', Extra: '' });
      expect(unwrapRef(s.hasMappedColumn)).toBe(true);

      writeSetup(s, 'previewReport', { stats: { ok: 4, error: 0, total: 4 }, messages: [] });
      s.onReviewMappingChange({ Name: 'Name', Extra: '' });
      expect((unwrapRef(s.previewReport) as { stats?: { ok?: number } } | null)?.stats?.ok).toBe(4);
      expect(s.mappingsEqual({ Name: 'Name' }, { Name: 'Name' })).toBe(true);
      expect(s.mappingsEqual({ Name: 'Name' }, { Name: 'Code' })).toBe(false);
      expect(s.mappingsEqual({ Name: 'Name' }, { Name: 'Name', Extra: '' })).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('runValidate ignores stale preview after mapping changes mid-flight', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    const gate: { release?: () => void } = {};
    hub.preview = () =>
      new Promise(resolve => {
        gate.release = () => {
          resolve({ report: { stats: { ok: 9, error: 0, total: 9 }, messages: [] } });
        };
      });
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'headers', ['Name', 'Extra']);
      writeSetup(s, 'columnMappingState', { Name: 'Name', Extra: '' });
      const validating = s.runValidate();
      await flushPromises();
      s.onReviewMappingChange({ Name: 'Name', Extra: 'Name' });
      expect(unwrapRef(s.previewReport)).toBeNull();
      expect(unwrapRef(s.canImport)).toBe(false);
      gate.release?.();
      await validating;
      await flushPromises();
      expect(unwrapRef(s.previewReport)).toBeNull();
      expect(unwrapRef(s.canImport)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadSelectedCsv peeks sample rows; Validate then Import toasts and closes', async () => {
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
    const { ChoyMessage } = await import('@/web/web/composables/useChoyMessage');
    const origSuccess = ChoyMessage.success;
    const successCalls: string[] = [];
    ChoyMessage.success = ((msg: string) => {
      successCalls.push(String(msg));
    }) as typeof ChoyMessage.success;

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
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(unwrapRef(s.sourceRef)).toBe('src-1');
      expect(unwrapRef(s.headers)).toEqual(['Name', 'Email', 'Extra']);
      expect(unwrapRef(s.columnMappingState)).toEqual({
        Name: 'Name',
        Email: 'Email',
        Extra: '',
      });
      expect((unwrapRef(s.sampleRows) || []).length).toBeGreaterThan(0);
      expect((unwrapRef(s.headers) || []).length).toBeGreaterThan(0);
      expect(unwrapRef(s.hasMappedColumn)).toBe(true);
      expect(unwrapRef(s.canImport)).toBe(false);
      expect(unwrapRef(s.canValidate)).toBe(true);
      expect(String(unwrapRef(s.footerHint) || '')).toMatch(/Validate before|校验通过后/);
      expect(String(unwrapRef(s.validateActionLabel) || '')).toMatch(/Validate|校验/);
      expect(unwrapRef(s.validateActionVariant)).toBe('default');
      expect(unwrapRef(s.importActionVariant)).toBe('outline');

      await s.runValidate();
      await flushPromises();
      expect(unwrapRef(s.canImport)).toBe(true);
      expect(unwrapRef(s.footerHint)).toBe('');
      expect(String(unwrapRef(s.validateActionLabel) || '')).toMatch(/Re-validate|重新校验/);
      expect(unwrapRef(s.validateActionVariant)).toBe('outline');
      expect(unwrapRef(s.importActionVariant)).toBe('default');

      await s.commitImport();
      await flushPromises();
      expect(successCalls.length).toBe(1);
      expect(successCalls[0]).toContain('1');
      expect(unwrapRef(s.visible)).toBe(false);
      m.unmount();
    } finally {
      ChoyMessage.success = origSuccess;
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
      expect(unwrapRef(s.hasMappedColumn)).toBe(false);
      expect(unwrapRef(s.canImport)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('clearUploadFile resets mapping headers and sample rows', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'headers', ['Name', 'Email']);
      writeSetup(s, 'sampleRows', [['a', 'b']]);
      writeSetup(s, 'columnMappingState', { Name: 'Name', Email: 'Email' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 } });
      s.clearUploadFile();
      expect(unwrapRef(s.sourceRef)).toBe('');
      expect(unwrapRef(s.headers)).toEqual([]);
      expect(unwrapRef(s.sampleRows)).toEqual([]);
      expect(unwrapRef(s.columnMappingState)).toEqual({});
      expect(unwrapRef(s.previewReport)).toBeNull();
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('buildInitialMapping honors columnMapping and identity-falls back when the catalog is empty', async () => {
    const restoreHub = stubImportHub();
    try {
      const mapped = mountPanel({ columnMapping: { Extra: ' Name ', Ghost: '   ' } });
      await flushPromises();
      const mappedState = mapped.setupState() as PanelSetup;
      writeSetup(mappedState, 'catalogFields', [{ path: 'Name', label: 'Name' }]);
      writeSetup(mappedState, 'catalogDefaults', ['', '  ']);
      expect(mappedState.buildInitialMapping(['Extra', 'Ghost', 'Name', 'Other'])).toEqual({
        Extra: 'Name',
        Ghost: '',
        Name: 'Name',
        Other: '',
      });
      mapped.unmount();

      const empty = mountPanel();
      await flushPromises();
      const emptyState = empty.setupState() as PanelSetup;
      writeSetup(emptyState, 'catalogFields', []);
      writeSetup(emptyState, 'catalogDefaults', ['', '   ']);
      expect(emptyState.buildInitialMapping(['Foo', 'ExternalId'])).toEqual({
        Foo: 'Foo',
        ExternalId: 'ExternalId',
      });
      empty.unmount();
    } finally {
      restoreHub();
    }
  });

  test('expands preview messages and summarizes validation failures', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountPanel();
      await flushPromises();
      const s = m.setupState() as PanelSetup;
      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'headers', ['Name']);
      writeSetup(s, 'columnMappingState', { Name: 'Name' });
      writeSetup(s, 'previewReport', {
        stats: { ok: 1, error: 2, total: 3 },
        messages: [],
      });
      await flushPromises();
      writeSetup(s, 'previewMessagesExpanded', true);
      s.togglePreviewMessages();
      expect(unwrapRef(s.previewMessagesExpanded)).toBe(true);
      expect(String(unwrapRef(s.validateSummary))).toMatch(/failed|失败/);
      expect(String(unwrapRef(s.validateSummaryToneClass))).toContain('error');
      expect(String(s.formatPreviewMessageRow('   '))).toMatch(/Row|行/);
      expect(String(s.formatPreviewMessageRow(2))).toMatch(/Row|行/);

      writeSetup(s, 'previewReport', {
        stats: { ok: 1, error: 2, total: 3 },
        messages: [
          { row: 2, field: ' Name ', text: ' bad ', code: ' E1 ' },
          { row: '  ', field: '', text: '', code: '' },
        ],
      });
      await flushPromises();
      s.togglePreviewMessages();
      expect(unwrapRef(s.previewMessagesExpanded)).toBe(true);
      await flushPromises();
      const list = document.body.querySelector('[data-testid="import-panel-preview-messages"]');
      expect(list).not.toBeNull();
      expect(String(list?.textContent || '')).toMatch(/Row|行/);
      s.togglePreviewMessages();
      expect(unwrapRef(s.previewMessagesExpanded)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });
});
