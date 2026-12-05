// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { CreateWebClient } from '@/core/web/rpc/client_factory';
import { ImportHub } from '@/core/web/import/pb/import_pb';
import { replaceStoreFactory } from '@/core/web/stores/registry';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import ImportPanel from './ImportPanel.vue';

function unwrapRef<T>(v: T | { value: T } | undefined | null): T | undefined {
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  if ('value' in (v as object)) return (v as { value: T }).value;
  return v as T;
}

function writeSetup(s: Record<string, any>, key: string, next: unknown): void {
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
    g.Blob.prototype.text = async function text(this: {
      arrayBuffer?: () => Promise<ArrayBuffer>;
      parts?: unknown[];
    }) {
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

function installFieldsGetStore(
  factory: (model: string, opts?: unknown) => unknown,
): () => void {
  const g = globalThis as any;
  const prev = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = factory;
  return () => {
    if (prev === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = prev;
  };
}

function useFakeDOMException(): () => void {
  const g = globalThis as any;
  const prev = g.DOMException;
  class FakeDOMException extends Error {
    constructor(message?: string, name?: string) {
      super(message);
      this.name = name || 'Error';
    }
  }
  g.DOMException = FakeDOMException;
  return () => {
    if (prev === undefined) delete g.DOMException;
    else g.DOMException = prev;
  };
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
    const restoreHub = stubImportHub();
    try {
      const m = mountImport();
      await flushPromises();
      expect(unwrapRef(m.setupState().uploadFormStore)).toBeNull();

      (m.props as { modelValue: boolean }).modelValue = true;
      await flushPromises();
      expect(unwrapRef(m.setupState().uploadFormStore)).toBeTruthy();
      m.unmount();
    } finally {
      restoreHub();
    }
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
      const s = m.setupState() as Record<string, any>;
      writeSetup(s, 'sourceRef', 'doc-ref');
      writeSetup(s, 'headers', ['Name']);
      writeSetup(s, 'columnMappingState', { Name: 'Name' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 }, messages: [] });
      await s.commitImport();
      await flushPromises();
      const importErr = unwrapRef(s.importError) as string | undefined;
      expect(String(importErr || '')).toContain('commit broke');
      expect(String(importErr || '')).not.toContain('[invalid_argument]');
      expect(unwrapRef(s.visible)).toBe(true);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('loadCatalog sets catalogError when describe fails', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.describeImportFields = async () => {
      throw new Error('[permission_denied] catalog blocked');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        loadCatalog: () => Promise<void>;
        catalogError: { value: string } | string;
      };
      await s.loadCatalog();
      await flushPromises();
      const err = String(unwrapRef((s as any).catalogError) || '');
      expect(err).toContain('catalog blocked');
      expect(err).not.toContain('[permission_denied]');
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadSelectedCsv reuses existingObjectId without uploading a file', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    const parseHeaders = async () => ({ headers: ['Name'] });
    hub.parseHeaders = parseHeaders;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        rebuildUploadFormStore: (v: unknown) => void;
        uploadSelectedCsv: () => Promise<void>;
        sourceRef: { value: string } | string;
        headers: { value: string[] } | string[];
      };
      s.rebuildUploadFormStore({
        kind: 'set',
        attachmentObjectId: 'existing-att',
        fileName: 'rows.csv',
      });
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(String(unwrapRef((s as any).sourceRef))).toBe('existing-att');
      expect(unwrapRef((s as any).headers)).toEqual(['Name']);
      expect(unwrapRef((s as any).previewReport)).toBeNull();
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('runValidate surfaces preview transport errors on banner', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.preview = async () => {
      throw new Error('[invalid_argument] preview failed');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        runValidate: () => Promise<void>;
        importError: { value: string } | string;
        visible: { value: boolean } | boolean;
      };
      writeSetup(s as any, 'sourceRef', 'doc-preview-err');
      writeSetup(s as any, 'headers', ['Name']);
      writeSetup(s as any, 'columnMappingState', { Name: 'Name' });
      await s.runValidate();
      await flushPromises();
      const importErr = String(unwrapRef((s as any).importError) || '');
      expect(importErr).toContain('preview failed');
      expect(importErr).not.toContain('[invalid_argument]');
      expect(unwrapRef((s as any).visible)).toBe(true);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadSelectedCsv returns when sourceRef is cleared during catalog load', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    let clearSourceRef: (() => void) | null = null;
    hub.describeImportFields = async () => {
      clearSourceRef?.();
      return { fields: [{ path: 'Name', label: 'Name' }], defaultFields: ['Name'] };
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        sourceRef: { value: string } | string;
        catalogFields: { value: unknown[] } | unknown[];
        uploadSelectedCsv: () => Promise<void>;
        busy: { value: boolean } | boolean;
        headers: { value: string[] } | string[];
      };
      // Force catalog reload path inside uploadSelectedCsv.
      writeSetup(s as any, 'catalogFields', []);
      const refTarget = s.sourceRef;
      const assignSourceRef = (value: string) => {
        if (refTarget && typeof refTarget === 'object' && 'value' in refTarget) {
          refTarget.value = value;
        } else {
          (s as { sourceRef: string }).sourceRef = value;
        }
      };
      assignSourceRef('stale-ref');
      clearSourceRef = () => assignSourceRef('');
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(unwrapRef((s as any).busy)).toBe(false);
      expect(unwrapRef((s as any).headers) || []).toEqual([]);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('clearUploadFile while busy invalidates session and clears busy flag', async () => {
    ensureFilePolyfill();
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.run = () => new Promise(() => {});
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      s.rebuildUploadFormStore(null);
      s.applySelectedUploadFile({
        raw: new (globalThis as any).File(['h\n'], 'busy.csv'),
        name: 'busy.csv',
      });
      writeSetup(s, 'sourceRef', 'doc-busy');
      writeSetup(s, 'headers', ['Name']);
      writeSetup(s, 'columnMappingState', { Name: 'Name' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 }, messages: [] });
      void s.commitImport();
      await flushPromises();
      expect(unwrapRef(s.busy)).toBe(true);
      s.clearUploadFile();
      expect(unwrapRef(s.busy)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('onUploadFormChange clears busy when file changes during preview', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        busy: { value: boolean } | boolean;
        onUploadFormChange: () => void;
        uploadFormViewRef: { value: { getFormData: () => Record<string, unknown> } | null };
        rebuildUploadFormStore: (v: unknown) => void;
      };
      const busyRef = (s as any).busy;
      if (busyRef && typeof busyRef === 'object' && 'value' in busyRef) busyRef.value = true;
      s.rebuildUploadFormStore(null);
      const file = new File(['h\n'], 'busy.csv');
      if (s.uploadFormViewRef && 'value' in s.uploadFormViewRef) {
        s.uploadFormViewRef.value = {
          getFormData: () => ({ ImportFile: { kind: 'set', file, fileName: 'busy.csv' } }),
        };
      }
      s.onUploadFormChange();
      expect(unwrapRef((s as any).busy)).toBe(false);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('refreshFieldTitles ignores models without a dot and stores trimmed FieldsGet titles', async () => {
    const restoreHub = stubImportHub();
    try {
      const plain = mountImport({ modelValue: true, model: 'Partner' });
      await flushPromises();
      const plainState = plain.setupState() as Record<string, any>;
      expect(unwrapRef(plainState.fieldTitleByName)).toEqual({});
      await plainState.refreshFieldTitles();
      expect(unwrapRef(plainState.fieldTitleByName)).toEqual({});
      (plain.props as { model: string }).model = '';
      await plainState.refreshFieldTitles();
      expect(unwrapRef(plainState.fieldTitleByName)).toEqual({});
      plain.unmount();

      const restoreStore = installFieldsGetStore(() => ({
        metadata: { fields: { Name: {}, Space: {}, Missing: {} } },
        ensureFieldsGet: async () => ({}),
        getFieldsGetTranslatedString(name: string) {
          if (name === 'Name') return '  名称  ';
          if (name === 'Space') return '   ';
          return undefined;
        },
      }));
      try {
        const m = mountImport({ modelValue: true });
        await flushPromises();
        const s = m.setupState() as Record<string, any>;
        await s.refreshFieldTitles();
        expect(unwrapRef(s.fieldTitleByName)).toEqual({ Name: '名称' });
        const options = unwrapRef(s.catalogOptions) as Array<{ value: string; label: string }>;
        expect(options.find(o => o.value === 'Name')?.label).toBe('名称 (Name)');
        m.unmount();
      } finally {
        restoreStore();
      }
    } finally {
      restoreHub();
    }
  });

  test('expandCatalogLookups attaches children and keeps the parent when lookup fails', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.describeImportFields = async (req: { parentPath?: string }) => {
      const parent = String(req?.parentPath || '');
      if (!parent) {
        return {
          fields: [
            { path: 'Name', label: 'Name' },
            { path: 'CompanyId', label: 'Company', expandable: true },
            { path: 'EmptyId', label: 'Empty', expandable: true },
          ],
          defaultFields: ['Name'],
        };
      }
      if (parent === 'CompanyId') {
        return { fields: [{ path: 'CompanyId/Code', label: 'Company / Code' }] };
      }
      if (parent === 'EmptyId') return {};
      throw new Error(`unexpected parent ${parent}`);
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      await s.loadCatalog();
      await flushPromises();
      const fields = unwrapRef(s.catalogFields) as Array<{ path?: string; children?: Array<{ path?: string }> }>;
      const company = fields.find(node => node.path === 'CompanyId');
      expect(company?.children?.[0]?.path).toBe('CompanyId/Code');
      expect(fields.find(node => node.path === 'EmptyId')?.children).toEqual([]);
      expect(String(unwrapRef(s.catalogError) || '')).toBe('');
      m.unmount();
    } finally {
      restoreHub();
    }

    const restoreFail = stubImportHub();
    hub.describeImportFields = async (req: { parentPath?: string }) => {
      const parent = String(req?.parentPath || '');
      if (!parent) {
        return {
          fields: [{ path: 'CompanyId', label: 'Company', expandable: true }],
          defaultFields: [],
        };
      }
      throw new Error('lookup down');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      await s.loadCatalog();
      await flushPromises();
      const fields = unwrapRef(s.catalogFields) as Array<{ path?: string; children?: unknown }>;
      expect(fields.find(node => node.path === 'CompanyId')?.children).toBeUndefined();
      expect(String(unwrapRef(s.catalogError) || '')).toBe('');
      m.unmount();
    } finally {
      restoreFail();
    }
  });

  test('expandCatalogLookups rethrows abort and loadCatalog leaves the banner clear', async () => {
    const restoreHub = stubImportHub();
    const restoreDOM = useFakeDOMException();
    const hub = CreateWebClient(ImportHub)() as any;
    const DOMExceptionCtor = (globalThis as any).DOMException as new (message?: string, name?: string) => Error;
    hub.describeImportFields = async (req: { parentPath?: string }) => {
      const parent = String(req?.parentPath || '');
      if (!parent) {
        return {
          fields: [{ path: 'CompanyId', label: 'Company', expandable: true }],
          defaultFields: [],
        };
      }
      throw new DOMExceptionCtor('aborted', 'AbortError');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      await s.loadCatalog();
      await flushPromises();
      expect(unwrapRef(s.catalogFields) || []).toEqual([]);
      expect(String(unwrapRef(s.catalogError) || '')).toBe('');
      m.unmount();
    } finally {
      restoreDOM();
      restoreHub();
    }
  });

  test('peekSampleFromFile clears rows for a missing file or a failed read', async () => {
    const restoreHub = stubImportHub();
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      writeSetup(s, 'sampleRows', [['keep']]);
      await s.peekSampleFromFile(null);
      expect(unwrapRef(s.sampleRows)).toEqual([]);
      writeSetup(s, 'sampleRows', [['keep']]);
      await s.peekSampleFromFile({
        text() {
          throw new Error('read fail');
        },
      });
      expect(unwrapRef(s.sampleRows)).toEqual([]);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadSelectedCsv reparses headers and peeks the selected file', async () => {
    ensureFilePolyfill();
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.parseHeaders = async () => ({ headers: ['Name', 'Email'] });
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      const file = new (globalThis as any).File(['Name,Email\nAcme,a@x\n'], 'rows.csv', { type: 'text/csv' });
      s.rebuildUploadFormStore({
        kind: 'set',
        attachmentObjectId: 'att-keep',
        fileName: 'rows.csv',
      });
      writeSetup(s, 'busy', true);
      writeSetup(s, 'sourceRef', 'src-keep');
      writeSetup(s, 'headers', []);
      writeSetup(s, 'selectedFile', file);
      await flushPromises();
      writeSetup(s, 'busy', false);
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(unwrapRef(s.headers)).toEqual(['Name', 'Email']);
      expect(unwrapRef(s.sampleRows)).toEqual([['Acme', 'a@x']]);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadSelectedCsv peeks a file that arrives while an existing object id is parsed', async () => {
    ensureFilePolyfill();
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      const file = new (globalThis as any).File(['Name\nAcme\n'], 'late.csv', { type: 'text/csv' });
      hub.parseHeaders = async () => {
        writeSetup(s, 'selectedFile', file);
        return { headers: ['Name'] };
      };
      s.rebuildUploadFormStore({
        kind: 'set',
        attachmentObjectId: 'existing-att',
        fileName: 'late.csv',
      });
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(unwrapRef(s.sourceRef)).toBe('existing-att');
      expect(unwrapRef(s.sampleRows)).toEqual([['Acme']]);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('runValidate returns early, ignores abort, and drops a stale session', async () => {
    const restoreHub = stubImportHub();
    const restoreDOM = useFakeDOMException();
    const hub = CreateWebClient(ImportHub)() as any;
    const DOMExceptionCtor = (globalThis as any).DOMException as new (message?: string, name?: string) => Error;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 }, messages: [] });
      writeSetup(s, 'sourceRef', '');
      await s.runValidate();
      expect(unwrapRef(s.previewReport)).toBeNull();

      writeSetup(s, 'sourceRef', 'src-1');
      writeSetup(s, 'headers', ['Extra']);
      writeSetup(s, 'columnMappingState', { Extra: '' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 }, messages: [] });
      await s.runValidate();
      expect(unwrapRef(s.previewReport)).toBeNull();

      writeSetup(s, 'columnMappingState', { Extra: 'Extra' });
      hub.preview = async () => {
        throw new DOMExceptionCtor('aborted', 'AbortError');
      };
      await s.runValidate();
      await flushPromises();
      expect(String(unwrapRef(s.importError) || '')).toBe('');
      expect(unwrapRef(s.busy)).toBe(false);

      writeSetup(s, 'previewReport', { stats: { ok: 3, error: 0, total: 3 }, messages: [] });
      hub.preview = async () => {
        s.invalidateSession();
        return { report: { stats: { ok: 9, error: 0, total: 9 }, messages: [] } };
      };
      await s.runValidate();
      expect((unwrapRef(s.previewReport) as { stats?: { ok?: number } } | null)?.stats?.ok).toBe(3);

      hub.preview = async () => {
        throw 'plain-fail';
      };
      writeSetup(s, 'sourceRef', 'src-2');
      writeSetup(s, 'columnMappingState', { Extra: 'Extra' });
      await s.runValidate();
      expect(String(unwrapRef(s.importError) || '')).toContain('plain-fail');
      m.unmount();
    } finally {
      restoreDOM();
      restoreHub();
    }
  });

  test('uploadSelectedCsv ignores an aborted parse', async () => {
    const restoreHub = stubImportHub();
    const restoreDOM = useFakeDOMException();
    const hub = CreateWebClient(ImportHub)() as any;
    const DOMExceptionCtor = (globalThis as any).DOMException as new (message?: string, name?: string) => Error;
    hub.parseHeaders = async () => {
      throw new DOMExceptionCtor('aborted', 'AbortError');
    };
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      writeSetup(s, 'sourceRef', 'src-abort');
      writeSetup(s, 'headers', []);
      await s.uploadSelectedCsv();
      await flushPromises();
      expect(String(unwrapRef(s.importError) || '')).toBe('');
      expect(unwrapRef(s.busy)).toBe(false);
      expect(unwrapRef(s.headers) || []).toEqual([]);
      m.unmount();
    } finally {
      restoreDOM();
      restoreHub();
    }
  });

  test('selecting a CSV file auto-runs upload and skips the same file', async () => {
    ensureFilePolyfill();
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.parseHeaders = async () => ({ headers: ['Name'] });
    const prepare = fnRecorder(async () => ({
      uploadId: 'up-auto',
      uploadTarget: { method: 'PUT', url: 'https://example.com/u', headers: {} },
    }));
    const finalize = fnRecorder(async () => ({ AttachmentContentId: 'src-auto' }));
    const restoreAttach = replaceStoreFactory('document.AttachmentContent', () => ({
      PrepareUpload: prepare,
      FinalizeUpload: finalize,
    }));
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: true, status: 200 })) as any;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      const file = new (globalThis as any).File(['Name\nAcme\n'], 'auto.csv', { type: 'text/csv' });
      s.applySelectedUploadFile({ raw: file, name: 'auto.csv' });
      await flushPromises();
      await flushPromises();
      await flushPromises();
      expect(unwrapRef(s.sourceRef)).toBe('src-auto');
      expect(unwrapRef(s.headers)).toEqual(['Name']);
      const uploads = prepare.calls.length;
      s.applySelectedUploadFile({ raw: file, name: 'auto.csv' });
      await flushPromises();
      expect(prepare.calls.length).toBe(uploads);
      m.unmount();
    } finally {
      globalThis.fetch = origFetch;
      restoreAttach();
      restoreHub();
    }
  });

  test('commitImport keeps the dialog open when the report has errors', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.run = async () => ({
      report: {
        stats: { ok: 0, error: 1, total: 1 },
        messages: [{ text: 'row broke' }],
      },
    });
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as Record<string, any>;
      writeSetup(s, 'sourceRef', 'src-bad');
      writeSetup(s, 'headers', ['Name']);
      writeSetup(s, 'columnMappingState', { Name: 'Name' });
      writeSetup(s, 'previewReport', { stats: { ok: 1, error: 0, total: 1 }, messages: [] });
      await s.commitImport();
      await flushPromises();
      expect(String(unwrapRef(s.importError) || '')).toContain('row broke');
      expect(unwrapRef(s.visible)).toBe(true);

      hub.run = async () => ({
        report: { stats: { ok: 0, error: 2, total: 2 }, messages: [{ text: '' }] },
      });
      await s.commitImport();
      await flushPromises();
      expect(String(unwrapRef(s.importError) || '')).toMatch(/2|error|失败/);
      expect(unwrapRef(s.visible)).toBe(true);
      m.unmount();
    } finally {
      restoreHub();
    }
  });
});