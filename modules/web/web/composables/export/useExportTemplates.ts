// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref } from 'vue';
import { createModelStore as defaultCreateModelStore } from '@/core/web/stores/registry';
import { actorUserId as defaultActorUserId } from '@/web/web/composables/search/actorUserId';
import { resolveUserFilterUserId } from '@/web/web/composables/search/userFilterDefaults';
import type ExportTemplate from '@/web/service/models/export_template';

/**
 * ExportTemplate Search projection for the fused Export panel.
 * UserId stays wire-loose for nested `{ Id }` from store bags.
 */
export type ExportTemplateRow = Partial<
  Pick<ExportTemplate, 'Id' | 'Name' | 'Application' | 'ModelName' | 'Fields' | 'ImportCompatible' | 'CreatedUid'>
> & {
  UserId?: string | null | { Id?: string | null };
};

export type ExportTemplateItem = ExportTemplateRow & {
  Id: string;
  Name: string;
  shared: boolean;
  createUid: string;
  canDelete: boolean;
};

export type ExportTemplatesDeps = {
  createModelStore?: typeof defaultCreateModelStore;
  actorUserId?: typeof defaultActorUserId;
};

export function parseExportModelRef(model: string): { application: string; modelName: string } {
  const raw = String(model || '').trim();
  const idx = raw.indexOf('.');
  if (idx <= 0 || idx >= raw.length - 1) {
    return { application: '', modelName: '' };
  }
  return { application: raw.slice(0, idx), modelName: raw.slice(idx + 1) };
}

/**
 * Load / apply / save / remove web.ExportTemplate rows for one target model.
 */
export function useExportTemplates(modelRef: () => string, deps: ExportTemplatesDeps = {}) {
  const createModelStore = deps.createModelStore ?? defaultCreateModelStore;
  const resolveActorUserId = deps.actorUserId ?? defaultActorUserId;
  const templates = ref<ExportTemplateItem[]>([]);
  const loading = ref(false);
  const loadError = ref<string | null>(null);
  let loadGeneration = 0;

  const target = computed(() => parseExportModelRef(modelRef()));

  function exportTemplateStore() {
    return createModelStore('web.ExportTemplate');
  }

  async function load(): Promise<void> {
    const gen = ++loadGeneration;
    const { application, modelName } = target.value;
    if (!application || !modelName) {
      await Promise.resolve();
      if (gen === loadGeneration) {
        templates.value = [];
        loading.value = false;
        loadError.value = null;
      }
      return;
    }
    loading.value = true;
    loadError.value = null;
    try {
      const me = resolveActorUserId();
      const store = exportTemplateStore() as any;
      const rows = (await store.Search(
        {
          And: [
            ['Application', '=', application],
            ['ModelName', '=', modelName],
            {
              Or: me
                ? [
                    ['UserId', '=', me],
                    ['UserId', '=', null],
                  ]
                : [['UserId', '=', null]],
            },
          ],
        },
        {
          fields: ['Id', 'Name', 'Fields', 'ImportCompatible', 'UserId', 'CreatedUid'],
          orderBy: { field: 'Name', order: 'asc' },
        }
      )) as ExportTemplateRow[];

      if (gen !== loadGeneration) return;

      templates.value = (rows || [])
        .filter(r => r && r.Id && r.Name)
        .map(r => {
          const createUid = String(r.CreatedUid || '').trim();
          const ownerId = resolveUserFilterUserId(r.UserId);
          const shared = !ownerId;
          return {
            ...r,
            Id: String(r.Id),
            Name: String(r.Name),
            Fields: Array.isArray(r.Fields) ? r.Fields.map(String) : [],
            shared,
            createUid,
            canDelete: shared ? !!me && createUid === me : !!me && ownerId === me,
          };
        });
    } catch (e: any) {
      if (gen !== loadGeneration) return;
      loadError.value = e instanceof Error ? e.message : String(e);
      templates.value = [];
    } finally {
      if (gen === loadGeneration) {
        loading.value = false;
      }
    }
  }

  function apply(template: Pick<ExportTemplateRow, 'Fields'>): string[] {
    return (template.Fields ?? []).map(v => String(v ?? '').trim()).filter(Boolean);
  }

  async function saveCurrent(opts: {
    name: string;
    fields: string[];
    importCompatible?: boolean;
  }): Promise<ExportTemplateItem | null> {
    const { application, modelName } = target.value;
    const name = String(opts.name || '').trim();
    const fields = (opts.fields ?? []).map(String).filter(Boolean);
    if (!application || !modelName || !name || fields.length === 0) return null;

    // Wizard/admin UIs always create private templates (UserId = actor).
    const me = resolveActorUserId();
    const store = exportTemplateStore() as any;
    const values: Record<string, unknown> = {
      Name: name,
      Application: application,
      ModelName: modelName,
      Fields: fields,
      ImportCompatible: !!opts.importCompatible,
    };
    if (me) {
      values.UserId = me;
    }
    const created = await store.Create(values, [
      'Id',
      'Name',
      'Fields',
      'ImportCompatible',
      'UserId',
      'CreatedUid',
    ]);
    await load();
    const createUid = String((created as ExportTemplateRow)?.CreatedUid || me || '').trim();
    const shared = !resolveUserFilterUserId((created as any).UserId);
    return {
      ...(created as ExportTemplateRow),
      Id: String((created as any).Id),
      Name: String((created as any).Name || name),
      Fields: fields,
      shared,
      createUid,
      canDelete: true,
    };
  }

  async function rename(id: string, name: string): Promise<ExportTemplateItem | null> {
    const trimmedId = String(id || '').trim();
    const nextName = String(name || '').trim();
    if (!trimmedId || !nextName) return null;
    const store = exportTemplateStore() as any;
    const updated = await store.UpdateById(trimmedId, { Name: nextName }, [
      'Id',
      'Name',
      'Fields',
      'ImportCompatible',
      'UserId',
      'CreatedUid',
    ]);
    await load();
    const hit = templates.value.find(item => item.Id === trimmedId);
    if (hit) return hit;
    if (!updated) return null;
    const me = resolveActorUserId();
    const createUid = String((updated as ExportTemplateRow)?.CreatedUid || me || '').trim();
    const ownerId = resolveUserFilterUserId((updated as ExportTemplateRow).UserId);
    const shared = !ownerId;
    return {
      ...(updated as ExportTemplateRow),
      Id: String((updated as any).Id || trimmedId),
      Name: String((updated as any).Name || nextName),
      Fields: Array.isArray((updated as any).Fields)
        ? (updated as any).Fields.map(String)
        : [],
      shared,
      createUid,
      canDelete: shared ? !!me && createUid === me : !!me && ownerId === me,
    };
  }

  async function remove(id: string): Promise<void> {
    const trimmedId = String(id || '').trim();
    if (!trimmedId) return;
    const store = exportTemplateStore() as any;
    await store.DeleteById(trimmedId);
    await load();
  }

  return {
    templates,
    loading,
    loadError,
    load,
    apply,
    saveCurrent,
    rename,
    remove,
  } as const;
}
