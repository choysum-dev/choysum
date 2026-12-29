// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

// Execute plans against the store API and produce a DataSetSnapshot
import type { ModelStore } from '@/web/web/stores/modelStore';
import { PlanBundle, QueryPlan } from './planner';
import type { AttachmentFieldDescriptor } from './types';
import { DataSetSnapshot, RecordRow, GroupRow } from './types';
import { exportFieldSelection, pathsToFieldSelection, ensureRootId } from './utils/registry/field';
import { exportMetrics } from './utils/registry/metric';
import {
  baseFieldFromGroupAlias,
  batchLoadRefRecordsByModel,
} from './utils/relation/displayNameBatch';
import { createModelStore } from '../stores/registry';
import { getTokenProvider } from '@/core/web/rpc/providers';
import { normalizeOptionalString } from '@/core/service/utils/normalization';
import { toRpcOrderBy } from './orderBy';
import {
  ensureDeletedAtInFieldSelection,
  resolveSoftDeleteOptions,
} from './utils/softDeleteScope';

function storeHasDeletedAtField(store: ModelStore<any>): boolean {
  return !!(store?.metadata?.fields && (store.metadata.fields as Record<string, unknown>).DeletedAt);
}

type CreateModelStore = typeof createModelStore;

type ExecutorStoreDeps = {
  createModelStore: CreateModelStore;
};

function manyToOneIdFields(store: ModelStore<any>): Array<[string, { type?: string; relationModel?: string }]> {
  const meta = store.metadata.fields || {};
  return Object.entries(meta).filter(([, f]) => f.type === 'ManyToOneId' && f.relationModel) as Array<
    [string, { type?: string; relationModel?: string }]
  >;
}

function hostRegisteredRefLeaves(storeId: string, fieldName: string): boolean {
  const selection = exportFieldSelection(storeId) || [];
  const prefix = `${fieldName}.`;
  return selection.some(path => path.startsWith(prefix));
}

/**
 * Hydrates ManyToOneId fields in bulk.
 * Replaces string ids in the result set with { Id, DisplayName } objects.
 * Used only by execute() browse/search (cross-app via createModelStore).
 * Skips when host did not register nested leaves, or values are already objects
 * (ORM dial expand / prior hydrate).
 */
async function hydrateManyToOneIds(store: ModelStore<any>, items: any[], deps: ExecutorStoreDeps) {
  if (!items || items.length === 0) return;

  try {
    const refFields = manyToOneIdFields(store);
    if (refFields.length === 0) return;

    const batch = new Map<string, Set<string>>();
    for (const item of items) {
      if (!item) continue;
      for (const [fieldName, f] of refFields) {
        if (!hostRegisteredRefLeaves(store.storeId, fieldName)) continue;
        const val = item[fieldName];
        // Only process string ids so objects are not hydrated twice.
        if (val && typeof val === 'string') {
          const target = f.relationModel!;
          if (!batch.has(target)) batch.set(target, new Set());
          batch.get(target)!.add(val);
        }
      }
    }

    if (batch.size === 0) return;

    const lookups = await batchLoadRefRecordsByModel(batch, deps.createModelStore);

    for (const item of items) {
      if (!item) continue;
      for (const [fieldName, f] of refFields) {
        if (!hostRegisteredRefLeaves(store.storeId, fieldName)) continue;
        const val = item[fieldName];
        if (val && typeof val === 'string') {
          const map = lookups.get(f.relationModel!);
          if (map && map.has(val)) {
            item[fieldName] = map.get(val);
          }
        }
      }
    }
  } catch (e) {
    console.error('[Executor] Error hydrating ManyToOneId fields', e);
  }
}

/**
 * Rewrites GroupRow labels for ManyToOneId group keys using bulk DisplayName lookup.
 * Keeps keys as raw ids; syncs raw.labels for consumers that read the backend payload.
 */
async function hydrateGroupRefLabels(store: ModelStore<any>, rows: GroupRow[], deps: ExecutorStoreDeps) {
  if (!rows || rows.length === 0) return;

  try {
    const refFields = new Map(manyToOneIdFields(store));
    if (refFields.size === 0) return;

    const batch = new Map<string, Set<string>>();
    const collect = (nodes: GroupRow[]) => {
      for (const node of nodes) {
        const keys = node.keys || {};
        for (const alias of Object.keys(keys)) {
          const field = refFields.get(baseFieldFromGroupAlias(alias));
          if (!field?.relationModel) continue;
          const val = keys[alias];
          if (!(val && typeof val === 'string')) continue;
          if (!batch.has(field.relationModel)) batch.set(field.relationModel, new Set());
          batch.get(field.relationModel)!.add(val);
        }
        if (node.children?.length) collect(node.children);
      }
    };
    collect(rows);
    if (batch.size === 0) return;

    const lookups = await batchLoadRefRecordsByModel(batch, deps.createModelStore);

    const apply = (nodes: GroupRow[]) => {
      for (const node of nodes) {
        const keys = node.keys || {};
        const labels: Record<string, string> = { ...(node.labels || {}) };
        let changed = false;
        for (const alias of Object.keys(keys)) {
          const field = refFields.get(baseFieldFromGroupAlias(alias));
          if (!field?.relationModel) continue;
          const val = keys[alias];
          if (!(val && typeof val === 'string')) continue;
          const rec = lookups.get(field.relationModel)?.get(val);
          if (!rec) continue;
          const display = String(rec.DisplayName ?? rec.Id ?? val);
          if (labels[alias] !== display) {
            labels[alias] = display;
            changed = true;
          }
        }
        if (changed) {
          node.labels = labels;
          // Only patch ManyToOneId aliases on raw.labels so non-Id (e.g. ManyToOne) labels stay as BE sent them.
          if (node.raw && typeof node.raw === 'object') {
            const rawLabels = {
              ...((node.raw as { labels?: Record<string, string> }).labels || {}),
            };
            for (const alias of Object.keys(keys)) {
              const field = refFields.get(baseFieldFromGroupAlias(alias));
              if (!field?.relationModel) continue;
              if (labels[alias] != null) rawLabels[alias] = labels[alias];
            }
            (node.raw as { labels?: Record<string, string> }).labels = rawLabels;
          }
          // Match toGroupRows: primary label is Object.keys(keys).sort()[0].
          const firstAlias = Object.keys(keys).sort()[0];
          if (
            firstAlias &&
            refFields.has(baseFieldFromGroupAlias(firstAlias)) &&
            labels[firstAlias] != null &&
            labels[firstAlias] !== ''
          ) {
            node.label = String(labels[firstAlias]);
          }
        }
        if (node.children?.length) apply(node.children);
      }
    };
    apply(rows);
  } catch (e) {
    console.error('[Executor] Error hydrating ManyToOneId group labels', e);
  }
}

function manyToManyIdsEntryNeedsHydrate(entry: unknown): boolean {
  if (typeof entry === 'string') return Boolean(String(entry).trim());
  if (!entry || typeof entry !== 'object') return false;
  const row = entry as { Id?: unknown; DisplayName?: unknown; Name?: unknown; Title?: unknown; Code?: unknown };
  const id = String(row.Id ?? '').trim();
  if (!id) return false;
  // Host Browse/Search already dial-expanded this entry — keep it.
  return !String(row.DisplayName ?? row.Name ?? row.Title ?? row.Code ?? '').trim();
}

/**
 * Hydrates ManyToManyIds fields in bulk.
 * Replaces bare id lists with target-model objects that at least contain Id and DisplayName.
 * Skips entries that already carry a displayable label (ORM dial expand / prior hydrate).
 */
async function hydrateManyToManyIds(store: ModelStore<any>, items: any[], deps: ExecutorStoreDeps) {
  if (!items || items.length === 0) return;

  try {
    const meta = store.metadata.fields || {};
    const refFields = Object.entries(meta).filter(([, f]) => f.type === 'ManyToManyIds' && f.relationModel);
    if (refFields.length === 0) return;

    const batch = new Map<string, Set<string>>();

    for (const item of items) {
      if (!item) continue;
      for (const [fieldName, f] of refFields) {
        if (!hostRegisteredRefLeaves(store.storeId, fieldName)) continue;
        const val = item[fieldName];
        if (!Array.isArray(val)) continue;
        for (const entry of val) {
          if (!manyToManyIdsEntryNeedsHydrate(entry)) continue;
          const id = typeof entry === 'string' ? entry.trim() : String((entry as { Id?: unknown })?.Id ?? '').trim();
          if (!id) continue;
          const target = f.relationModel!;
          if (!batch.has(target)) batch.set(target, new Set());
          batch.get(target)!.add(id);
        }
      }
    }

    if (batch.size === 0) return;

    const lookups = new Map<string, Map<string, any>>();

    await Promise.all(
      Array.from(batch.entries()).map(async ([model, ids]) => {
        if (ids.size === 0) return;
        try {
          const targetStore = deps.createModelStore(model);
          const selectionPaths = exportFieldSelection(targetStore.storeId) || [];
          const selection = ensureRootId(pathsToFieldSelection(selectionPaths) ?? ['DisplayName']);
          const results = await targetStore.Search(['Id', 'in', Array.from(ids)] as any, { fields: selection });

          const map = new Map<string, any>();
          for (const r of results || []) {
            const row = r as { Id?: unknown; id?: unknown } | null | undefined;
            const key = String(row?.Id ?? '');
            if (!key || key === 'undefined') continue;
            map.set(key, r);
          }
          lookups.set(model, map);
        } catch (e) {
          console.warn(`[Executor] Failed to hydrate ManyToManyIds for target '${model}'`, e);
        }
      })
    );

    for (const item of items) {
      if (!item) continue;
      for (const [fieldName, f] of refFields) {
        if (!hostRegisteredRefLeaves(store.storeId, fieldName)) continue;
        const val = item[fieldName];
        if (!Array.isArray(val)) continue;
        const target = f.relationModel!;
        const map = lookups.get(target);
        if (!map) continue;
        item[fieldName] = val.map((entry: any) => {
          if (!manyToManyIdsEntryNeedsHydrate(entry)) return entry;
          const id = typeof entry === 'string' ? entry.trim() : String(entry?.Id ?? '').trim();
          if (!id) return entry;
          return map.get(id) ?? entry;
        });
      }
    }
  } catch (e) {
    console.error('[Executor] Error hydrating ManyToManyIds fields', e);
  }
}

function normalizeIdText(value: unknown): string | undefined {
  return normalizeOptionalString(value);
}

function isInternalStorageBindingContentUrl(rawUrl: string): boolean {
  const url = normalizeIdText(rawUrl);
  if (!url) return false;

  if (url.startsWith('/_document/attachments/')) {
    return url.includes('/content');
  }

  const locationHref = typeof globalThis !== 'undefined' ? globalThis.location?.href : undefined;
  const locationOrigin = typeof globalThis !== 'undefined' ? globalThis.location?.origin : undefined;
  if (!locationHref || !locationOrigin) return false;

  try {
    const parsed = new URL(url, locationHref);
    return parsed.origin === locationOrigin && parsed.pathname.startsWith('/_document/attachments/') && parsed.pathname.includes('/content');
  } catch {
    return false;
  }
}

function appendStorageQueryToken(rawUrl: string | undefined, token: string | undefined): string | undefined {
  const url = normalizeIdText(rawUrl);
  if (!url) return undefined;
  if (!token || !isInternalStorageBindingContentUrl(url)) return url;

  if (url.startsWith('/')) {
    try {
      const parsed = new URL(url, 'http://choysum.local');
      if (!parsed.searchParams.has('token')) {
        parsed.searchParams.set('token', token);
      }
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return url;
    }
  }

  const locationHref = typeof globalThis !== 'undefined' ? globalThis.location?.href : undefined;
  if (!locationHref) return url;

  try {
    const parsed = new URL(url, locationHref);
    if (!parsed.searchParams.has('token')) {
      parsed.searchParams.set('token', token);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

async function resolveStorageQueryToken(): Promise<string | undefined> {
  const tokenProvider = getTokenProvider();
  if (!tokenProvider) return undefined;

  try {
    const needRefresh = await tokenProvider.shouldRefreshToken?.();
    if (needRefresh) {
      await tokenProvider.refreshToken();
    }
  } catch {
    // Best-effort refresh, keep current token when refresh fails.
  }

  try {
    return normalizeIdText(await tokenProvider.getToken());
  } catch {
    return undefined;
  }
}

function normalizeRelationProjectionPayload(items: any[]) {
  if (!Array.isArray(items) || items.length === 0) return;
  // Normalize $rel$_xxx relation payloads into PascalCase fields used by the frontend.
  try {
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const keys = Object.keys(it).filter(k => k.startsWith('$rel$_'));
      for (const k of keys) {
        const raw = k.substring('$rel$_'.length); // e.g. user_id
        // Convert snake_case to PascalCase while preserving Id casing.
        const pascal = raw
          .split('_')
          .map(seg => (seg.toLowerCase() === 'id' ? 'Id' : seg.charAt(0).toUpperCase() + seg.slice(1)))
          .join('');
        if (!pascal) continue;
        const v = (it as any)[k];
        let parsed = v;
        if (typeof v === 'string') {
          try {
            parsed = JSON.parse(v);
          } catch {}
        }
        // Promote parsed object keys to PascalCase as well.
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const norm: any = {};
          for (const [rk, rv] of Object.entries(parsed)) {
            const segs = rk.split('_');
            const camel = segs.map(s => (s.toLowerCase() === 'id' ? 'Id' : s.charAt(0).toUpperCase() + s.slice(1))).join('');
            norm[camel] = rv;
          }
          (it as any)[pascal] = norm;
        } else {
          (it as any)[pascal] = parsed;
        }
        // Keep the raw $rel$_ field for debugging if desired.
        // delete (it as any)[k];
      }
    }
  } catch {}
}

function decodeBinaryImageFields(store: ModelStore<any>, items: any[]) {
  if (!Array.isArray(items) || items.length === 0) return;

  const fieldsMeta = store.metadata.fields || {};
  const descriptorFields = Object.entries(fieldsMeta).filter(([, meta]) => {
    const t = String((meta as any)?.type || '').toLowerCase();
    return t === 'binary' || t === 'image';
  });
  if (!descriptorFields.length) return;

  const ownerModel = normalizeIdText((store as any).fullModelName);

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;

    const ownerRecordId = normalizeIdText((item as any).Id);

    for (const [fieldName, meta] of descriptorFields) {
      const raw = (item as any)[fieldName];
      if (raw == null) continue;

      const fieldType = String((meta as any)?.type || '').toLowerCase() === 'image' ? 'image' : 'binary';

      let attachmentId: string | undefined;
      let fileName: string | undefined;
      let displayName: string | undefined;
      let previewUrl: string | undefined;
      let downloadUrl: string | undefined;

      if (typeof raw === 'string') {
        attachmentId = normalizeIdText(raw);
      } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const r = raw as Record<string, unknown>;
        attachmentId = normalizeIdText(r.attachmentId ?? r.bindingId ?? r.Id);
        fileName = normalizeIdText(r.fileName ?? r.displayFileName ?? r.originalFileName);
        displayName = normalizeIdText(r.displayName ?? r.name ?? r.fileName ?? r.displayFileName);
        previewUrl = normalizeIdText(r.previewUrl ?? r.url ?? r.downloadUrl);
        downloadUrl = normalizeIdText(r.downloadUrl ?? r.url);
      }

      if (!attachmentId) continue;

      const descriptor: AttachmentFieldDescriptor = {
        kind: 'attachment',
        fieldType,
        fieldName,
        attachmentId,
      };
      if (ownerModel) descriptor.ownerModel = ownerModel;
      if (ownerRecordId) descriptor.ownerRecordId = ownerRecordId;
      if (fileName) descriptor.fileName = fileName;
      if (displayName) descriptor.displayName = displayName;
      if (previewUrl) descriptor.previewUrl = previewUrl;
      if (downloadUrl) descriptor.downloadUrl = downloadUrl;

      (item as any)[fieldName] = descriptor;
    }
  }
}

type AttachmentDescriptorEnrichDeps = {
  createModelStore: CreateModelStore;
};

function isAttachmentDescriptor(value: unknown): value is AttachmentFieldDescriptor {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as AttachmentFieldDescriptor;
  return candidate.kind === 'attachment' && !!normalizeIdText(candidate.attachmentId);
}

type AttachmentBatchDescribeItem = {
  AttachmentId?: unknown;
  Descriptor?: {
    FileName?: unknown;
    MimeType?: unknown;
    DownloadUrl?: unknown;
    SizeBytes?: unknown;
  };
  DisplayName?: unknown;
  PreviewUrl?: unknown;
};

async function enrichBinaryImageDescriptors(
  store: ModelStore<any>,
  items: any[],
  deps: AttachmentDescriptorEnrichDeps = { createModelStore }
): Promise<void> {
  if (!Array.isArray(items) || items.length === 0) return;

  const fieldsMeta = store.metadata.fields || {};
  const descriptorFieldNames = Object.entries(fieldsMeta)
    .filter(([, meta]) => {
      const t = String((meta as any)?.type || '').toLowerCase();
      return t === 'binary' || t === 'image';
    })
    .map(([fieldName]) => fieldName);
  if (!descriptorFieldNames.length) return;

  const descriptors: AttachmentFieldDescriptor[] = [];
  const bindingIds = new Set<string>();

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    for (const fieldName of descriptorFieldNames) {
      const value = (item as any)[fieldName];
      if (!isAttachmentDescriptor(value)) continue;
      descriptors.push(value);
      bindingIds.add(value.attachmentId);
    }
  }

  if (!descriptors.length || !bindingIds.size) return;

  let bindingStore: ModelStore<any>;
  try {
    bindingStore = deps.createModelStore('document.Attachment');
  } catch {
    return;
  }

  const batchDescribe = (bindingStore as any)?.BatchDescribe;
  if (typeof batchDescribe !== 'function') {
    return;
  }

  let describeItems: AttachmentBatchDescribeItem[] = [];
  try {
    const response = await batchDescribe({
      AttachmentIds: Array.from(bindingIds),
    });
    describeItems = Array.isArray((response as any)?.Items) ? ((response as any).Items as AttachmentBatchDescribeItem[]) : [];
  } catch (e) {
    console.warn('[Executor] Failed to enrich binary/image descriptors via document.Attachment.BatchDescribe', e);
    return;
  }

  const describeByBindingId = new Map<
    string,
    {
      fileName?: string;
      displayName?: string;
      previewUrl?: string;
      mimeType?: string;
      downloadUrl?: string;
      sizeBytes?: number;
    }
  >();

  const queryToken = await resolveStorageQueryToken();

  for (const item of describeItems) {
    const bindingId = normalizeIdText(item?.AttachmentId);
    if (!bindingId) continue;

    const descriptorRaw = item?.Descriptor as
      | {
          FileName?: unknown;
          MimeType?: unknown;
          DownloadUrl?: unknown;
          SizeBytes?: unknown;
        }
      | undefined;
    const fileName = normalizeIdText(descriptorRaw?.FileName);
    const mimeType = normalizeIdText(descriptorRaw?.MimeType);
    const downloadUrl = normalizeIdText(descriptorRaw?.DownloadUrl);
    const displayName = normalizeIdText(item?.DisplayName) || fileName;
    const previewUrl = normalizeIdText(item?.PreviewUrl);
    const sizeRaw = descriptorRaw?.SizeBytes;
    const sizeNum = typeof sizeRaw === 'number' ? sizeRaw : Number(sizeRaw);
    const sizeBytes = Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : undefined;

    describeByBindingId.set(bindingId, {
      fileName,
      displayName,
      previewUrl,
      mimeType,
      downloadUrl,
      sizeBytes,
    });
  }

  for (const descriptor of descriptors) {
    const described = describeByBindingId.get(descriptor.attachmentId);

    if (!descriptor.fileName) {
      descriptor.fileName = described?.fileName;
    }

    if (!descriptor.displayName) {
      descriptor.displayName = described?.displayName || descriptor.fileName;
    }

    if (!descriptor.mimeType && described?.mimeType) {
      descriptor.mimeType = described.mimeType;
    }

    if (descriptor.sizeBytes == null && described?.sizeBytes != null) {
      descriptor.sizeBytes = described.sizeBytes;
    }

    if (descriptor.previewUrl) {
      descriptor.previewUrl = appendStorageQueryToken(descriptor.previewUrl, queryToken);
    }

    if (!descriptor.downloadUrl) {
      descriptor.downloadUrl = appendStorageQueryToken(
        described?.downloadUrl || `/_document/attachments/${descriptor.attachmentId}/content`,
        queryToken
      );
    } else {
      descriptor.downloadUrl = appendStorageQueryToken(descriptor.downloadUrl, queryToken);
    }

    const canPreview =
      descriptor.fieldType === 'image' ||
      String(described?.mimeType || '')
        .toLowerCase()
        .startsWith('image/');
    if (!descriptor.previewUrl && canPreview) {
      descriptor.previewUrl = appendStorageQueryToken(
        described?.previewUrl || described?.downloadUrl || `/_document/attachments/${descriptor.attachmentId}/content`,
        queryToken
      );
    }
  }
}

function withSelections(plan: QueryPlan, storeId: string): QueryPlan {
  if (plan.kind === 'search' || plan.kind === 'browse') {
    const paths = exportFieldSelection(storeId);
    const fieldSel = pathsToFieldSelection(paths);
    // Search and browse plans do not need metrics and must always include the root Id.
    return { ...plan, params: { ...plan.params, fields: ensureRootId(fieldSel) } };
  }
  if (plan.kind === 'readGroup' || plan.kind === 'readGroupCount') {
    const metrics = exportMetrics(storeId);
    // Convert MetricSpec values into the ReadGroupOptions.fields structure.
    const fieldAggs = metrics.map(m => ({ field: m.field, agg: m.agg, alias: m.alias }));
    // Drop legacy metrics and use fields instead.
    const { metrics: _oldMetrics, ...rest } = plan.params || {};
    return { ...plan, params: { ...rest, fields: fieldAggs } };
  }
  return plan;
}

async function call(plan: QueryPlan, store: ModelStore<any>): Promise<any> {
  switch (plan.kind) {
    case 'search': {
      const { condition, fields, orderBy, limit, offset, relationConditionSource } = plan.params || {};
      const soft = resolveSoftDeleteOptions({ condition });
      const searchFields =
        soft?.withDeleted || storeHasDeletedAtField(store)
          ? ensureDeletedAtInFieldSelection(fields)
          : fields;
      // FE OrderByState uses `direction`; repository Search expects `order`.
      const options = {
        fields: searchFields,
        orderBy: toRpcOrderBy(orderBy) as any,
        limit,
        offset,
        relationConditionSource,
        ...soft,
      };
      // `return await` so QuickJS adopts rejections (bare `return promise` can unhandle).
      return await store.Search!(condition ?? [], options);
    }
    case 'count': {
      const { condition, relationConditionSource } = plan.params || {};
      const soft = resolveSoftDeleteOptions({ condition });
      const options = {
        ...(relationConditionSource ? { relationConditionSource } : {}),
        ...soft,
      };
      return await store.Count!(
        condition ?? [],
        Object.keys(options).length > 0 ? options : undefined
      );
    }
    case 'readGroup': {
      const { groupby, condition, fields, orderBy, limit, offset, withDeleted } = plan.params || {};
      const gbArray: any[] = Array.isArray(groupby) ? groupby : groupby ? [groupby] : [];
      const cond = Array.isArray(condition) || !condition ? (condition ?? []) : condition;
      const softFromGroups = resolveSoftDeleteOptions({ condition: cond, groups: gbArray });
      const soft =
        withDeleted === true || softFromGroups?.withDeleted
          ? { withDeleted: true as const }
          : undefined;
      const opts = { fields, orderBy: toRpcOrderBy(orderBy) as any, limit, offset, ...soft };
      return await store.ReadGroup!(gbArray, cond, opts);
    }
    case 'readGroupCount': {
      const { groupby, condition, fields, withDeleted } = plan.params || {};
      const gbArray: any[] = Array.isArray(groupby) ? groupby : groupby ? [groupby] : [];
      const cond = Array.isArray(condition) || !condition ? (condition ?? []) : condition;
      const softFromGroups = resolveSoftDeleteOptions({ condition: cond, groups: gbArray });
      const soft =
        withDeleted === true || softFromGroups?.withDeleted
          ? { withDeleted: true as const }
          : undefined;
      const opts = { fields, ...soft };
      return await store.ReadGroupCount!(gbArray, cond, opts);
    }
    case 'browse': {
      const { id, fields, withDeleted } = plan.params || {};
      const browseFields = storeHasDeletedAtField(store)
        ? ensureDeletedAtInFieldSelection(fields)
        : fields;
      return await store.Browse!(id, browseFields, withDeleted ? { withDeleted: true } : undefined);
    }
  }
}

function toRecordRows(items: any[]): RecordRow[] {
  return (items || []).map(rec => ({ kind: 'record', key: String(rec?.Id ?? Math.random()), payload: rec }));
}

function toGroupRows(groups: any[]): GroupRow[] {
  return (groups || []).map((g, i): GroupRow => {
    const isNew = g && typeof g === 'object' && 'keys' in g && 'labels' in g;
    if (isNew) {
      const aliases = Object.keys((g as any).keys || {}).sort();
      const composite = aliases.map(a => String((g as any).keys[a])).join('|');
      const firstAlias = aliases[0];
      const label = ((g as any).labels && (g as any).labels[firstAlias]) || composite || String(i);
      const stableKey = composite || String(i);
      const childrenRaw = Array.isArray((g as any).children) ? (g as any).children : [];
      const children: GroupRow[] = childrenRaw.length ? toGroupRows(childrenRaw) : [];
      return {
        kind: 'group',
        key: stableKey,
        depth: (g as any).depth ?? 0,
        label,
        count: typeof (g as any).count === 'number' ? (g as any).count : undefined,
        metrics: (g as any).metrics || {},
        __condition: (g as any).condition,
        keys: (g as any).keys || {},
        labels: (g as any).labels || {},
        children: children.length ? children : undefined,
        raw: g,
      };
    }
    const derivedKey = (g as any).key || (g as any).id || ((g as any).__condition ? JSON.stringify((g as any).__condition) : String(i));
    let label: string | undefined = (g as any).label ?? (g as any).value ?? (g as any).name;
    if (!label) label = derivedKey.includes('{') ? String(i) : String(derivedKey);
    return {
      kind: 'group',
      key: derivedKey,
      depth: (g as any).depth ?? 0,
      label,
      count: typeof (g as any).count === 'number' ? (g as any).count : typeof (g as any).__count === 'number' ? (g as any).__count : undefined,
      metrics: (g as any).metrics,
      __condition: (g as any).__condition ?? (g as any).condition,
      children: Array.isArray((g as any).children) ? toGroupRows((g as any).children) : undefined,
      raw: g,
    } as GroupRow;
  });
}

export async function execute(
  bundle: PlanBundle,
  store: ModelStore<any>,
  uiView?: string,
  options?: { signal?: AbortSignal; createModelStore?: CreateModelStore }
): Promise<DataSetSnapshot> {
  const storeId: string = store.storeId;
  const main = withSelections(bundle.main, storeId);
  const aux = bundle.auxiliary?.map(p => withSelections(p, storeId)) ?? [];
  const storeDeps: ExecutorStoreDeps = {
    createModelStore: options?.createModelStore ?? createModelStore,
  };
  // Removed debug logging for execution plans

  // Early abort check
  if (options?.signal?.aborted) {
    throw Object.assign(new Error('AbortError'), { name: 'AbortError', code: 'ABORT_ERR' });
  }

  const [mainRes, ...auxRes] = await Promise.all([call(main, store), ...aux.map(p => call(p, store))]);

  if (main.kind === 'browse') {
    const rec = Array.isArray(mainRes) ? mainRes[0] : mainRes;
    // Keep browse decoding consistent with search decoding.
    if (rec) {
      await hydrateManyToOneIds(store, [rec], storeDeps);
      await hydrateManyToManyIds(store, [rec], storeDeps);
      decodeBinaryImageFields(store, [rec]);
      await enrichBinaryImageDescriptors(store, [rec], storeDeps);
      normalizeRelationProjectionPayload([rec]);
    }
    const rows = rec ? toRecordRows([rec]) : [];
    return { kind: 'search', rows, total: rows.length, planHash: main.hash, ts: Date.now(), uiView };
  }
  if (main.kind === 'readGroup') {
    const groups = Array.isArray(mainRes) ? mainRes : (mainRes?.groups ?? []);
    const total = typeof auxRes[0] === 'number' ? auxRes[0] : (mainRes?.total ?? undefined);
    const rows = toGroupRows(groups);
    // ManyToOneId display names are frontend-only: rewrite group labels without changing keys.
    await hydrateGroupRefLabels(store, rows, storeDeps);
    return { kind: 'group', rows, total, planHash: main.hash, ts: Date.now(), uiView };
  }
  // search
  const items = Array.isArray(mainRes) ? mainRes : (mainRes?.items ?? []);

  // Hydrate reference fields before normalization for top-level fields.
  await hydrateManyToOneIds(store, items, storeDeps);
  await hydrateManyToManyIds(store, items, storeDeps);

  // Decode binary and image fields into descriptors for field-view components.
  decodeBinaryImageFields(store, items);
  await enrichBinaryImageDescriptors(store, items, storeDeps);

  normalizeRelationProjectionPayload(items);
  const total = typeof auxRes[0] === 'number' ? auxRes[0] : (mainRes?.total ?? items.length);
  const rows = toRecordRows(items);
  return { kind: 'search', rows, total, planHash: main.hash, ts: Date.now(), uiView };
}

export const __decodeBinaryImageFieldsForTest = decodeBinaryImageFields;
export const __enrichBinaryImageDescriptorsForTest = enrichBinaryImageDescriptors;
export const __hydrateGroupRefLabelsForTest = hydrateGroupRefLabels;
