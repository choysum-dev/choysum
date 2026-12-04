// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/core/web/stores/registry';
import type { UiModelStore } from '@/web/web/stores/uiModelStore';
import ExportPanel from './ExportPanel.vue';
import { ensureAbortController } from '@/core/web/testing/qjs_polyfills';
import { CreateWebClient } from '@/core/web/rpc/client_factory';
import { ExportHub } from '@/core/web/export/client';

type TemplateFormSetup = {
  resetTemplateSaveForm: () => void;
  templateSaveFormStore: UiModelStore | null | { value: UiModelStore | null };
  templateSaveFormInitialValues: Record<string, unknown> | { value: Record<string, unknown> };
  canSaveTemplate: boolean | { value: boolean };
  canStartTemplateSave: boolean | { value: boolean };
  selectedFieldPaths: string[] | { value: string[] };
  selectedTemplateId: string | { value: string };
  templateBarMode: 'browse' | 'naming' | { value: 'browse' | 'naming' };
  pendingTemplateName: string | { value: string };
  setPendingTemplateName: (name: string) => void;
  beginTemplateNaming: () => void;
  beginTemplateCreate: () => void;
  beginTemplateRename: () => void;
  cancelTemplateNaming: () => void;
  confirmTemplateNaming: () => Promise<void>;
  deleteSelectedTemplate: () => Promise<void>;
  applySelectedTemplate: () => void;
  saveCurrentTemplate: () => Promise<boolean>;
  renameCurrentTemplate: () => Promise<boolean>;
  canManageSelectedTemplate: boolean | { value: boolean };
  onFooterCancel: () => Promise<void>;
  busy: boolean | { value: boolean };
};

function unwrapRef<T>(v: T | { value: T } | undefined | null): T | undefined {
  // Object(v) === v excludes null (typeof null === 'object').
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  const obj = v as object;
  if ('value' in obj) return (obj as { value: T }).value;
  return v as T;
}

function freshSetup(m: ReturnType<typeof mountPanel>): TemplateFormSetup {
  return m.setupState() as TemplateFormSetup;
}

function templateStore(m: ReturnType<typeof mountPanel>): UiModelStore | null {
  return unwrapRef(freshSetup(m).templateSaveFormStore) ?? null;
}

function canSave(m: ReturnType<typeof mountPanel>): boolean {
  return !!unwrapRef(freshSetup(m).canSaveTemplate);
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
  });
}

function asSetup(m: ReturnType<typeof mountPanel>): TemplateFormSetup {
  return m.setupState() as TemplateFormSetup;
}

ensureAbortController();

describe('ExportPanel template save FormView / UiModel', () => {
  let restoreExportTemplate: (() => void) | undefined;
  const templateSearch = fnRecorder(async () => [] as any[]);
  const templateCreate = fnRecorder(async (values: Record<string, unknown>) => ({
    Id: 'tpl-new',
    Name: values.Name,
    Fields: values.Fields,
    ImportCompatible: values.ImportCompatible,
    UserId: values.UserId,
    CreatedUid: 'me',
  }));
  const templateUpdateById = fnRecorder(async (id: string, values: Record<string, unknown>) => ({
    Id: id,
    Name: values.Name,
    Fields: values.Fields ?? ['Name'],
    ImportCompatible: !!values.ImportCompatible,
    UserId: 'me',
    CreatedUid: 'me',
  }));
  const templateDeleteById = fnRecorder(async () => 1);

  beforeEach(() => {
    ensureAbortController();
    // Empty defaults: tests that set defaultFields via props stay in control of effectiveFields.
    const hub = CreateWebClient(ExportHub)() as any;
    hub.describeFields = async () => ({ fields: [] });
    templateSearch.mockReset();
    templateSearch.mockImplementation(async () => []);
    templateCreate.mockReset();
    templateCreate.mockImplementation(async (values: Record<string, unknown>) => ({
      Id: 'tpl-new',
      Name: values.Name,
      Fields: values.Fields,
      ImportCompatible: values.ImportCompatible,
      UserId: values.UserId,
      CreatedUid: 'me',
    }));
    templateUpdateById.mockReset();
    templateUpdateById.mockImplementation(async (id: string, values: Record<string, unknown>) => ({
      Id: id,
      Name: values.Name,
      Fields: values.Fields ?? ['Name'],
      ImportCompatible: !!values.ImportCompatible,
      UserId: 'me',
      CreatedUid: 'me',
    }));
    templateDeleteById.mockReset();
    templateDeleteById.mockImplementation(async () => 1);
    restoreExportTemplate = replaceStoreFactory('web.ExportTemplate', () => ({
      Search: templateSearch,
      Create: templateCreate,
      UpdateById: templateUpdateById,
      DeleteById: templateDeleteById,
    }));
  });

  afterEach(() => {
    restoreExportTemplate?.();
    restoreExportTemplate = undefined;
  });

  test('resetTemplateSaveForm keeps SelectedTemplateId/FieldPaths and returns to browse mode', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m) as TemplateFormSetup & {
      templateSaveFormKey: number | { value: number };
    };
    const keyBefore = Number(unwrapRef(s.templateSaveFormKey) ?? 0);
    s.beginTemplateNaming();
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('naming');
    s.resetTemplateSaveForm();
    const after = asSetup(m) as TemplateFormSetup & {
      templateSaveFormKey: number | { value: number };
    };
    expect(Number(unwrapRef(after.templateSaveFormKey) ?? 0)).toBe(keyBefore + 1);
    const store = templateStore(m);
    expect(store).toBeTruthy();
    expect(store!.getField('Name')).toBeUndefined();
    expect(store!.getField('Shared')).toBeUndefined();
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('browse');
    const initial = unwrapRef(s.templateSaveFormInitialValues);
    expect(initial).toMatchObject({ SelectedTemplateId: null, FieldPaths: ['Name', 'Email'] });
    m.unmount();
  });

  test('canSaveTemplate requires naming mode name and export fields', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    expect(!!unwrapRef(s.canStartTemplateSave)).toBe(true);
    expect(canSave(m)).toBe(false);

    s.beginTemplateNaming();
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('naming');
    expect(canSave(m)).toBe(false);

    s.setPendingTemplateName('  ');
    expect(canSave(m)).toBe(false);
    s.setPendingTemplateName('My columns');
    expect(canSave(m)).toBe(true);

    const noDefaults = mountPanel({ defaultFields: [] });
    await flushPromises();
    const bare = asSetup(noDefaults);
    expect(!!unwrapRef(bare.canStartTemplateSave)).toBe(false);
    bare.beginTemplateNaming();
    expect(unwrapRef(freshSetup(noDefaults).templateBarMode)).toBe('browse');
    noDefaults.unmount();
    m.unmount();
  });

  test('confirmTemplateNaming saves private template and returns to browse', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    s.beginTemplateNaming();
    s.setPendingTemplateName('Cols');

    await s.confirmTemplateNaming();
    await flushPromises();

    expect(templateCreate.calls.length).toBe(1);
    const payload = templateCreate.calls[0]![0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      Name: 'Cols',
      Application: 'partner',
      ModelName: 'Partner',
      Fields: ['Name', 'Email'],
    });
    expect(payload.UserId === null).toBe(false);
    expect(unwrapRef(freshSetup(m).selectedTemplateId)).toBe('tpl-new');
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('browse');
    expect(unwrapRef(freshSetup(m).pendingTemplateName)).toBe('');
    expect(unwrapRef(freshSetup(m).busy)).toBe(false);
    m.unmount();
  });

  test('cancelTemplateNaming exits naming without Create', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    s.beginTemplateNaming();
    s.setPendingTemplateName('Draft');
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('naming');
    expect(unwrapRef(freshSetup(m).pendingTemplateName)).toBe('Draft');
    s.cancelTemplateNaming();
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('browse');
    expect(unwrapRef(freshSetup(m).pendingTemplateName)).toBe('');
    expect(templateCreate.calls.length).toBe(0);
    m.unmount();
  });

  test('selecting a template applies fields without a Load control', async () => {
    templateSearch.mockImplementation(async () => [
      {
        Id: 'tpl-1',
        Name: 'Basic',
        Fields: ['Code', 'Name'],
        UserId: 'me',
        CreatedUid: 'me',
      },
    ]);
    const m = mountPanel({ defaultFields: ['Email'] });
    await flushPromises();
    expect(
      m.qa('button').some(el => {
        const text = String(el.textContent || '').trim();
        return text === 'Load template' || text === '加载模板';
      }),
    ).toBe(false);

    const store = templateStore(m)!;
    store.setField('SelectedTemplateId', 'tpl-1');
    await flushPromises();
    expect(unwrapRef(freshSetup(m).selectedFieldPaths)).toEqual(['Code', 'Name']);
    m.unmount();
  });

  test('selected template toggles manage actions via selectedTemplateId', async () => {
    templateSearch.mockImplementation(async () => [
      {
        Id: 'tpl-1',
        Name: 'Basic',
        Fields: ['Code', 'Name'],
        UserId: 'me',
        CreatedUid: 'me',
      },
    ]);
    const m = mountPanel({ defaultFields: ['Email'] });
    await flushPromises();

    expect(unwrapRef(freshSetup(m).selectedTemplateId)).toBe('');
    expect(!!unwrapRef(freshSetup(m).canManageSelectedTemplate)).toBe(false);

    // FE harness may lack auth actor; mark ownership so rename/delete gates open.
    const items = unwrapRef((freshSetup(m) as any).exportTemplateItems) as Array<{
      Id: string;
      canDelete: boolean;
    }>;
    expect(items?.some(i => i.Id === 'tpl-1')).toBe(true);
    for (const item of items || []) {
      if (item.Id === 'tpl-1') item.canDelete = true;
    }

    templateStore(m)!.setField('SelectedTemplateId', 'tpl-1');
    await flushPromises();
    expect(unwrapRef(freshSetup(m).selectedTemplateId)).toBe('tpl-1');
    expect(!!unwrapRef(freshSetup(m).canManageSelectedTemplate)).toBe(true);

    const bar = m.q('[data-testid="export-panel-template-bar"]');
    if (bar) {
      expect(m.q('[data-testid="export-panel-template-save"]')).toBeFalsy();
      expect(m.q('[data-testid="export-panel-template-rename"]')).toBeTruthy();
      expect(m.q('[data-testid="export-panel-template-delete"]')).toBeTruthy();
    }
    m.unmount();
  });

  test('rename flow updates Name and delete clears selection', async () => {
    templateSearch.mockImplementation(async () => [
      {
        Id: 'tpl-1',
        Name: 'Basic',
        Fields: ['Code', 'Name'],
        UserId: 'me',
        CreatedUid: 'me',
      },
    ]);
    const m = mountPanel({ defaultFields: ['Email'] });
    await flushPromises();

    const items = unwrapRef((freshSetup(m) as any).exportTemplateItems) as Array<{
      Id: string;
      canDelete: boolean;
    }>;
    for (const item of items || []) {
      if (item.Id === 'tpl-1') item.canDelete = true;
    }

    templateStore(m)!.setField('SelectedTemplateId', 'tpl-1');
    await flushPromises();

    const s = asSetup(m);
    s.beginTemplateRename();
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('naming');
    expect(unwrapRef(freshSetup(m).pendingTemplateName)).toBe('Basic');
    s.setPendingTemplateName('Renamed');
    templateSearch.mockImplementation(async () => [
      {
        Id: 'tpl-1',
        Name: 'Renamed',
        Fields: ['Code', 'Name'],
        UserId: 'me',
        CreatedUid: 'me',
      },
    ]);
    await s.confirmTemplateNaming();
    await flushPromises();
    expect(templateUpdateById.calls.length).toBe(1);
    expect(templateUpdateById.calls[0]![0]).toBe('tpl-1');
    expect((templateUpdateById.calls[0]![1] as Record<string, unknown>).Name).toBe('Renamed');
    expect(unwrapRef(freshSetup(m).templateBarMode)).toBe('browse');

    // Re-assert manage gate after reload mapped canDelete from empty actor.
    const afterRename = unwrapRef((freshSetup(m) as any).exportTemplateItems) as Array<{
      Id: string;
      canDelete: boolean;
    }>;
    for (const item of afterRename || []) {
      if (item.Id === 'tpl-1') item.canDelete = true;
    }

    templateSearch.mockImplementation(async () => []);
    await freshSetup(m).deleteSelectedTemplate();
    await flushPromises();
    expect(templateDeleteById.calls.length).toBe(1);
    expect(unwrapRef(freshSetup(m).selectedTemplateId)).toBe('');
    m.unmount();
  });

  test('deleteSelectedTemplate and renameCurrentTemplate surface errors', async () => {
    templateSearch.mockImplementation(async () => [
      {
        Id: 'tpl-1',
        Name: 'Basic',
        Fields: ['Name'],
        UserId: 'me',
        CreatedUid: 'me',
      },
    ]);
    const m = mountPanel();
    await flushPromises();
    const items = unwrapRef((freshSetup(m) as any).exportTemplateItems) as Array<{
      Id: string;
      canDelete: boolean;
    }>;
    for (const item of items || []) {
      if (item.Id === 'tpl-1') item.canDelete = true;
    }
    templateStore(m)!.setField('SelectedTemplateId', 'tpl-1');
    await flushPromises();

    templateUpdateById.mockImplementation(async () => {
      throw new Error('rename failed');
    });
    const s = asSetup(m);
    s.beginTemplateRename();
    s.setPendingTemplateName('Bad');
    await s.confirmTemplateNaming();
    await flushPromises();
    expect(String(unwrapRef((freshSetup(m) as { exportError?: string | { value: string } }).exportError) || '')).toContain(
      'rename failed',
    );

    templateDeleteById.mockImplementation(async () => {
      throw new Error('delete failed');
    });
    await freshSetup(m).deleteSelectedTemplate();
    await flushPromises();
    expect(String(unwrapRef((freshSetup(m) as { exportError?: string | { value: string } }).exportError) || '')).toContain(
      'delete failed',
    );
    m.unmount();
  });

  test('renameCurrentTemplate returns false when update yields no row', async () => {
    templateSearch.mockImplementation(async () => [
      { Id: 'tpl-1', Name: 'Basic', Fields: ['Name'], UserId: 'me', CreatedUid: 'me' },
    ]);
    const m = mountPanel();
    await flushPromises();
    templateStore(m)!.setField('SelectedTemplateId', 'tpl-1');
    await flushPromises();
    templateUpdateById.mockImplementation(async () => null);
    templateSearch.mockImplementation(async () => []);
    const s = asSetup(m);
    s.beginTemplateRename();
    s.setPendingTemplateName('Ghost');
    const ok = await s.renameCurrentTemplate();
    expect(ok).toBe(false);
    m.unmount();
  });

  test('onFooterCancel emits update:modelValue false', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m);
    await s.onFooterCancel();
    expect(unwrapRef((freshSetup(m) as { visible?: boolean | { value: boolean } }).visible)).toBe(false);
    m.unmount();
  });

  test('submitTemplateForm returns handled on success and throws when save fails', async () => {
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m) as TemplateFormSetup & {
      submitTemplateForm: () => Promise<{ handled: boolean; skipSuccessMessage?: boolean }>;
      exportError: string | { value: string };
    };
    s.beginTemplateNaming();
    s.setPendingTemplateName('Cols');

    const ok = await s.submitTemplateForm();
    expect(ok).toEqual({ handled: true, skipSuccessMessage: true });

    templateCreate.mockImplementation(async () => {
      throw new Error('save failed');
    });
    s.beginTemplateNaming();
    s.setPendingTemplateName('Again');
    let thrown: unknown;
    try {
      await s.submitTemplateForm();
    } catch (err) {
      thrown = err;
    }
    expect(thrown instanceof Error && /save failed|Failed to save/.test(thrown.message)).toBe(true);
    expect(String(unwrapRef(s.exportError) || '')).toContain('save failed');

    templateCreate.mockImplementation(async () => null as any);
    s.setPendingTemplateName('');
    const saved = await s.saveCurrentTemplate();
    expect(saved).toBe(false);
    m.unmount();
  });

  test('preparePanelOpen runs when visible flips true; templates disabled clears store', async () => {
    ensureAbortController();
    let describeCalls = 0;
    const hub = CreateWebClient(ExportHub)() as any;
    const origDescribe = hub.describeFields;
    hub.describeFields = async () => {
      describeCalls += 1;
      return { fields: [{ path: 'Name', label: 'Name' }] };
    };

    const m = mountApp(ExportPanel as any, {
      props: {
        model: 'partner.Partner',
        companyId: 'c1',
        modelValue: false,
        defaultFields: ['Name', 'Email'],
      },
      reactiveProps: true,
    });
    await flushPromises();
    expect(templateStore(m)).toBeNull();
    expect(describeCalls).toBe(0);

    (m.props as { modelValue: boolean }).modelValue = true;
    await flushPromises();
    expect(templateStore(m)).toBeTruthy();
    expect(describeCalls).toBeGreaterThan(0);
    m.unmount();

    const bare = mountPanel({ model: 'Partner', defaultFields: ['Name'], modelValue: false });
    await flushPromises();
    const bs = asSetup(bare) as TemplateFormSetup & { preparePanelOpen: () => void };
    bs.resetTemplateSaveForm();
    expect(templateStore(bare)).toBeTruthy();
    bs.preparePanelOpen();
    await flushPromises();
    // Field checklist Form stays mounted even when model ref has no application.model templates.
    expect(templateStore(bare)).toBeTruthy();
    expect(Boolean(unwrapRef((asSetup(bare) as { templatesEnabled?: boolean | { value: boolean } }).templatesEnabled))).toBe(
      false,
    );
    bare.unmount();

    hub.describeFields = origDescribe;
  });

  test('abort helpers: AbortController path, host fallback, and DOMException AbortError', async () => {
    ensureAbortController();
    const m = mountPanel();
    await flushPromises();
    const s = asSetup(m) as TemplateFormSetup & {
      beginActiveRpc: () => AbortSignal | undefined;
      beginFieldsRpc: () => AbortSignal | undefined;
      endActiveRpc: (signal: AbortSignal | undefined) => void;
      isAbortError: (err: unknown) => boolean;
    };

    // Success path (FE host polyfill): beginActiveRpc try body + matching endActiveRpc.
    const live = s.beginActiveRpc();
    expect(live).toBeTruthy();
    expect(live!.aborted).toBe(false);
    s.endActiveRpc(live);

    // DOMException AbortError branch (guard + instanceof).
    const g = globalThis as any;
    const PrevDOM = g.DOMException;
    class FakeDOMException extends Error {
      constructor(message?: string, name?: string) {
        super(message);
        this.name = name || 'Error';
      }
    }
    g.DOMException = FakeDOMException;
    try {
      expect(s.isAbortError(new FakeDOMException('aborted', 'AbortError'))).toBe(true);
      expect(s.isAbortError(new FakeDOMException('other', 'NotAbort'))).toBe(false);
      const named = new Error('aborted');
      named.name = 'AbortError';
      expect(s.isAbortError(named)).toBe(true);
    } finally {
      if (PrevDOM === undefined) delete g.DOMException;
      else g.DOMException = PrevDOM;
    }

    // Host without usable AbortController: both begin* return undefined (RPC not abortable).
    const PrevAC = g.AbortController;
    g.AbortController = class {
      constructor() {
        throw new Error('AbortController unavailable');
      }
    };
    try {
      expect(s.beginActiveRpc()).toBeUndefined();
      expect(s.beginFieldsRpc()).toBeUndefined();
    } finally {
      g.AbortController = PrevAC;
    }
    m.unmount();
  });
});
