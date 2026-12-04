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
  if (typeof g.File !== 'function') {
    g.Blob =
      g.Blob ||
      class Blob {
        parts: unknown[];
        type: string;
        constructor(parts: unknown[] = [], opts?: { type?: string }) {
          this.parts = parts;
          this.type = opts?.type || '';
        }
        async arrayBuffer(): Promise<ArrayBuffer> {
          const text = this.parts.map(p => String(p ?? '')).join('');
          const bytes = new Uint8Array(text.length);
          for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
          return bytes.buffer;
        }
      };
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

  test('uploadAndPreview reuses existingObjectId without uploading a file', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    const parseHeaders = async () => ({ headers: ['Name'] });
    hub.parseHeaders = parseHeaders;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        rebuildUploadFormStore: (v: unknown) => void;
        uploadAndPreview: () => Promise<void>;
        sourceRef: { value: string } | string;
        headers: { value: string[] } | string[];
      };
      s.rebuildUploadFormStore({
        kind: 'set',
        attachmentObjectId: 'existing-att',
        fileName: 'rows.csv',
      });
      await s.uploadAndPreview();
      await flushPromises();
      expect(String(unwrapRef((s as any).sourceRef))).toBe('existing-att');
      expect(unwrapRef((s as any).headers)).toEqual(['Name']);
      m.unmount();
    } finally {
      restoreHub();
    }
  });

  test('uploadAndPreview surfaces preview transport errors on banner', async () => {
    const restoreHub = stubImportHub();
    const hub = CreateWebClient(ImportHub)() as any;
    hub.preview = async () => {
      throw new Error('[invalid_argument] preview failed');
    };
    const parseHeaders = async () => ({ headers: ['Name'] });
    hub.parseHeaders = parseHeaders;
    try {
      const m = mountImport({ modelValue: true });
      await flushPromises();
      const s = m.setupState() as {
        rebuildUploadFormStore: (v: unknown) => void;
        uploadAndPreview: () => Promise<void>;
        importError: { value: string } | string;
        visible: { value: boolean } | boolean;
      };
      s.rebuildUploadFormStore({
        kind: 'set',
        attachmentObjectId: 'doc-preview-err',
        fileName: 'rows.csv',
      });
      await s.uploadAndPreview();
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

  test('uploadAndPreview returns when sourceRef is cleared during catalog load', async () => {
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
        uploadAndPreview: () => Promise<void>;
        busy: { value: boolean } | boolean;
        headers: { value: string[] } | string[];
      };
      // Force catalog reload path inside uploadAndPreview.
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
      await s.uploadAndPreview();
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
});