// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '../metadata/storage';
import { getReadonlyCtx } from '../../runtime/context/scope';
import { applyFieldColumnDefaults } from './model_default';
import { lookupFieldDefaultModel } from './field_default_lookup';
import { loadEffectivePropertySchema } from './properties_resolve';
import { normalizePropertiesMap } from './properties_types';
import type BaseModel from './model';
import type { ModelCtor } from './types';
import type { Insertable } from '../repository/types';
import type { ObjectRecord } from '../../../utils/types';

/**
 * Merge defaults for DefaultGet: payload → context `default_<Field>` → FieldDefault → `@Field({ default })`
 * → properties item defaults (PP3).
 * Only fills keys that are still `undefined` (explicit `null` is preserved).
 */
export async function runDefaultGetPipeline<T extends BaseModel>(
  ModelCtor: ModelCtor<T>,
  value: Partial<Insertable<T>>
): Promise<Partial<Insertable<T>>> {
  const result: ObjectRecord = { ...(value as ObjectRecord) };
  const meta = MetadataStorage.instance.getModelMetadata(ModelCtor);
  const fieldNames = [...meta.fields.keys()];

  const ctx = getReadonlyCtx() as ObjectRecord;
  for (const name of fieldNames) {
    if (result[name] !== undefined) continue;
    const key = `default_${name}`;
    if (Object.prototype.hasOwnProperty.call(ctx, key) && ctx[key] !== undefined) {
      result[name] = ctx[key];
    }
  }

  const application = String(meta.application || '').trim();
  if (application !== 'core') {
    const FieldDefaultCtor = lookupFieldDefaultModel(meta.application);
    if (!FieldDefaultCtor) {
      console.warn(`FIELD_DEFAULT_MODEL_MISSING app=${application || String(meta.application || '')}`);
    } else {
      let eff: ObjectRecord = {};
      try {
        const effRaw = await FieldDefaultCtor.GetEffective(String(meta.modelName || ''), fieldNames);
        eff = effRaw && typeof effRaw === 'object' ? (effRaw as ObjectRecord) : {};
      } catch (err) {
        // Do not block Create/DefaultGet when FieldDefault resolution fails (same posture as missing ctor).
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`FIELD_DEFAULT_GET_EFFECTIVE_FAILED app=${application} error=${message}`);
      }
      for (const name of fieldNames) {
        if (result[name] !== undefined) continue;
        if (eff[name] === undefined) continue;
        const fm = meta.fields.get(name);
        const modelField =
          fm?.type === 'DynamicRecord' ? String(fm.modelField || '').trim() : '';
        // Do not pair a saved default id with an explicitly different sibling model.
        if (
          modelField &&
          result[modelField] !== undefined &&
          result[modelField] !== eff[modelField]
        ) {
          continue;
        }
        result[name] = eff[name];
      }
    }
  }

  const withColumnDefaults = (await applyFieldColumnDefaults(
    ModelCtor,
    result as Partial<Insertable<T>>
  )) as ObjectRecord;

  for (const [fieldName, fm] of meta.fields) {
    if (!fm || fm.type !== 'properties') continue;
    try {
      const schema = await loadEffectivePropertySchema(ModelCtor, fieldName, withColumnDefaults);
      if (!schema.length) continue;
      const existing = normalizePropertiesMap(withColumnDefaults[fieldName]);
      let changed = false;
      const next = { ...existing };
      for (const item of schema) {
        if (next[item.name] !== undefined) continue;
        if (item.default === undefined) continue;
        next[item.name] = item.default;
        changed = true;
      }
      if (changed || withColumnDefaults[fieldName] === undefined) {
        withColumnDefaults[fieldName] = next;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`PROPERTIES_DEFAULT_GET_FAILED field=${fieldName} error=${message}`);
    }
  }

  return withColumnDefaults as Partial<Insertable<T>>;
}
