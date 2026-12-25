// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Field, SqlCompute } from '../decorator';
import type {
  QueryCondition,
  UntypedQueryCondition,
  Operator,
  SearchOptions,
  Insertable,
  Updateable,
  FieldSelection,
  PartialOrProjected,
  RowOrProjected,
  SoftDeleteOptions,
  ReadGroupOptions,
  ReadGroupResult,
  ReadGroupCountOptions,
  GroupBySpec,
  SelectResult,
} from '../repository/types';
import { EntityConverter } from '../utils/converter';
import type { OnchangeTrigger, SelectExpressionAtom, SelectExpressionValue, SelectSubqueryBuilder } from '../metadata/field';
import type { ModelCtor, RowOf } from './types';
import type { OnchangeDraft, OnchangeResult } from '../../runtime/onchange/types';
import type { Context } from '../../runtime/context';
import type { ObjectRecord } from '../../../utils/types';
import { _t, _lt } from '@/core/service/i18n_binder';
import { MetadataStorage, getEffectiveConstraints, getEffectiveOnchange } from '../metadata/storage';
import type { EffectiveConstraintMeta, EffectiveOnchangeMeta } from '../metadata';
import {
  getModelContext,
  getModelCompanyId,
  getModelCompanyIds,
  getModelLang,
  getModelTimezone,
  getModelCompanyTimezone,
  getModelUserId,
  withModelContext,
  withModelUser,
  withModelCompany,
  withModelElevate,
  getInstanceModelContext,
  getInstanceModelCompanyId,
  getInstanceModelCompanyIds,
  getInstanceModelLang,
  getInstanceModelTimezone,
  getInstanceModelCompanyTimezone,
  getInstanceModelUserId,
  withInstanceModelContext,
  withInstanceModelUser,
  withInstanceModelCompany,
  withInstanceModelElevate,
} from './model_context_facade';
import type { WithCompanyTarget } from '../../runtime/context';
import {
  updateModelInstance,
  deleteModelInstance,
  loadModelInstance,
  reloadModelInstance,
  toTransportObject as toTransportObjectExternal,
} from './model_instance';
import { browseModel, browseManyModels, searchModels, countModels, readGroupedModels, countGroupedModels } from './model_read_facade';
import { withModelSavepoint, hydrateModelFacade, toPlainObject as toPlainObjectExternal, toEntity as toEntityExternal } from './model_edge_facade';
import { runModelOnchange } from './model_runtime_service_facade';
import { pool as poolModel, dial as dialService } from './model_pool';
import type { ModelConstructor, ModelCtorOrMissingSentinel, ModelService } from '../../../rpc/types';
import { runDefaultGetPipeline } from './model_default_get_pipeline';
import { deleteModels, deleteModelById } from './model_delete_service_facade';
import { restoreModels, restoreModelById } from './model_restore_service_facade';
import { createModel, createManyModels } from './model_create_service_facade';
import { copyModel, type CopyOptions } from './model_copy';
import { nameSearchModels } from './model_namesearch';
import { nameCreateModels, type NameCreateOptions } from './model_namecreate';
import { updateModels, updateModelById } from './model_update_service_facade';
import { fieldsGetModels, type FieldsGetFieldMeta } from './model_fields_get_facade';
import {
  getModelFieldTranslations,
  updateModelFieldTranslations,
  type FieldTranslationsMap,
} from './model_field_translations';
import {
  getModelFieldCompanyValues,
  updateModelFieldCompanyValues,
  type FieldCompanyValuesMap,
} from './model_field_company_values';
import { resolveProperties, type ResolvePropertiesOptions } from './properties_resolve';
import type { ResolvedPropertyItem } from './properties_types';
import { currentBridgeFrame } from '../../runtime/compute/bridge';

// Delegated implementation.

type ModelLoadFieldSelection = FieldSelection<ObjectRecord>;

/** Bind collection `this` to the facade ctor that includes BaseModel statics. */
function asCollectionCtor<C extends ModelCtor>(ctor: C): ModelCtor<RowOf<C>> {
  return ctor as unknown as ModelCtor<RowOf<C>>;
}

function asRow<C extends ModelCtor>(row: BaseModel): RowOf<C> {
  return row as RowOf<C>;
}

function asRows<C extends ModelCtor>(rows: BaseModel[]): RowOf<C>[] {
  return rows as RowOf<C>[];
}

function asPartialRows<C extends ModelCtor>(rows: Partial<BaseModel>[]): Partial<RowOf<C>>[] {
  return rows as Partial<RowOf<C>>[];
}

function asPartialRow<C extends ModelCtor>(row: Partial<BaseModel>): Partial<RowOf<C>> {
  return row as Partial<RowOf<C>>;
}


export type SqlComputeCtx<TModel extends BaseModel = BaseModel> = {
  field: {
    (path: string): SelectExpressionValue;
    <T extends BaseModel>(model: ModelCtor<T>, path: string): SelectExpressionValue;
  };
  fieldExist: {
    (path: string): boolean;
    <T extends BaseModel>(model: ModelCtor<T>, path: string): boolean;
  };
  model?: ModelCtor<TModel>;
  str: {
    concat: (...items: Array<SelectExpressionValue | string>) => SelectExpressionAtom;
    concatWs?: (separator: string, ...items: Array<SelectExpressionValue | string>) => SelectExpressionAtom;
    lower: (value: SelectExpressionValue | string) => SelectExpressionAtom;
  };
  col: (table: string, column: string) => SelectExpressionAtom;
  selectFrom: (table: string) => SelectSubqueryBuilder;
};

export type SearchCtx<TModel extends BaseModel = BaseModel> = {
  field: <K extends Extract<keyof TModel, string>>(name: K) => string;
  op: () => Operator;
  value: <V = unknown>() => V;
  and: (clauses: UntypedQueryCondition[]) => UntypedQueryCondition;
  or: (clauses: UntypedQueryCondition[]) => UntypedQueryCondition;
  cmp: (left: unknown, op: Operator, right: unknown) => UntypedQueryCondition;
  readonly dialect: string;
};

export type InverseCtx<TModel extends BaseModel = BaseModel> = {
  value: <V = unknown>() => V;
  writePath: (path: string, value: unknown) => void;
  readPath: (path: string) => unknown;
  record: TModel;
};

export type DecoratorRuntimeBridge<TModel extends BaseModel = BaseModel> = {
  readonly $sql: SqlComputeCtx<TModel>;
  readonly $search: SearchCtx<TModel>;
  readonly $inverse: InverseCtx<TModel>;
};

/**
 * BaseModel exposes the caller-facing ORM facade shared by runtime models.
 * It provides request context accessors, persistence helpers, query entry points,
 * and serialization helpers while delegating implementation details to dedicated services.
 */
class BaseModel {
  /**
   * Returns the request context for the current static model call.
   */
  static get ctx(): Context {
    return getModelContext();
  }

  /**
   * Returns the request context bound to this model instance.
   */
  get ctx(): Context {
    return getInstanceModelContext(this);
  }

  /**
   * Returns the active company Id from the current request scope.
   */
  static get companyId(): string | undefined {
    return getModelCompanyId();
  }

  /**
   * Returns the active company Id for this model instance.
   */
  get companyId(): string | undefined {
    return getInstanceModelCompanyId(this);
  }

  /**
   * Returns all enabled company Ids from the current request scope.
   */
  static get companyIds(): string[] {
    return getModelCompanyIds();
  }

  /**
   * Returns all enabled company Ids for this model instance.
   */
  get companyIds(): string[] {
    return getInstanceModelCompanyIds(this);
  }

  /**
   * Returns the current request language.
   */
  static get lang(): string | undefined {
    return getModelLang();
  }

  /**
   * Returns the current language for this model instance.
   */
  get lang(): string | undefined {
    return getInstanceModelLang(this);
  }

  /**
   * Display timezone for the current request (`ctx.tz`).
   *
   * Used for UI wall-clock / ReadGroup day buckets — not an automatic
   * Search/Browse/Create/Update translation layer for datetime wire values (always UTC).
   */
  static get tz(): string | undefined {
    return getModelTimezone();
  }

  /**
   * Display timezone for this model instance (`ctx.tz`).
   *
   * Same semantics as {@link BaseModel.tz}: not an ORM datetime codec.
   */
  get tz(): string | undefined {
    return getInstanceModelTimezone(this);
  }

  /**
   * Company business timezone (`ctx.companyTz`) for day-boundary helpers.
   *
   * Prefer this (or explicit helpers) for posting defaults / period close — not for list wall-clock display.
   */
  static get companyTz(): string | undefined {
    return getModelCompanyTimezone();
  }

  /**
   * Company business timezone for this model instance (`ctx.companyTz`).
   */
  get companyTz(): string | undefined {
    return getInstanceModelCompanyTimezone(this);
  }

  /**
   * Returns the current request user Id.
   */
  static get userId(): string | undefined {
    return getModelUserId();
  }

  /**
   * Returns the current user Id for this model instance.
   */
  get userId(): string | undefined {
    return getInstanceModelUserId(this);
  }

  /**
   * Bridge slot for @SqlCompute runtime context (wired in runtime phase).
   */
  get $sql(): SqlComputeCtx<this> {
    return currentBridgeFrame<SqlComputeCtx<this>>(this, 'sql');
  }

  /**
   * Bridge slot for @Search runtime context (wired in runtime phase).
   */
  get $search(): SearchCtx<this> {
    return currentBridgeFrame<SearchCtx<this>>(this, 'search');
  }

  /**
   * Bridge slot for @Inverse runtime context (wired in runtime phase).
   */
  get $inverse(): InverseCtx<this> {
    return currentBridgeFrame<InverseCtx<this>>(this, 'inverse');
  }

  /**
   * Returns the current request user Id, throwing when no user identity
   * can be resolved.
   */
  static ensureUserId(): string {
    const id = String(this.userId || '').trim();
    if (!id) {
      throw new Error(_t('current user is required', { scope: 'service/orm/model/model' }));
    }
    return id;
  }

  /**
   * Returns the active company Id, throwing when no company is in scope.
   */
  static ensureCompanyId(): string {
    const id = String(this.companyId || '').trim();
    if (!id) {
      throw new Error(_t('current company is required', { scope: 'service/orm/model/model' }));
    }
    return id;
  }

  /**
   * Same-app typed resolve: `${this.application}.${shortName}` → Model ctor.
   *
   * Not `globalThis.pool`. Does not cross applications. See {@link pool}.
   */
  static pool<C extends ModelConstructor = never>(
    this: ModelCtor,
    shortName: string
  ): ModelCtorOrMissingSentinel<C> {
    const app = String(MetadataStorage.instance.getModelMetadata(this)?.application || '').trim();
    return poolModel<C>(app, shortName);
  }

  /**
   * Cross-app service dial (alias of createServiceByModel). Returns a service
   * instance — not a Model ctor. Full name `app.Model` required. Does not read
   * `this.application` and does not imply network RPC.
   * Callers must pass the model ctor type argument.
   */
  static dial<C extends ModelConstructor = never>(fullModelName: string): ModelService<C> {
    return dialService<C>(fullModelName);
  }

  /**
   * Returns the resolved effective constraints for the calling model constructor.
   */
  static getEffectiveConstraints<C extends ModelCtor>(this: C): EffectiveConstraintMeta[] {
    return getEffectiveConstraints(this);
  }

  /**
   * Returns the resolved effective onchange handlers for the calling model constructor.
   */
  static getEffectiveOnchange<C extends ModelCtor>(this: C): EffectiveOnchangeMeta[] {
    return getEffectiveOnchange(this);
  }

  /**
   * Runs a function with additional static model context.
   *
   * Business ctx only (lang / company / tz…). Does not change authz userId —
   * use {@link BaseModel.withUser} to impersonate.
   */
  static withContext<R>(ctx: Partial<Context> | (() => Partial<Context>), fn: () => R, opts?: { merge?: boolean }): R {
    return withModelContext(ctx, fn, opts);
  }

  /**
   * Same as {@link BaseModel.withContext} (static); instance form is convenience sugar.
   */
  withContext<R>(ctx: Partial<Context> | (() => Partial<Context>), fn: () => R, opts?: { merge?: boolean }): R {
    return withInstanceModelContext(this, ctx, fn, opts);
  }

  /**
   * Runs a function with a temporary userId override for rule evaluation.
   * Does not elevate privileges — compose with {@link BaseModel.sudo} when needed.
   */
  static withUser<R>(userId: string, fn: () => R): R {
    return withModelUser(userId, fn);
  }

  /**
   * Same as {@link BaseModel.withUser} (static); instance form is convenience sugar.
   */
  withUser<R>(userId: string, fn: () => R): R {
    return withInstanceModelUser(this, userId, fn);
  }

  /**
   * Runs a function with a temporary company view (`activeCompanyId` / `enabledCompanyIds`).
   *
   * Thin `withContext` wrapper. Does not elevate privileges, does not change
   * userId, and does **not** clamp against `allowedCompanyIds` — trust stays at
   * token / SwitchCompanyScope. Compose with {@link BaseModel.sudo} /
   * {@link BaseModel.withUser} when needed.
   */
  static withCompany<R>(company: WithCompanyTarget, fn: () => R): R {
    return withModelCompany(company, fn);
  }

  /**
   * Same as {@link BaseModel.withCompany} (static); instance form is convenience sugar.
   */
  withCompany<R>(company: WithCompanyTarget, fn: () => R): R {
    return withInstanceModelCompany(this, company, fn);
  }

  /**
   * Runs `fn` with RecordRule + FieldRule bypass while retaining company scope.
   *
   * Records a sudo audit enter (optional `opts.hint`). Does **not** bypass
   * Method ACL. Company-layer checks stay on unless `opts.skipCompany` is set
   * in a trusted `ctx.sudo` or `install_mode` request. Sync and async `fn` are
   * both supported (required for virtual compute reads). Prefer this over
   * silent authz bypass helpers, which are engine-only and never belong on BaseModel.
   */
  static sudo<R>(fn: () => R, opts?: { hint?: string; skipCompany?: boolean }): R {
    return withModelElevate(fn, opts);
  }

  /**
   * Same as {@link BaseModel.sudo} (static); instance form is convenience sugar.
   */
  sudo<R>(fn: () => R, opts?: { hint?: string; skipCompany?: boolean }): R {
    return withInstanceModelElevate(this, fn, opts);
  }

  /**
   * Primary key for the model instance.
   */
  @Field({ type: 'char', size: 20, primaryKey: true, copy: false })
  public readonly Id: string;

  /**
   * Display label resolved for the record.
   * Field title uses `_lt` (terminology); not `translate: true` (that is data i18n for stored values).
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'core.model.BaseModel.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<BaseModel>('DisplayName')
  sqlDisplayName() {
    if (this.$sql.fieldExist('Name')) {
      return this.$sql.field('Name');
    }
    if (this.$sql.fieldExist('Username')) {
      return this.$sql.field('Username');
    }
    return this.$sql.field('Id');
  }

  /**
   * Timestamp recorded when the record was created.
   */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Created At', { scope: 'core.model.BaseModel.fields' }),
  })
  public readonly CreatedAt: Date;

  /**
   * Timestamp recorded when the record was last updated.
   */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Updated At', { scope: 'core.model.BaseModel.fields' }),
  })
  public UpdatedAt: Date;

  /**
   * Soft-delete timestamp for the record.
   */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Deleted At', { scope: 'core.model.BaseModel.fields' }),
  })
  public DeletedAt: Date;

  /**
   * User who created the record (`auth.User` id). String ManyToOneId — no core→auth depends.
   */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: false,
    copy: false,
    string: _lt('Created By', { scope: 'core.model.BaseModel.fields' }),
  })
  public CreatedUid: string | null;

  /**
   * User who last updated the record (`auth.User` id).
   */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: false,
    copy: false,
    string: _lt('Updated By', { scope: 'core.model.BaseModel.fields' }),
  })
  public UpdatedUid: string | null;

  /**
   * User who soft-deleted the record (`auth.User` id). Paired with DeletedAt.
   */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: false,
    copy: false,
    string: _lt('Deleted By', { scope: 'core.model.BaseModel.fields' }),
  })
  public DeletedUid: string | null;

  // The model_runtime layer stores the metadata cache on the constructor static.
  private static metadata: unknown;

  // Internal factory token; direct construction is forbidden.
  private static readonly FACTORY_TOKEN = Symbol('FACTORY_TOKEN');

  // fields stays mutable so callers can append to it when needed.
  /**
   * Internal constructor used by runtime factories and hydration helpers.
   * Direct instantiation is blocked by the factory token guard.
   */
  constructor(
    factoryToken: symbol,
    private readonly entity: SelectResult,
    private fields?: unknown
  ) {
    if (factoryToken !== BaseModel.FACTORY_TOKEN) {
      throw new Error('Models cannot be directly instantiated. Use factory methods like Create(), Browse(), or Search() instead.');
    }
    EntityConverter.entityToModel(this, entity);
  }

  /**
   * Duplicates this instance via Model.Copy(this.Id, defaults, options).
   */
  async copy(defaults?: Partial<Record<string, unknown>>, options?: CopyOptions): Promise<this> {
    const id = String(this.Id || '').trim();
    if (!id) {
      throw new Error('Cannot copy an instance without Id');
    }
    return await copyModel(this.constructor as ModelCtor<this>, id, defaults, options);
  }

  /**
   * Updates this model instance in place and returns the refreshed instance.
   */
  async update(options?: SoftDeleteOptions): Promise<this> {
    return await updateModelInstance(this, options);
  }

  /**
   * Deletes this model instance.
   */
  async delete(options?: SoftDeleteOptions): Promise<void> {
    await deleteModelInstance(this, options);
  }

  /**
   * Loads additional fields onto this model instance.
   */
  async load(fields?: ModelLoadFieldSelection, options?: SoftDeleteOptions): Promise<this> {
    return await loadModelInstance(this, fields, options);
  }

  /**
   * Reloads this model instance from storage.
   */
  async reload(options?: SoftDeleteOptions): Promise<this> {
    return await reloadModelInstance(this, options);
  }

  /**
   * Resolves default values for a pending create payload via {@link runDefaultGetPipeline}.
   * Overrides should call `super.DefaultGet` to keep platform merge layers.
   */
  static async DefaultGet<C extends ModelCtor>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>
  ): Promise<Partial<Insertable<RowOf<C>>>> {
    return (await runDefaultGetPipeline(asCollectionCtor(this), value as never)) as Partial<Insertable<RowOf<C>>>;
  }

  /**
   * Returns readable field presentation metadata for the current request language.
   * Translates field titles and static selection labels; filters deny-read fields.
   */
  static async FieldsGet<C extends ModelCtor>(this: C, fields?: string[], attributes?: string[]): Promise<Record<string, FieldsGetFieldMeta>> {
    return await fieldsGetModels(asCollectionCtor(this), fields, attributes);
  }

  /**
   * Returns the stored language map for a translated field (data i18n).
   * Optional `langs` filters to the requested keys that exist.
   */
  static async GetFieldTranslations<C extends ModelCtor>(this: C, id: string, fieldName: string, langs?: string[]): Promise<FieldTranslationsMap> {
    return await getModelFieldTranslations(asCollectionCtor(this), id, fieldName, langs);
  }

  /**
   * Patches translated field values by language key.
   * `string` writes the key; `false` deletes it; base `en_US` cannot be deleted.
   */
  static async UpdateFieldTranslations<C extends ModelCtor>(
    this: C,
    id: string,
    fieldName: string,
    translations: Record<string, string | false>
  ): Promise<boolean> {
    return await updateModelFieldTranslations(asCollectionCtor(this), id, fieldName, translations);
  }

  /**
   * Returns the stored company map for a companyDependent field.
   * Optional `companyIds` filters to the requested keys that exist.
   */
  static async GetFieldCompanyValues<C extends ModelCtor>(this: C, id: string, fieldName: string, companyIds?: string[]): Promise<FieldCompanyValuesMap> {
    return await getModelFieldCompanyValues(asCollectionCtor(this), id, fieldName, companyIds);
  }

  /**
   * Patches company-dependent field values by company id.
   * Scalar/`unknown` writes the key; `false` deletes it (D5 / D12).
   */
  static async UpdateFieldCompanyValues<C extends ModelCtor>(
    this: C,
    id: string,
    fieldName: string,
    values: Record<string, unknown | false>
  ): Promise<boolean> {
    return await updateModelFieldCompanyValues(asCollectionCtor(this), id, fieldName, values);
  }

  /**
   * Merges the effective PropertyDefinition schema with the record's properties map.
   * Browse/Search keep the field value as a map; Form UIs call this for the item list.
   */
  static async ResolveProperties<C extends ModelCtor>(
    this: C,
    record: Partial<RowOf<C>> | Record<string, unknown> | null | undefined,
    fieldName: string,
    opts?: ResolvePropertiesOptions
  ): Promise<ResolvedPropertyItem[]> {
    return await resolveProperties(asCollectionCtor(this), record, fieldName, opts);
  }

  /**
   * Duplicates one record by Id using field `copy` metadata, then Create.
   * Soft-deleted sources and relation rows follow default Browse visibility.
   * Isolated models keep source ownership by default; pass `copyCompany: 'active'`
   * (or defaults) to rewrite the ownership field (company-field-design D10).
   */
  static async Copy<C extends ModelCtor>(
    this: C,
    id: string,
    defaults?: Partial<Record<string, unknown>>,
    options?: CopyOptions
  ): Promise<RowOf<C>> {
    return asRow<C>(await copyModel(asCollectionCtor(this), id, defaults, options));
  }

  /**
   * Name-match entry for relation typeahead (overridable).
   * Default: DisplayName `like` keyword And domain → Search.
   */
  static async NameSearch<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    name: string,
    condition: QueryCondition<RowOf<C>> | [] = [],
    options?: Omit<SearchOptions<RowOf<C>>, 'fields'> & { fields?: F }
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    return asRows<C>(await nameSearchModels(asCollectionCtor(this), name, condition as never, options as never)) as Array<
      RowOrProjected<RowOf<C>, F>
    >;
  }

  /**
   * Quick-create by name for relation typeahead (overridable).
   * Default: write trim(name) into nameField or stored Name → Create.
   */
  static async NameCreate<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    name: string,
    values?: Partial<Insertable<RowOf<C>>>,
    options?: Omit<NameCreateOptions<RowOf<C>>, 'returnFields'> & { returnFields?: F }
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    return asRow<C>(await nameCreateModels(asCollectionCtor(this), name, values as never, options as never)) as RowOrProjected<
      RowOf<C>,
      F
    >;
  }

  /**
   * Creates one record and optionally returns a selected field projection.
   */
  static async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    return asRow<C>(await createModel(asCollectionCtor(this), value as never, returnFields as never)) as RowOrProjected<
      RowOf<C>,
      F
    >;
  }

  /**
   * Creates multiple records and optionally returns a selected field projection.
   */
  static async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    return asRows<C>(await createManyModels(asCollectionCtor(this), values as never, returnFields as never)) as Array<
      RowOrProjected<RowOf<C>, F>
    >;
  }

  /**
   * Loads a single record by Id.
   */
  static async Browse<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    return asRow<C>(await browseModel(asCollectionCtor(this), id, fields as never, options)) as RowOrProjected<RowOf<C>, F>;
  }

  /**
   * Loads multiple records by Id while preserving BrowseMany compatibility.
   */
  static async BrowseMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    ids: string[],
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    return asRows<C>(await browseManyModels(asCollectionCtor(this), ids, fields as never, options)) as Array<
      RowOrProjected<RowOf<C>, F>
    >;
  }

  /**
   * Searches for records matching a query condition.
   */
  static async Search<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>> | [] = [],
    options?: Omit<SearchOptions<RowOf<C>>, 'fields'> & { fields?: F }
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    return asRows<C>(await searchModels(asCollectionCtor(this), condition as never, options as never)) as Array<
      RowOrProjected<RowOf<C>, F>
    >;
  }

  /**
   * Counts records matching a query condition.
   */
  static async Count<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>> | [] = [],
    options?: SoftDeleteOptions
  ): Promise<number> {
    return await countModels(asCollectionCtor(this), condition as never, options);
  }

  /**
   * Executes a grouped read and returns plain grouped results.
   */
  static async ReadGroup<C extends ModelCtor>(
    this: C,
    groupby: Array<GroupBySpec<RowOf<C>> | GroupBySpec<RowOf<C>>[]> | [],
    condition: QueryCondition<RowOf<C>> | [] = [],
    options: ReadGroupOptions<RowOf<C>> = {}
  ): Promise<ReadGroupResult> {
    return await readGroupedModels(asCollectionCtor(this), groupby as never, condition as never, options as never);
  }

  /**
   * Counts top-level groups for a grouped read query.
   */
  static async ReadGroupCount<C extends ModelCtor>(
    this: C,
    groupby: Array<GroupBySpec<RowOf<C>> | GroupBySpec<RowOf<C>>[]> | [],
    condition: QueryCondition<RowOf<C>> | [] = [],
    options: ReadGroupCountOptions<RowOf<C>> = {}
  ): Promise<number> {
    return await countGroupedModels(asCollectionCtor(this), groupby as never, condition as never, options as never);
  }

  /**
   * Updates all records matching a condition and optionally returns selected fields.
   */
  static async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    return asPartialRows<C>(
      await updateModels(asCollectionCtor(this), condition as never, values as never, returnFields as never, options)
    ) as Array<PartialOrProjected<RowOf<C>, F>>;
  }

  /**
   * Updates a single record by Id and optionally returns selected fields.
   */
  static async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    return asPartialRow<C>(
      await updateModelById(asCollectionCtor(this), id, values as never, returnFields as never, options)
    ) as PartialOrProjected<RowOf<C>, F>;
  }

  /**
   * Deletes all records matching a condition.
   */
  static async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions
  ): Promise<number> {
    return await deleteModels(asCollectionCtor(this), condition as never, options);
  }

  /**
   * Deletes a single record by Id.
   */
  static async DeleteById<C extends ModelCtor>(this: C, id: string, options?: SoftDeleteOptions): Promise<number> {
    return await deleteModelById(asCollectionCtor(this), id, options);
  }

  /**
   * Restores soft-deleted records matching a condition (clears DeletedAt).
   */
  static async Restore<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions
  ): Promise<number> {
    return await restoreModels(asCollectionCtor(this), condition as never, options);
  }

  /**
   * Restores a single soft-deleted record by Id.
   */
  static async RestoreById<C extends ModelCtor>(this: C, id: string, options?: SoftDeleteOptions): Promise<number> {
    return await restoreModelById(asCollectionCtor(this), id, options);
  }

  /**
   * Runs onchange handlers for a draft payload and returns the accumulated result.
   */
  static async Onchange<C extends ModelCtor>(
    this: C,
    draft: OnchangeDraft,
    changed: OnchangeTrigger<RowOf<C>>[],
    opts?: {
      withCompute?: boolean;
      maxIterations?: number;
      loopThreshold?: number;
    }
  ): Promise<OnchangeResult> {
    return await runModelOnchange(asCollectionCtor(this), draft, changed as never, opts);
  }

  /**
   * Protect an operation with a savepoint. Throwing rolls back to that savepoint.
   * Note: this is a convenience entry point that delegates to Repository.withSavepoint.
   */
  static async withSavepoint<C extends ModelCtor, R>(this: C, fn: () => Promise<R>, name?: string): Promise<R> {
    return await withModelSavepoint(asCollectionCtor(this), fn, name);
  }

  /**
   * Preferred serialization for top-level gRPC responses:
   * - Uses the EntityConverter plan path over entity plus fields with only the required normalization.
   * - Marks the return value with __choysum_plain so the shared service-runtime finalize step can short-circuit.
   */
  public toTransportObject(): ObjectRecord {
    return toTransportObjectExternal(this);
  }

  /**
   * Converts the model instance into a plain object for in-process use.
   */
  public toPlainObject(): ObjectRecord {
    return toPlainObjectExternal(this);
  }

  /**
   * Converts the model instance into an entity-shaped object.
   *
   * Prefer {@link BaseModel.toTransportObject} for outbound RPC and
   * {@link BaseModel.toPlainObject} for in-process plain data.
   */
  public toEntity(): ObjectRecord {
    return toEntityExternal(this);
  }

  /**
   * Hydrates a model instance from an entity payload.
   */
  static hydrate<C extends ModelCtor>(this: C, entity: ObjectRecord, fields?: FieldSelection<RowOf<C>>): RowOf<C> {
    return asRow<C>(hydrateModelFacade(asCollectionCtor(this), entity, fields as never));
  }
}

export default BaseModel;
