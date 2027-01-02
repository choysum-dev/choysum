// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute, lockRowsById, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SearchOptions, SoftDeleteOptions } from '@/core/service/api/query';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import User from './user/user';
import UserRole from './user_role';
import RoleInheritance from './role_inheritance';
import RoleRecordRule from './role_record_rule';
import RoleMethodAccess from './role_method_access';
import RoleFieldRule from './role_field_rule';
import RoleUiResource from './role_ui_resource';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type MetaUiResource from '@/meta/service/models/ui_resource';
import { withRecordRuleBypass } from '@/core/service/api/authz_bypass';
import {
  applyAccessWriteTransformOnCreate,
  applyAccessWriteTransformOnUpdate,
  syncAllowResourceGrants,
  hydrateAccessUiResourceIds,
  wantsAccessField,
} from './_role_ui_projection';
import { getCompanyScopeFromRequestContext } from './user/_authz_shared';
import { isInstallModeContext } from '@/core/service/api/authz';
import type { FieldSelection as RoleFieldSelection } from '@/core/service/api/selection';
import { rewriteUnchangedRoleChildren } from './_role_child_delta';
import { applyRoleGrants, rethrowGrantWriteError, takeGrantWrite, wantsGrantField } from './user/_grant_write';
import {
  assertHomeCompanyStillGrantedForUsers,
  withDeferredHomeCompanyGrantCheck,
} from './user/_grant_acl';
import {
  analysisNeedsPrompt,
  analyzeGrantSnapshot,
  allowResourceAccessIds,
  applyRoleAuthzSaveSuggestions,
  persistableMethodGrantRows,
  persistableUiGrantRows,
  projectCreateGrants,
  projectUpdateGrants,
  type RoleAuthzSaveAnalysis,
} from './_role_save_authz';
import { loadRoleActiveRows } from './_role_activate';
import {
  assertAuthIsActiveWriteAllowed,
  normalizeAuthIds,
  withAuthIsActiveInternalWrite,
} from './_is_active_write';

/** Activate command envelope (gRPC: auth.Role/Activate). */
export type RoleActivateReq = {
  Ids: string[];
};

/** One role after Activate: it can grant permissions again. */
export type RoleActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type RoleActivateResp = {
  Records: RoleActivateRecord[];
};

/** Deactivate command envelope (gRPC: auth.Role/Deactivate). */
export type RoleDeactivateReq = {
  Ids: string[];
};

/** One role after Deactivate: it stays on file but no longer grants permissions. */
export type RoleDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type RoleDeactivateResp = {
  Records: RoleDeactivateRecord[];
};

/** Create or update a role after SaveAuthz checks UI parent grants and Method allows. */
export type SaveRoleAuthzReq = {
  Id?: string;
  Values: Partial<Insertable<Role>> | Partial<Updateable<Role>>;
  GapAction?: 'complete' | 'keep' | '';
  Fields?: RoleFieldSelection<Role>;
};

export type SaveRoleAuthzMissingUi = {
  ResourceId: string;
  Name: string;
  Type: string;
};

export type SaveRoleAuthzMissingMethod = {
  RequireKey: string;
  ModelKey: string;
  Method: string;
  ServiceId: string;
  ModelId: string;
  ApplicationId: string;
};

export type SaveRoleAuthzMethodConflict = {
  RequireKey: string;
};

export type SaveRoleAuthzResp = {
  Status: 'saved' | 'incomplete';
  Role?: Record<string, unknown>;
  MissingUi?: SaveRoleAuthzMissingUi[];
  MissingMethods?: SaveRoleAuthzMissingMethod[];
  MethodConflicts?: SaveRoleAuthzMethodConflict[];
};

const SAVE_AUTHZ_DEFAULT_FIELDS = [
  'Id',
  'Name',
  'Code',
  'Description',
  'IsActive',
  'IsBuiltIn',
  'DisplayName',
  'AccessUiResourceIds',
  {
    UiResources: ['Id', 'Allow', 'MetaApplicationId', 'MetaUiResourceId'],
    MethodAccesses: ['Id', 'Allow', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId'],
    UserGrants: ['Id', 'UserId', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'],
  },
] as const;

/**
 * Role defines one reusable permission bundle and its derived UI/resource mappings.
 *
 * Extends {@link AuthzMutationModel} so Create/Update/Delete* clear request-scoped
 * authz caches (IsActive / delete change the permission graph even when UI grants
 * are untouched). Browse/Search still hydrate AccessUiResourceIds here.
 */
@Model('Role')
export default class Role extends AuthzMutationModel {
  /**
   * Chrome title: human-readable role name (Code stays on the form field).
   */
  @Field({
    type: 'varchar',
    size: 100,
    string: _lt('Display Name', { scope: 'auth.model.Role.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<Role>('DisplayName')
  sqlDisplayName() {
    return this.$sql.field('Name');
  }

  /**
   * Human-readable role name.
   */
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    tracking: true,
    string: _lt('Name', { scope: 'auth.model.Role.fields' }),
    help: _lt('Human-readable role name.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  Name: string;

  /**
   * Stable programmatic role code.
   */
  @Field({
    type: 'varchar',
    size: 50,
    unique: true,
    notNull: true,
    tracking: true,
    string: _lt('Code', { scope: 'auth.model.Role.fields' }),
    help: _lt('Stable programmatic identifier, such as auth.admin. Used by permission seeds and code references.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  Code: string;

  /**
   * Free-form description shown in management surfaces.
   */
  @Field({
    type: 'varchar',
    size: 255,
    translate: true,
    index: 'trigram',
    string: _lt('Description', { scope: 'auth.model.Role.fields' }),
  })
  Description: string;

  /**
   * Whether the role can still be assigned and evaluated.
   */
  @Field({
    type: 'boolean',
    default: () => true,
    index: true,
    tracking: true,
    string: _lt('Active', { scope: 'auth.model.Role.fields' }),
    help: _lt('Inactive roles stay on file but no longer grant permissions and cannot be assigned. After create, change this with Activate or Deactivate.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  IsActive: boolean;

  /**
   * Whether the role is part of the built-in system baseline.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    index: true,
    tracking: true,
    string: _lt('Built-in', { scope: 'auth.model.Role.fields' }),
    renameFrom: 'IsSystem',
    help: _lt('Built-in roles are seeded. Code and Built-in cannot be changed, and they should not be deleted.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  IsBuiltIn: boolean;

  /**
   * UI-tree editor projection that only carries allow/resource-level UI resource Ids.
   */
  @Field<MetaUiResource>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'meta.MetaUiResource' },
    tracking: true,
    string: _lt('Accessible UI Resources', { scope: 'auth.model.Role.fields' }),
    help: _lt('UI tree selection for this role. Until a grant exists, the tree does not show menus or actions.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  AccessUiResourceIds: string[];

  /**
   * Users assigned to the role through UserRole.
   */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => UserRole,
      targetModel: () => User,
      joinField: 'RoleId',
      inverseJoinField: 'UserId',
    },
    condition: ['IsActive', '=', true],
    readonly: true,
    string: _lt('Users', { scope: 'auth.model.Role.fields' }),
  })
  Users: User[];

  /**
   * User grants for this role. Each row is a company-scoped or global UserRole.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => UserRole, inverseField: 'RoleId' },
    copy: false,
    string: _lt('User Grants', { scope: 'auth.model.Role.fields' }),
    help: _lt('Company-scoped and global user grants for this role.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  UserGrants: UserRole[];

  /**
   * Roles whose permissions this role inherits.
   */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => RoleInheritance,
      targetModel: () => Role,
      joinField: 'ParentRoleId',
      inverseJoinField: 'ChildRoleId',
    },
    condition: ['IsActive', '=', true],
    string: _lt('Inherited Roles', { scope: 'auth.model.Role.fields' }),
    help: _lt('Permissions from inherited roles are merged into this role.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  InheritedRoles: Role[];

  /**
   * Roles that inherit permissions from this role.
   */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => RoleInheritance,
      targetModel: () => Role,
      joinField: 'ChildRoleId',
      inverseJoinField: 'ParentRoleId',
    },
    condition: ['IsActive', '=', true],
    string: _lt('Inherited By Roles', { scope: 'auth.model.Role.fields' }),
    help: _lt('Roles that inherit permissions from this role.', {
      scope: 'auth.model.Role.fields',
    }),
  })
  InheritedByRoles: Role[];

  /**
   * Record-rule entries attached to the role.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => RoleRecordRule, inverseField: 'RoleId' },
    string: _lt('Record Rules', { scope: 'auth.model.Role.fields' }),
  })
  RecordRules: RoleRecordRule[];

  /**
   * RPC access entries attached to the role.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => RoleMethodAccess, inverseField: 'RoleId' },
    string: _lt('Method Accesses', { scope: 'auth.model.Role.fields' }),
  })
  MethodAccesses: RoleMethodAccess[];

  /**
   * Field-rule entries attached to the role.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => RoleFieldRule, inverseField: 'RoleId' },
    string: _lt('Field Rules', { scope: 'auth.model.Role.fields' }),
  })
  FieldRules: RoleFieldRule[];

  /**
   * UI resource grant entries attached to the role.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => RoleUiResource, inverseField: 'RoleId' },
    string: _lt('UI Resources', { scope: 'auth.model.Role.fields' }),
  })
  UiResources: RoleUiResource[];

  /**
   * Soft-delete matching roles; built-in (`IsBuiltIn`) rows are rejected.
   */
  static override async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions
  ): Promise<number> {
    await assertNoSystemRolesMatched(this, condition, 'deleted', options);
    return await super.Delete<C>(condition, options);
  }

  /**
   * Soft-delete one role by Id; built-in (`IsBuiltIn`) rows are rejected.
   */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions
  ): Promise<number> {
    await assertNoSystemRolesMatched(this, { And: [['Id', '=', id]] } as QueryCondition<RowOf<C>>, 'deleted', options);
    return await super.DeleteById<C>(id, options);
  }

  /**
   * Browse one role and hydrate AccessUiResourceIds when requested.
   */
  static override async Browse<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const row = await super.Browse<C, F>(id, fields, options);
    if (wantsAccessField(fields)) {
      await hydrateAccessUiResourceIds([row]);
    }
    return row;
  }

  /**
   * Browse multiple roles and hydrate AccessUiResourceIds when requested.
   */
  static override async BrowseMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    ids: string[],
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = await super.BrowseMany<C, F>(ids, fields, options);
    if (wantsAccessField(fields)) {
      await hydrateAccessUiResourceIds(rows);
    }
    return rows;
  }

  /**
   * Search roles and hydrate AccessUiResourceIds when requested.
   */
  static override async Search<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>> | [] = [],
    options?: Omit<SearchOptions<RowOf<C>>, 'fields'> & { fields?: F }
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = await super.Search<C, F>(condition, options);
    if (wantsAccessField(options?.fields)) {
      await hydrateAccessUiResourceIds(rows);
    }
    return rows;
  }

  /**
   * Create one role while keeping the UI access projection synchronized.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value };
    const grantWrite = takeGrantWrite(payload as Record<string, unknown>, 'UserGrants');
    const accessIds = await applyAccessWriteTransformOnCreate(payload as Record<string, unknown>);
    // Create/Browse always include Id on the returned row even when returnFields omits it.
    const row = await super.Create<C, F>(payload, returnFields);
    const createdId = normalizeRefId((row as { Id?: unknown }).Id);
    if (grantWrite.present && createdId) {
      await withDeferredHomeCompanyGrantCheck(async () => {
        const affected = await applyRoleGrants(createdId, grantWrite.operations);
        await assertHomeCompanyStillGrantedForUsers(affected);
      });
    }
    const roleId = normalizeRefId((row as { Id?: unknown }).Id);
    if (!roleId && accessIds != null && accessIds.length > 0) {
      throw new Error('Role.Create: created row without Id; UI resource grants were not synced');
    }
    if (roleId && accessIds) {
      await syncAllowResourceGrants(roleId, accessIds);
      if (wantsAccessField(returnFields)) {
        (row as { AccessUiResourceIds?: string[] }).AccessUiResourceIds = [...accessIds];
      }
    } else if (wantsAccessField(returnFields)) {
      await hydrateAccessUiResourceIds([row]);
    }
    if (grantWrite.present && createdId && wantsGrantField(returnFields, 'UserGrants')) {
      return (await withRecordRuleBypass(() => this.Browse(createdId, returnFields as never))) as RowOrProjected<RowOf<C>, F>;
    }
    return row;
  }

  /**
   * Create multiple roles while keeping the UI access projection synchronized.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const grantWrites = [...(values || [])].map(v => takeGrantWrite({ ...(v as Record<string, unknown>) }, 'UserGrants'));
    const payloads = [...(values || [])].map(v => {
      const payload = { ...(v as Record<string, unknown>) };
      takeGrantWrite(payload, 'UserGrants');
      return payload as Partial<Insertable<RowOf<C>>>;
    });
    const accessList: Array<string[] | null> = [];
    for (const payload of payloads) {
      accessList.push(await applyAccessWriteTransformOnCreate(payload as Record<string, unknown>));
    }
    const rows = await super.CreateMany<C, F>(payloads, returnFields);
    // Validate Ids before syncing grants so a missing Id cannot leave earlier rows half-synced.
    const roleIds = rows.map(row => normalizeRefId((row as { Id?: unknown }).Id));
    for (let i = 0; i < rows.length; i++) {
      if (!roleIds[i] && (accessList[i]?.length ?? 0) > 0) {
        throw new Error('Role.CreateMany: created row without Id; UI resource grants were not synced');
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const roleId = roleIds[i];
      const accessIds = accessList[i];
      if (roleId && accessIds) {
        await syncAllowResourceGrants(roleId, accessIds);
        if (wantsAccessField(returnFields)) {
          (rows[i] as { AccessUiResourceIds?: string[] }).AccessUiResourceIds = [...accessIds];
        }
      }
    }
    if (wantsAccessField(returnFields)) {
      const rowsToHydrate = rows.filter((_, i) => accessList[i] == null);
      if (rowsToHydrate.length > 0) {
        await hydrateAccessUiResourceIds(rowsToHydrate);
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const grantWrite = grantWrites[i];
      const roleId = roleIds[i];
      if (!grantWrite?.present || !roleId) continue;
      await withDeferredHomeCompanyGrantCheck(async () => {
        const affected = await applyRoleGrants(roleId, grantWrite.operations);
        await assertHomeCompanyStillGrantedForUsers(affected);
      });
      if (wantsGrantField(returnFields, 'UserGrants')) {
        rows[i] = (await withRecordRuleBypass(() => this.Browse(roleId, returnFields as never))) as (typeof rows)[number];
      }
    }
    return rows;
  }

  /**
   * Allow roles to grant permissions again (sets IsActive=true).
   * gRPC: auth.Role/Activate
   */
  public static async Activate(req: RoleActivateReq): Promise<RoleActivateResp> {
    const ids = normalizeAuthIds(req?.Ids);
    if (!ids.length) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Ids is required', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    await lockRowsById(this, ids);
    await loadRoleActiveRows(ids);
    const byId = new Map<string, RoleActivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withAuthIsActiveInternalWrite('Role', id, async () => {
          const row = await this.Browse(id, ['Id', 'Code', 'IsActive'] as any);
          if (!row) {
            throw newAuthError({
              code: AuthErrCode.ROLE_NOT_FOUND,
              message: _t('Role not found', { scope: 'service/models/role' }),
            }).withGrpcCode(GrpcCode.NotFound);
          }
          const updated = await this.UpdateById(id, { IsActive: true } as any, ['Id', 'Code', 'IsActive'] as any);
          return {
            Id: String((updated as Role).Id || id),
            Code: String((updated as Role).Code || (row as Role).Code || ''),
            IsActive: true as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Keep roles on file but stop them from granting permissions (sets IsActive=false).
   * gRPC: auth.Role/Deactivate
   */
  public static async Deactivate(req: RoleDeactivateReq): Promise<RoleDeactivateResp> {
    const ids = normalizeAuthIds(req?.Ids);
    if (!ids.length) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Ids is required', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    await lockRowsById(this, ids);
    await loadRoleActiveRows(ids);
    const byId = new Map<string, RoleDeactivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withAuthIsActiveInternalWrite('Role', id, async () => {
          const row = await this.Browse(id, ['Id', 'Code', 'IsActive'] as any);
          if (!row) {
            throw newAuthError({
              code: AuthErrCode.ROLE_NOT_FOUND,
              message: _t('Role not found', { scope: 'service/models/role' }),
            }).withGrpcCode(GrpcCode.NotFound);
          }
          const updated = await this.UpdateById(id, { IsActive: false } as any, ['Id', 'Code', 'IsActive'] as any);
          return {
            Id: String((updated as Role).Id || id),
            Code: String((updated as Role).Code || (row as Role).Code || ''),
            IsActive: false as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Update matching roles while keeping the UI access projection synchronized.
   * Built-in roles reject Code / IsBuiltIn identity changes.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    await assertSystemRoleIdentityMutable(this, condition, values as Record<string, unknown>, options);
    await assertRoleIsActiveWriteAllowed(this, condition, values as Record<string, unknown>, options);
    const payload = { ...values } as Record<string, unknown>;
    const grantWrite = takeGrantWrite(payload, 'UserGrants');
    if (grantWrite.present) {
      const targetRows = await this.Search(condition, { fields: ['Id'] as never, ...options });
      const roleIds = (targetRows || []).map(row => normalizeRefId((row as { Id?: unknown }).Id)).filter(Boolean) as string[];
      if (roleIds.length !== 1) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Role.Update with UserGrants only supports a single record', {
            scope: 'service/models/role',
          }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
      return [await this.UpdateById(roleIds[0], { ...payload, UserGrants: grantWrite.operations } as never, returnFields, options)];
    }
    const shouldHydrateAccess = wantsAccessField(returnFields);
    let roleIdForSync: string | null = null;
    let accessIdsForSync: string[] | null = null;
    if (Object.prototype.hasOwnProperty.call(payload, 'AccessUiResourceIds')) {
      // Use Role.Search; fields: ['Id'] needs `as never` for the open RowOf<C> slot.
      const targetRows = await this.Search(condition, { fields: ['Id'] as never });
      const roleIds = targetRows.map(row => normalizeRefId((row as { Id?: unknown }).Id)).filter(Boolean) as string[];
      if (roleIds.length > 1) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Role.Update with AccessUiResourceIds only supports a single record', {
            scope: 'service/models/role',
          }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
      if (roleIds.length === 1) {
        roleIdForSync = roleIds[0];
        accessIdsForSync = await applyAccessWriteTransformOnUpdate(payload as Record<string, unknown>, roleIds[0]);
      }
    }

    if (roleIdForSync) {
      await rewriteUnchangedRoleChildren(roleIdForSync, payload as Record<string, unknown>);
    } else {
      const updateTargets = await this.Search(condition, { fields: ['Id'] as never, ...options });
      if ((updateTargets || []).length === 1) {
        const roleId = normalizeRefId((updateTargets[0] as { Id?: unknown }).Id);
        if (roleId) await rewriteUnchangedRoleChildren(roleId, payload as Record<string, unknown>);
      }
    }

    const updated = await super.Update<C, F>(condition, payload as Partial<Updateable<RowOf<C>>>, returnFields, options);
    if (roleIdForSync && accessIdsForSync) {
      await syncAllowResourceGrants(roleIdForSync, accessIdsForSync);
      if (updated.length && returnFields != null) {
        updated[0] = (await this.Browse(roleIdForSync, returnFields, options)) as (typeof updated)[number];
      }
      if (updated.length && shouldHydrateAccess) {
        (updated[0] as { AccessUiResourceIds?: string[] }).AccessUiResourceIds = [...accessIdsForSync];
      }
    } else if (shouldHydrateAccess) {
      await hydrateAccessUiResourceIds(updated);
    }
    return updated;
  }

  /**
   * Update one role by Id while keeping the UI access projection synchronized.
   * Built-in roles reject Code / IsBuiltIn identity changes.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    await assertSystemRoleIdentityMutable(
      this,
      { And: [['Id', '=', id]] } as QueryCondition<RowOf<C>>,
      values as Record<string, unknown>,
      options
    );
    await assertRoleIsActiveWriteAllowed(
      this,
      { And: [['Id', '=', id]] } as QueryCondition<RowOf<C>>,
      values as Record<string, unknown>,
      options
    );
    const payload = { ...values } as Record<string, unknown>;
    const grantWrite = takeGrantWrite(payload, 'UserGrants');
    const writeRole = async () => {
      const accessIds = await applyAccessWriteTransformOnUpdate(payload, id);
      await rewriteUnchangedRoleChildren(id, payload);
      let row = await super.UpdateById<C, F>(id, payload as Partial<Updateable<RowOf<C>>>, returnFields, options);
      if (accessIds) {
        await syncAllowResourceGrants(id, accessIds);
        if (returnFields != null) {
          row = (await this.Browse(id, returnFields, options)) as typeof row;
        }
        if (wantsAccessField(returnFields)) {
          (row as { AccessUiResourceIds?: string[] }).AccessUiResourceIds = [...accessIds];
        }
      } else if (wantsAccessField(returnFields)) {
        await hydrateAccessUiResourceIds([row]);
      }
      if (grantWrite.present) {
        await withDeferredHomeCompanyGrantCheck(async () => {
          const affected = await applyRoleGrants(id, grantWrite.operations);
          await assertHomeCompanyStillGrantedForUsers(affected);
        });
        if (wantsGrantField(returnFields, 'UserGrants') || returnFields != null) {
          // Grant writes can drop the operator out of the active company; this save was already authorized.
          row = (await withRecordRuleBypass(() => this.Browse(id, returnFields, options))) as typeof row;
        }
      }
      return row;
    };
    if (!grantWrite.present) return await writeRole();
    try {
      return await this.withSavepoint(writeRole);
    } catch (err) {
      rethrowGrantWriteError(err);
    }
  }

  /**
   * Save a role after checking UI parent grants and Requires Method allows.
   * Empty GapAction returns incomplete gaps without writing; complete fills allows; keep writes as-is.
   */
  static async SaveAuthz(req: SaveRoleAuthzReq): Promise<SaveRoleAuthzResp> {
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('SaveAuthz requires a payload', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!req.Values || typeof req.Values !== 'object' || Array.isArray(req.Values)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('SaveAuthz requires Values', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const values = { ...((req.Values || {}) as Record<string, unknown>) };
    const roleId = String(req.Id || values.Id || '').trim();
    const gapAction = String(req.GapAction || '')
      .trim()
      .toLowerCase();
    if (gapAction && gapAction !== 'complete' && gapAction !== 'keep') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('SaveAuthz GapAction must be complete or keep', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }

    if (!isInstallModeContext()) {
      const { activeCompanyId } = getCompanyScopeFromRequestContext();
      const methodAccess = await User.CheckMethodAccess({
        CompanyId: activeCompanyId,
        ServiceFullName: '/auth.Role/SaveAuthz',
      });
      if (!methodAccess.allowed) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Not allowed to save role authorization', { scope: 'service/models/role' }),
        }).withGrpcCode(GrpcCode.PermissionDenied);
      }
    }

    const analyzeValues = { ...values };
    if (roleId) {
      await applyAccessWriteTransformOnUpdate(analyzeValues, roleId);
    } else {
      await applyAccessWriteTransformOnCreate(analyzeValues);
    }

    const snapshot = roleId
      ? await projectUpdateGrants(roleId, analyzeValues)
      : await projectCreateGrants(analyzeValues);
    const analysis = await analyzeGrantSnapshot(snapshot);
    if (analysisNeedsPrompt(analysis) && !gapAction) {
      return incompleteSaveAuthzResp(analysis);
    }

    if (gapAction === 'complete') {
      applyRoleAuthzSaveSuggestions(snapshot, analysis);
      values.UiResources = persistableUiGrantRows(snapshot.UiResources);
      values.MethodAccesses = persistableMethodGrantRows(snapshot.MethodAccesses);
      values.AccessUiResourceIds = allowResourceAccessIds(snapshot.UiResources);
    }

    const returnFields = (req.Fields || SAVE_AUTHZ_DEFAULT_FIELDS) as never;
    const write = async () => {
      if (roleId) {
        return await Role.UpdateById(roleId, values as Partial<Updateable<Role>>, returnFields);
      }
      return await Role.Create(values as Partial<Insertable<Role>>, returnFields);
    };
    const saved = await write();
    return {
      Status: 'saved',
      Role: saved as Record<string, unknown>,
    };
  }
}

function incompleteSaveAuthzResp(analysis: RoleAuthzSaveAnalysis): SaveRoleAuthzResp {
  return {
    Status: 'incomplete',
    MissingUi: analysis.missingUi.map(item => ({
      ResourceId: item.resourceId,
      Name: item.name,
      Type: item.type,
    })),
    MissingMethods: analysis.missingMethods.map(item => ({
      RequireKey: item.requireKey,
      ModelKey: item.modelKey,
      Method: item.method,
      ServiceId: item.serviceId,
      ModelId: item.modelId,
      ApplicationId: item.applicationId,
    })),
    MethodConflicts: analysis.methodConflicts.map(item => ({
      RequireKey: item.requireKey,
    })),
  };
}

function throwSystemRoleProtected(action: string): never {
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t('Built-in system roles cannot be %s', { scope: 'service/models/role' }, action),
  }).withGrpcCode(GrpcCode.FailedPrecondition);
}

function isSystemRoleFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  const normalized = String(value ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

async function assertNoSystemRolesMatched<C extends ModelCtor>(
  model: C,
  condition: QueryCondition<RowOf<C>>,
  action: string,
  options?: SoftDeleteOptions
): Promise<void> {
  const rows = await withRecordRuleBypass(() =>
    model.Search(condition, { ...options, fields: ['Id', 'IsBuiltIn'] as never })
  );
  if (rows.some(row => isSystemRoleFlag((row as { IsBuiltIn?: unknown }).IsBuiltIn))) {
    throwSystemRoleProtected(action);
  }
}

/**
 * Reject Code / IsBuiltIn writes when any matched row is a built-in system role.
 * Same-value writes are allowed so clients can resubmit unchanged identity fields.
 */
async function assertSystemRoleIdentityMutable<C extends ModelCtor>(
  model: C,
  condition: QueryCondition<RowOf<C>>,
  values: Record<string, unknown>,
  options?: SoftDeleteOptions
): Promise<void> {
  const touchesCode = Object.prototype.hasOwnProperty.call(values, 'Code');
  const touchesIsBuiltIn = Object.prototype.hasOwnProperty.call(values, 'IsBuiltIn');
  if (!touchesCode && !touchesIsBuiltIn) return;

  const rows = await withRecordRuleBypass(() =>
    model.Search(condition, { ...options, fields: ['Id', 'Code', 'IsBuiltIn'] as never })
  );
  for (const row of rows) {
    const current = row as { Code?: unknown; IsBuiltIn?: unknown };
    if (!isSystemRoleFlag(current.IsBuiltIn)) continue;
    if (touchesCode) {
      const next = current.Code == null ? '' : String(current.Code);
      const incoming = values.Code == null ? '' : String(values.Code);
      if (incoming !== next) throwSystemRoleProtected('renamed');
    }
    if (touchesIsBuiltIn && !isSystemRoleFlag(values.IsBuiltIn)) {
      throwSystemRoleProtected('unmarked as system');
    }
  }
}

/**
 * After create, IsActive flips only via Activate/Deactivate.
 */
async function assertRoleIsActiveWriteAllowed<C extends ModelCtor>(
  model: C,
  condition: QueryCondition<RowOf<C>>,
  values: Record<string, unknown>,
  options?: SoftDeleteOptions
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'IsActive')) return;
  const rows = await withRecordRuleBypass(() =>
    model.Search(condition, { ...options, fields: ['Id', 'IsActive'] as never })
  );
  for (const row of rows) {
    const currentId = String((row as { Id?: unknown }).Id || '').trim();
    if (!currentId) continue;
    assertAuthIsActiveWriteAllowed({
      model: 'Role',
      currentId,
      nextIsActive: values.IsActive,
      prevActive: Boolean((row as { IsActive?: unknown }).IsActive),
      message: _t('Use Role.Activate or Role.Deactivate to change active state', {
        scope: 'service/models/role',
      }),
    });
  }
}
