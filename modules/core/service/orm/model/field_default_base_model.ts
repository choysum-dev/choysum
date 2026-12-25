// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Field } from '../decorator/field';
import { SqlCompute } from '../decorator/sqlcompute';
import { MetadataStorage } from '../metadata/storage';
import type { FieldMetadata, FieldType } from '../metadata/field';
import type { ModelMetadata } from '../metadata/model';
import { raiseDomainError } from '@/core/service/error';
import { _lt } from '@/core/service/i18n_binder';
import { deleteReqStateKeysByPrefix, memoizeInReqState } from '../../runtime/context';
import {
  getOrInitRepositoryReqServiceState,
  getRepositoryCurrentReq,
  withRecordRuleAndFieldRuleBypass,
} from '../repository/authz';
import BaseModel from './model';
import { resolveEffectiveFieldDefaults } from './field_default_resolve';
import { resolveModelConstructor } from './model_registry';
import type { ModelCtor, RowOf } from './types';
import type { Insertable, QueryCondition, Updateable } from '../repository/types';
import { resolveChoysum } from '../../runtime/choysum_runtime';

/** Align Odoo: False→global; True→current; id→specific. */
export type FieldDefaultScopeDim = string | boolean | null | undefined;

export type FieldDefaultScopeOpts = {
  userId?: FieldDefaultScopeDim;
  companyId?: FieldDefaultScopeDim;
};

const SUPPORTED_DEFAULT_TYPES = new Set<FieldType>([
  'char',
  'varchar',
  'text',
  'html',
  'int',
  'bigint',
  'number',
  'decimal',
  'monetary',
  'boolean',
  'datetime',
  'date',
  'time',
  'jsonobject',
  'selection',
  'ManyToOne',
  'ManyToOneId',
  'Reference',
]);

const UNSUPPORTED_DEFAULT_TYPES = new Set<FieldType>([
  'OneToMany',
  'ManyToMany',
  'ManyToManyIds',
  'binary',
  'image',
]);

const ensuredUniqueIndexTables = new Set<string>();

function fail(code: string, message: string): never {
  raiseDomainError('core', code, message);
}

/** Request-memo key for GetEffective (§5.3). Fields filter is applied after cache hit. */
function fieldDefaultMemoKey(application: string, modelShort: string, userId: string | null, companyId: string | null): string {
  return `fieldDefault:${application}:${modelShort}:${userId ?? ''}:${companyId ?? ''}`;
}

function fieldDefaultReqState(): Record<string, unknown> | undefined {
  // Use repository req resolution so memo shares the same carrier as Model.sudo / authz bypass.
  return getOrInitRepositoryReqServiceState(getRepositoryCurrentReq()) as Record<string, unknown> | undefined;
}

/** Prefer the FieldDefault store application; fall back to the target model application. */
function resolveFieldDefaultApplication(
  ctor: ModelCtor,
  targetMeta?: ModelMetadata
): string {
  const fromStore = String(storeMeta(ctor).application || '').trim();
  if (fromStore) return fromStore;
  return String(targetMeta?.application || '').trim();
}

function invalidateFieldDefaultMemo(application: string, modelShort: string): void {
  const app = String(application || '').trim();
  const model = String(modelShort || '').trim();
  // Allow empty application: GetEffective may still key as `fieldDefault::model:...`.
  if (!model) return;
  deleteReqStateKeysByPrefix(fieldDefaultReqState(), `fieldDefault:${app}:${model}:`);
}

function resolveScopeDim(dim: FieldDefaultScopeDim, current: string | undefined, label: string): string | null {
  if (dim === undefined || dim === null || dim === false) return null;
  if (dim === true) {
    const id = String(current || '').trim();
    if (!id) {
      fail('FIELD_DEFAULT_INVALID_VALUE', `${label}=true requires a current ${label} in context`);
    }
    return id;
  }
  const id = String(dim).trim();
  if (!id) {
    fail('FIELD_DEFAULT_INVALID_VALUE', `${label} scope id cannot be empty`);
  }
  return id;
}

function scopeCondition(
  field: 'UserId' | 'CompanyId',
  value: string | null
): QueryCondition<FieldDefaultBaseModel> {
  return (value == null ? [field, 'is', null] : [field, '=', value]) as QueryCondition<FieldDefaultBaseModel>;
}

function storeMeta(ctor: ModelCtor) {
  return MetadataStorage.instance.getModelMetadata(ctor);
}

function resolveTargetModel(
  ctor: ModelCtor,
  modelShortName: string
): { ctor: ModelCtor; targetMeta: ModelMetadata } {
  const short = String(modelShortName || '').trim();
  if (!short) {
    fail('FIELD_DEFAULT_UNKNOWN_FIELD', 'model is required');
  }

  const meta = storeMeta(ctor);
  const application = String(meta.application || '').trim();
  if (!application || application === 'core') {
    fail('FIELD_DEFAULT_CROSS_APP_MODEL', 'FieldDefault store application is invalid');
  }

  const fullName = `${application}.${short}`;
  const Target = resolveModelConstructor(fullName) || resolveModelConstructor(short);
  if (!Target) {
    fail('FIELD_DEFAULT_CROSS_APP_MODEL', `Model ${short} is not registered`);
  }

  const targetMeta = MetadataStorage.instance.getModelMetadata(Target) as ModelMetadata;
  const targetApp = String(targetMeta.application || '').trim();
  if (targetApp !== application) {
    fail('FIELD_DEFAULT_CROSS_APP_MODEL', `Model ${short} does not belong to application ${application}`);
  }

  return { ctor: Target as ModelCtor, targetMeta };
}

function resolveTargetField(targetMeta: ModelMetadata, fieldName: string): FieldMetadata {
  const name = String(fieldName || '').trim();
  if (!name) {
    fail('FIELD_DEFAULT_UNKNOWN_FIELD', 'field is required');
  }
  const field = targetMeta.fields?.get?.(name);
  if (!field) {
    fail('FIELD_DEFAULT_UNKNOWN_FIELD', `Field ${name} is unknown on target model`);
  }
  const type = field.type as FieldType;
  if (UNSUPPORTED_DEFAULT_TYPES.has(type) || !SUPPORTED_DEFAULT_TYPES.has(type)) {
    fail('FIELD_DEFAULT_INVALID_VALUE', `Field type ${type} is not supported as a FieldDefault value`);
  }
  return field;
}

function normalizeStoredValue(field: FieldMetadata, value: unknown): unknown {
  if (value === undefined) {
    fail('FIELD_DEFAULT_INVALID_VALUE', 'Value is required');
  }
  const type = field.type as FieldType;
  if (type === 'ManyToOne' || type === 'ManyToOneId') {
    if (value == null) return null;
    if (typeof value === 'object' && 'Id' in value) {
      const id = String((value as { Id?: unknown }).Id ?? '').trim();
      if (!id) fail('FIELD_DEFAULT_INVALID_VALUE', 'ManyToOne default requires an Id');
      return id;
    }
    const id = String(value).trim();
    if (!id) fail('FIELD_DEFAULT_INVALID_VALUE', 'ManyToOne default requires an Id string');
    return id;
  }
  return value;
}

async function fieldDefaultStoreTableExists(dialect: string, table: string): Promise<boolean> {
  const db = resolveChoysum()?.db;
  // QuickJS bridge callables may not report typeof === 'function'; rely on presence + call.
  if (db == null || db.query == null) {
    // No probe available; allow the CREATE INDEX attempt.
    return true;
  }
  // Catalog probe interpolates a metadata-controlled table name; require a plain
  // identifier so dialect-specific escaping (e.g. MySQL backslash) cannot break out.
  const lit = String(table);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(lit)) {
    return true;
  }
  let sql = '';
  if (dialect === 'postgres' || dialect === 'postgresql') {
    sql = `SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = '${lit}' LIMIT 1`;
  } else if (dialect === 'mysql') {
    sql = `SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = '${lit}' LIMIT 1`;
  } else {
    sql = `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = '${lit}' LIMIT 1`;
  }
  try {
    const raw = await db.query(sql, '[]');
    const rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // Empty catalog hits may arrive as null (historical bridge marshal) or [].
    if (rows == null) {
      return false;
    }
    if (!Array.isArray(rows)) {
      // Unknown result shape — allow CREATE INDEX rather than falsely skipping.
      return true;
    }
    return rows.length > 0;
  } catch {
    // Probe failed — still try CREATE INDEX (existing best-effort path).
    return true;
  }
}

async function ensureScopeUniqueIndex(ctor: ModelCtor): Promise<void> {
  const meta = storeMeta(ctor);
  const table = typeof meta.tableName === 'function' ? String(meta.tableName()) : String(meta.tableName || '');
  if (!table || ensuredUniqueIndexTables.has(table)) return;

  const dialect = String(resolveChoysum()?.db?.dialectName || 'sqlite').toLowerCase();
  const indexName = `uidx_${table}_scope`;
  let ddl = '';
  if (dialect === 'postgres' || dialect === 'postgresql') {
    ddl = `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON ${table} (model, field, user_id, company_id) NULLS NOT DISTINCT`;
  } else {
    // SQLite / others: coalesce NULL to '' so NULL scopes collide.
    ddl = `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON ${table} (model, field, coalesce(user_id, ''), coalesce(company_id, ''))`;
  }

  try {
    const db = resolveChoysum()?.db;
    const exec = db?.execute;
    // QuickJS bridge callables may not report typeof === 'function'.
    if (exec == null || db == null) {
      return;
    }
    // Skip DDL when the store table is not migrated yet (unit-test apps, deferred schema).
    // Do not mark ensured: once the table appears, the next Set can create the index.
    if (!(await fieldDefaultStoreTableExists(dialect, table))) {
      return;
    }
    await exec.call(db, ddl, '[]');
    ensuredUniqueIndexTables.add(table);
  } catch (err) {
    // Best-effort: upsert path still enforces uniqueness in application logic.
    const message = String((err as { message?: unknown } | null | undefined)?.message ?? err).toLowerCase();
    const code = String((err as { code?: unknown } | null | undefined)?.code ?? '').toLowerCase();
    const transient =
      message.includes('database is locked') ||
      message.includes('database table is locked') ||
      message.includes('database is busy') ||
      message.includes('sqlite_busy') ||
      message.includes('locking protocol') ||
      message.includes('deadlock') ||
      message.includes('40p01') ||
      message.includes('serialization failure') ||
      message.includes('could not serialize access') ||
      code.includes('40001') ||
      code.includes('40p01');
    // Missing relation is not permanent: probe false-positives (or later migrations)
    // must still allow CREATE INDEX once the store table appears.
    const missingRelation =
      message.includes('no such table') ||
      message.includes('no such index') ||
      message.includes('does not exist');
    if (!transient && !missingRelation) {
      // Permanent DDL failure: avoid retrying CREATE INDEX on every later Set.
      ensuredUniqueIndexTables.add(table);
    }
  }
}

async function findExactRow<C extends ModelCtor>(
  ctor: C,
  model: string,
  field: string,
  userId: string | null,
  companyId: string | null
): Promise<RowOf<C> | undefined> {
  // Store lookup is not RecordRule-scoped (design §6.3); Method ACL gates Get/Set/Unset.
  const rows = await withRecordRuleAndFieldRuleBypass(async () =>
    ctor.Search(
      {
        And: [['Model', '=', model], ['Field', '=', field], scopeCondition('UserId', userId), scopeCondition('CompanyId', companyId)],
      } as never,
      { fields: ['Id', 'Model', 'Field', 'UserId', 'CompanyId', 'Value'] as never, limit: 2 }
    )
  );
  return ((rows && rows[0]) || undefined) as RowOf<C> | undefined;
}

/**
 * Per-application FieldDefault store base (no `@Model`, no table).
 * Thin app classes: `@Model('FieldDefault') export default class FieldDefault extends FieldDefaultBaseModel {}`
 */
export default class FieldDefaultBaseModel extends BaseModel {
  /**
   * Chrome title: Model.Field (no Name column).
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'core.model.FieldDefault.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<FieldDefaultBaseModel>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!('.', this.$sql.field('Model'), this.$sql.field('Field'));
  }

  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    index: true,
    string: _lt('Model', { scope: 'core.model.FieldDefault.fields' }),
    help: _lt('Short model name in this application.', {
      scope: 'core.model.FieldDefault.fields',
    }),
  })
  Model!: string;

  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    index: true,
    string: _lt('Field', { scope: 'core.model.FieldDefault.fields' }),
    help: _lt(
      'Field name on that model. One-to-many, many-to-many, binary, and image fields cannot have a default.',
      { scope: 'core.model.FieldDefault.fields' },
    ),
  })
  Field!: string;

  @Field({
    type: 'varchar',
    size: 64,
    index: true,
    string: _lt('User Id', { scope: 'core.model.FieldDefault.fields' }),
    help: _lt(
      'Leave empty to apply to every user. A user-specific row is preferred over company-only and global defaults.',
      { scope: 'core.model.FieldDefault.fields' },
    ),
  })
  UserId?: string | null;

  @Field({
    type: 'varchar',
    size: 64,
    index: true,
    string: _lt('Company Id', { scope: 'core.model.FieldDefault.fields' }),
    help: _lt(
      'Leave empty to apply in every company. When several rows match, the user-and-company row wins, then user only, then company only, then the global row.',
      { scope: 'core.model.FieldDefault.fields' },
    ),
  })
  CompanyId?: string | null;

  @Field({
    type: 'jsonobject',
    notNull: true,
    string: _lt('Value', { scope: 'core.model.FieldDefault.fields' }),
    help: _lt('JSON value for that field. A many-to-one default stores the related record id.', {
      scope: 'core.model.FieldDefault.fields',
    }),
  })
  Value!: unknown;

  /**
   * Upsert a default for an exact user/company scope (Odoo `ir.default.set`).
   */
  static async Set<C extends ModelCtor>(
    this: C,
    model: string,
    field: string,
    value: unknown,
    opts?: FieldDefaultScopeOpts
  ): Promise<void> {
    const { targetMeta } = resolveTargetModel(this, model);
    const fieldDef = resolveTargetField(targetMeta, field);
    const stored = normalizeStoredValue(fieldDef, value);
    const userId = resolveScopeDim(opts?.userId, this.userId, 'userId');
    const companyId = resolveScopeDim(opts?.companyId, this.companyId, 'companyId');
    const modelShort = String(model).trim();
    const fieldName = String(field).trim();

    await ensureScopeUniqueIndex(this);

    // Method ACL gates Set; store rows are not RecordRule-scoped (design §6.3).
    try {
      await withRecordRuleAndFieldRuleBypass(async () => {
        await this.withSavepoint(async () => {
          const existing = await findExactRow(this, modelShort, fieldName, userId, companyId);
          if (existing?.Id) {
            await this.UpdateById(existing.Id, { Value: stored } as never);
            return;
          }
          await this.Create({
            Model: modelShort,
            Field: fieldName,
            UserId: userId,
            CompanyId: companyId,
            Value: stored,
          } as never);
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Map only uniqueness violations — not every "constraint" failure (FK, NOT NULL, …).
      if (/unique constraint|unique index|duplicate key|UNIQUE constraint failed/i.test(msg)) {
        fail('FIELD_DEFAULT_SCOPE_CONFLICT', `FieldDefault scope conflict for ${modelShort}.${fieldName}`);
      }
      throw err;
    }
    invalidateFieldDefaultMemo(resolveFieldDefaultApplication(this, targetMeta), modelShort);
  }

  /**
   * Read the exact-scope default (Odoo `ir.default._get`). Missing → undefined.
   */
  static async Get<C extends ModelCtor>(
    this: C,
    model: string,
    field: string,
    opts?: FieldDefaultScopeOpts
  ): Promise<unknown | undefined> {
    const { targetMeta } = resolveTargetModel(this, model);
    resolveTargetField(targetMeta, field);
    const userId = resolveScopeDim(opts?.userId, this.userId, 'userId');
    const companyId = resolveScopeDim(opts?.companyId, this.companyId, 'companyId');
    const row = await findExactRow(this, String(model).trim(), String(field).trim(), userId, companyId);
    return row ? (row as FieldDefaultBaseModel).Value : undefined;
  }

  /**
   * Effective defaults for the current request identity (Odoo `_get_model_defaults`).
   * Memoized per request (§5.3); candidate Search runs under sudo (§7.3).
   */
  static async GetEffective<C extends ModelCtor>(
    this: C,
    model: string,
    fields?: string[]
  ): Promise<Record<string, unknown>> {
    const { targetMeta } = resolveTargetModel(this, model);
    const modelShort = String(model).trim();
    const application = resolveFieldDefaultApplication(this, targetMeta);
    const uid = String(this.userId || '').trim() || null;
    const companyId = String(this.companyId || '').trim() || null;
    const memoKey = fieldDefaultMemoKey(application, modelShort, uid, companyId);

    const fullRaw = await memoizeInReqState(fieldDefaultReqState(), memoKey, async () => {
      // Load all candidate rows for this model+identity (field filter applied after memo).
      const and: QueryCondition<FieldDefaultBaseModel>[] = [['Model', '=', modelShort]];
      and.push({
        Or: [scopeCondition('UserId', null), ...(uid ? ([['UserId', '=', uid]] as QueryCondition<FieldDefaultBaseModel>[]) : [])],
      });
      if (companyId) {
        and.push({ Or: [scopeCondition('CompanyId', null), ['CompanyId', '=', companyId]] });
      } else {
        and.push(scopeCondition('CompanyId', null));
      }

      // Silent RR+FR bypass (no Model.sudo audit); pipeline/internal read channel, §7.3.
      const rows = await withRecordRuleAndFieldRuleBypass(async () =>
        this.Search(
          { And: and } as never,
          { fields: ['Id', 'Field', 'UserId', 'CompanyId', 'Value'] as never }
        )
      );
      return resolveEffectiveFieldDefaults(rows || []);
    });
    const full = fullRaw && typeof fullRaw === 'object' ? fullRaw : {};

    const allowNames =
      fields && fields.length ? fields.map(String) : [...(targetMeta.fields?.keys?.() || [])].map(String);
    if (!allowNames.length) return {};

    const allow = new Set(allowNames);
    const out: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(full)) {
      if (allow.has(name) && value !== undefined) out[name] = value;
    }
    return out;
  }

  /**
   * Delete the exact-scope default row when present.
   */
  static async Unset<C extends ModelCtor>(
    this: C,
    model: string,
    field: string,
    opts?: FieldDefaultScopeOpts
  ): Promise<void> {
    const { targetMeta } = resolveTargetModel(this, model);
    resolveTargetField(targetMeta, field);
    const userId = resolveScopeDim(opts?.userId, this.userId, 'userId');
    const companyId = resolveScopeDim(opts?.companyId, this.companyId, 'companyId');
    const modelShort = String(model).trim();
    const row = await findExactRow(this, modelShort, String(field).trim(), userId, companyId);
    if (row?.Id) {
      // Method ACL gates Unset when exposed; store delete is not RecordRule-scoped (§6.3).
      await withRecordRuleAndFieldRuleBypass(async () => {
        await this.DeleteById(row.Id);
      });
      invalidateFieldDefaultMemo(resolveFieldDefaultApplication(this, targetMeta), modelShort);
    }
  }
}

/** Test-only: clear process-local unique-index DDL cache. */
export function __resetFieldDefaultUniqueIndexTablesForTest(): void {
  ensuredUniqueIndexTables.clear();
}

/** Test-only: exercise memo invalidation guards. */
export function __invalidateFieldDefaultMemoForTest(application: string, modelShort: string): void {
  invalidateFieldDefaultMemo(application, modelShort);
}
