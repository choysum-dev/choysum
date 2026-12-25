// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Field } from '../decorator/field';
import { SqlCompute } from '../decorator/sqlcompute';
import { MetadataStorage } from '../metadata/storage';
import { raiseDomainError } from '@/core/service/error';
import { _lt } from '@/core/service/i18n_binder';
import { memoizeInReqState } from '../../runtime/context';
import {
  getOrInitRepositoryReqServiceState,
  getRepositoryCurrentReq,
} from '../repository/authz';
import BaseModel from './model';
import type { ModelCtor } from './types';
import type { ModelConstructor } from '../../../rpc/types';

/** Minimal surface for `pool<AppSettingModelCtor>('AppSetting')` typing. */
export type AppSettingModelCtor = ModelConstructor & {
  Get(key: string, defaultValue?: string | null): Promise<string | null>;
  Set(key: string, value: string | null | undefined): Promise<string | null>;
};

function fail(code: string, message: string): never {
  raiseDomainError('core', code, message);
}

function storeMeta(ctor: ModelCtor) {
  return MetadataStorage.instance.getModelMetadata(ctor);
}

function storeApplication(ctor: ModelCtor): string {
  return String(storeMeta(ctor)?.application || '').trim();
}

/** Empty/`core` stores are invalid. Hard-delete requires softDelete: false. */
function resolveWritableApplication(ctor: ModelCtor): string {
  const meta = storeMeta(ctor);
  const application = String(meta?.application || '').trim();
  if (!application || application === 'core') {
    fail('APP_SETTING_APPLICATION_INVALID', 'AppSetting store application must be a non-core application');
  }
  if (meta.softDelete !== false) {
    fail(
      'APP_SETTING_SOFT_DELETE',
      'AppSetting model must set softDelete: false so Set(key, null) hard-deletes and unique keys can be reused'
    );
  }
  return application;
}

function normalizeKey(key: string): string {
  const k = String(key ?? '').trim();
  if (!k) {
    fail('APP_SETTING_INVALID_KEY', 'AppSetting key must not be empty');
  }
  return k;
}

function appSettingMemoKey(application: string, key: string): string {
  return `appSetting:${application}:${key}`;
}

function appSettingReqState(): Record<string, unknown> | undefined {
  return getOrInitRepositoryReqServiceState(getRepositoryCurrentReq()) as Record<string, unknown> | undefined;
}

function invalidateAppSettingMemo(application: string, key: string): void {
  const app = String(application || '').trim();
  const k = String(key || '').trim();
  if (!app || !k) return;
  const state = appSettingReqState();
  // Exact key only — prefix delete would also drop siblings like `foo` vs `foo_bar`.
  if (state) delete state[appSettingMemoKey(app, k)];
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err);
  return /unique constraint|unique index|duplicate key|UNIQUE constraint failed/i.test(msg);
}

async function findByKey(
  ctor: ModelCtor,
  key: string
): Promise<{ Id?: string; Key?: string; Value?: string } | undefined> {
  const rows = await (ctor as ModelCtor<AppSettingBaseModel>).Search(
    { And: [['Key', '=', key]] },
    { fields: ['Id', 'Key', 'Value'], limit: 2 }
  );
  return (rows && rows[0]) || undefined;
}

/**
 * Per-application AppSetting store base (no `@Model`, no table).
 *
 * Thin app classes (hand-written or C2):
 * `@Model('AppSetting', { softDelete: false }) export default class AppSetting extends AppSettingBaseModel {}`
 *
 * `softDelete: false` is required so `Set(key, null)` hard-deletes and unique `key` can be reused.
 * Access via `SomeModel.pool<AppSettingModelCtor>('AppSetting').Get/Set` — do not import C2 thin classes.
 */
export default class AppSettingBaseModel extends BaseModel {
  /**
   * Chrome title: setting key (no Name column).
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'core.model.AppSetting.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<AppSettingBaseModel>('DisplayName')
  sqlDisplayName() {
    return this.$sql.field('Key');
  }

  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    unique: true,
    index: true,
    string: _lt('Key', { scope: 'core.model.AppSetting.fields' }),
    help: _lt(
      'Parameter name inside this application. Do not prefix it with the application name. Each key can appear only once.',
      { scope: 'core.model.AppSetting.fields' },
    ),
  })
  Key!: string;

  @Field({
    type: 'text',
    notNull: true,
    string: _lt('Value', { scope: 'core.model.AppSetting.fields' }),
    help: _lt(
      'Always stored as text. Delete the row to clear the parameter; later reads then use the default for that parameter.',
      { scope: 'core.model.AppSetting.fields' },
    ),
  })
  Value!: string;

  /**
   * Read setting by key. Missing row → `defaultValue` (default `null`).
   * Memoized per request on `(application, key)`.
   */
  static async Get<C extends ModelCtor>(
    this: C,
    key: string,
    defaultValue: string | null = null
  ): Promise<string | null> {
    const k = normalizeKey(key);
    const application = storeApplication(this);
    if (!application || application === 'core') {
      return defaultValue;
    }
    if (storeMeta(this).softDelete !== false) {
      fail(
        'APP_SETTING_SOFT_DELETE',
        'AppSetting model must set softDelete: false so Set(key, null) hard-deletes and unique keys can be reused'
      );
    }

    const memoKey = appSettingMemoKey(application, k);
    const found = await memoizeInReqState(appSettingReqState(), memoKey, async () => {
      const row = await findByKey(this, k);
      if (!row) return { miss: true as const };
      return { miss: false as const, value: String(row.Value ?? '') };
    });

    if (!found || (found as { miss?: boolean }).miss) {
      return defaultValue;
    }
    return (found as { value: string }).value;
  }

  /**
   * Upsert setting. `null`/`undefined` → hard-delete row when present; returns previous value or `null`.
   */
  static async Set<C extends ModelCtor>(
    this: C,
    key: string,
    value: string | null | undefined
  ): Promise<string | null> {
    const k = normalizeKey(key);
    const application = resolveWritableApplication(this);

    const existing = await findByKey(this, k);
    const previous = existing ? String(existing.Value ?? '') : null;

    if (value === null || value === undefined) {
      if (existing?.Id) {
        await this.DeleteById(existing.Id);
      }
      invalidateAppSettingMemo(application, k);
      return previous;
    }

    const stored = String(value);
    const store = this as unknown as ModelCtor<AppSettingBaseModel>;
    if (existing?.Id) {
      if (previous === stored) {
        invalidateAppSettingMemo(application, k);
        return previous;
      }
      await store.UpdateById(existing.Id, { Value: stored });
      invalidateAppSettingMemo(application, k);
      return previous;
    }

    try {
      await store.Create({ Key: k, Value: stored });
    } catch (err) {
      // Concurrent Create on the same absent key: unique hit → reload and update.
      if (!isUniqueConstraintError(err)) throw err;
      const raced = await findByKey(this, k);
      if (!raced?.Id) throw err;
      const racedPrevious = String(raced.Value ?? '');
      if (racedPrevious !== stored) {
        await store.UpdateById(raced.Id, { Value: stored });
      }
      invalidateAppSettingMemo(application, k);
      return racedPrevious;
    }
    invalidateAppSettingMemo(application, k);
    return previous;
  }
}

/** Test-only: exercise memo invalidation edge cases (empty keys / no req state). */
export function __invalidateAppSettingMemoForTest(application: string, key: string): void {
  invalidateAppSettingMemo(application, key);
}

/** Test-only: unique-constraint message matcher used by Set race recovery. */
export function __isUniqueConstraintErrorForTest(err: unknown): boolean {
  return isUniqueConstraintError(err);
}
