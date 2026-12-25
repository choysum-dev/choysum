// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import User from './user/user';
import Role from './role';
import AuthzMutationModel, {
  userIdsFromUserRolePayloads,
  type AuthzMutationOp,
} from '../mixins/authz_mutation_model';
import { invalidateAuthzCachesForUsers } from './_request_cache_invalidation';
import type Company from '@/base/service/models/company';
import { maybeId, withPermissionGraphBypass } from './user/_authz_shared';
import {
  andCondition,
  assertCanMutateGrant,
  assertHomeCompanyStillGranted,
  isHomeCompanyGrantCheckDeferred,
  isTrustedGrantMutation,
  operatorIsPlatformAdmin,
  userVisibilityCondition,
} from './user/_grant_acl';
import type { Insertable } from '@/core/service/api/input';

function normalizeGrantCompanyId(value: unknown): string {
  return maybeId(value) || '';
}

function isGrantAll(value: unknown): boolean {
  return value === true;
}

/**
 * UserRole assigns a role to a user in one company, or in every company the user can access.
 *
 * Also used as ManyToMany joinModel (User↔Role). Keep soft delete (default true):
 * grant rows are association entities with company scope, not a pure FK link.
 * M2M re-link restores matching soft-deleted join rows (clears DeletedAt).
 */
@Model('UserRole')
export default class UserRole extends AuthzMutationModel {
  /**
   * Virtual display label for list/form chrome.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.UserRole.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<UserRole>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      _t('Role Grant', { scope: 'service/models/user_role' }),
      this.$sql.field('Id'),
    );
  }

  /**
   * User that receives the role assignment.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => User, onDelete: 'CASCADE' },
    condition: ['IsActive', '=', true],
    tracking: true,
    string: _lt('User', { scope: 'auth.model.UserRole.fields' }),
  })
  UserId: User;

  /**
   * Role granted to the user.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role, onDelete: 'CASCADE' },
    condition: ['IsActive', '=', true],
    tracking: true,
    string: _lt('Role', { scope: 'auth.model.UserRole.fields' }),
  })
  RoleId: Role;

  /**
   * When true, the role applies in every company the user is allowed to access.
   * Mutually exclusive with GrantCompanyId.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    notNull: true,
    index: true,
    tracking: true,
    string: _lt('Grant All Companies', { scope: 'auth.model.UserRole.fields' }),
    help: _lt('When enabled, this role applies in every company the user can already access. It does not add companies, except a global auth.admin grant which includes every active company. Leave off for a company-specific grant.', {
      scope: 'auth.model.UserRole.fields',
    }),
  })
  GrantAllCompanies: boolean;

  /**
   * Company for a company-specific grant. Required unless GrantAllCompanies is true.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    notNull: false,
    size: 20,
    index: true,
    renameFrom: 'CompanyId',
    tracking: true,
    checkEnabledCompany: false,
    string: _lt('Grant Company', { scope: 'auth.model.UserRole.fields' }),
    help: _lt('Company where this role applies. Required unless Grant All Companies is enabled. Cannot be set together with Grant All Companies.', {
      scope: 'auth.model.UserRole.fields',
    }),
  })
  GrantCompanyId?: string;

  /**
   * Company grants require a company; global grants must leave the company empty.
   */
  @Constraint<UserRole>(['GrantAllCompanies', 'GrantCompanyId'])
  validateGrantScopeConstraint(): void {
    const grantAll = this.GrantAllCompanies === true;
    const companyId = normalizeGrantCompanyId(this.GrantCompanyId);
    if (grantAll && companyId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('A global grant cannot also name a company', { scope: 'auth.model.UserRole' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!grantAll && !companyId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('A company grant must name a company', { scope: 'auth.model.UserRole' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    this.GrantAllCompanies = grantAll;
    this.GrantCompanyId = grantAll ? undefined : companyId;
  }

  /**
   * Live rows are unique per user+role+company, and per user+role for global grants.
   */
  @Constraint<UserRole>(['UserId', 'RoleId', 'GrantAllCompanies', 'GrantCompanyId'])
  async validateLiveGrantUniqueConstraint(): Promise<void> {
    const userId = maybeId(this.UserId);
    const roleId = maybeId(this.RoleId);
    if (!userId || !roleId) return;
    const grantAll = this.GrantAllCompanies === true;
    const companyId = normalizeGrantCompanyId(this.GrantCompanyId);
    const selfId = String(this.Id || '').trim();

    await withPermissionGraphBypass(async () => {
      const scopeCond = grantAll
        ? ['GrantAllCompanies', '=', true]
        : {
            And: [
              ['GrantAllCompanies', '=', false],
              ['GrantCompanyId', '=', companyId],
            ],
          };
      const rows = await UserRole.Search(
        {
          And: [['UserId', '=', userId], ['RoleId', '=', roleId], scopeCond],
        },
        { fields: ['Id'], limit: 5 }
      );
      const clash = (rows || []).some((row: { Id?: string }) => String(row?.Id || '').trim() && String(row.Id).trim() !== selfId);
      if (clash) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: grantAll
            ? _t('This user already has a global grant for this role', { scope: 'auth.model.UserRole' })
            : _t('This user already has this role in the selected company', { scope: 'auth.model.UserRole' }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
    });
  }

  /**
   * Create/CreateMany: clear authz caches only for UserIds in the write payload.
   * If no UserId can be resolved, fall back to invalidating all authz caches.
   * Other ops keep the mixin default (invalidate all).
   */
  static override invalidateAuthzCachesAfterWrite(op: AuthzMutationOp, payload?: unknown): void {
    if (op === 'create' || op === 'createMany') {
      const userIds = userIdsFromUserRolePayloads(payload);
      if (userIds.length > 0) {
        invalidateAuthzCachesForUsers(userIds);
        return;
      }
    }
    super.invalidateAuthzCachesAfterWrite(op, payload);
  }

  private static async visibilitySearchCondition(condition: any): Promise<any> {
    if (isTrustedGrantMutation()) return condition;
    if (await operatorIsPlatformAdmin()) return condition;
    const userVis = await userVisibilityCondition();
    if (!userVis) return condition;
    const visibleUsers = await withPermissionGraphBypass(async () => {
      const UserModel = (await import('./user/user')).default;
      return await UserModel.Search(userVis as any, { fields: ['Id'], limit: 5000 } as any);
    });
    const ids = (visibleUsers || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean);
    return andCondition(condition, ids.length ? ['UserId', 'in', ids] : ['Id', '=', '']);
  }

  static override async Search(condition: any = [], options?: any): Promise<any> {
    const next = await UserRole.visibilitySearchCondition(condition);
    return super.Search(next, options);
  }

  static override async Count(condition: any = [], options?: any): Promise<number> {
    const next = await UserRole.visibilitySearchCondition(condition);
    return super.Count(next, options);
  }

  static override async Create(value: Partial<Insertable<UserRole>>, returnFields?: any): Promise<any> {
    const inboundAll = (value as any)?.GrantAllCompanies;
    const grantAll = isGrantAll(inboundAll);
    const companyId = normalizeGrantCompanyId((value as any)?.GrantCompanyId);
    if (grantAll && companyId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('A global grant cannot also name a company', { scope: 'auth.model.UserRole' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!grantAll && !companyId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('A company grant must name a company', { scope: 'auth.model.UserRole' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    await assertCanMutateGrant({ grantAllCompanies: grantAll, grantCompanyId: companyId });
    const payload = {
      ...(value as any),
      GrantAllCompanies: grantAll,
      GrantCompanyId: grantAll ? null : companyId,
    };
    const out = await super.Create(payload, returnFields);
    if (!isHomeCompanyGrantCheckDeferred()) {
      await assertHomeCompanyStillGranted(maybeId((value as any)?.UserId) || '');
    }
    return out;
  }

  static override async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    const existing = await UserRole.Search(condition, {
      fields: ['Id', 'UserId', 'GrantAllCompanies', 'GrantCompanyId'],
      limit: 5000,
    } as any);
    for (const row of existing || []) {
      const grantAll = Object.prototype.hasOwnProperty.call(values || {}, 'GrantAllCompanies')
        ? isGrantAll(values.GrantAllCompanies)
        : isGrantAll(row.GrantAllCompanies);
      const companyId = Object.prototype.hasOwnProperty.call(values || {}, 'GrantCompanyId')
        ? normalizeGrantCompanyId(values.GrantCompanyId)
        : normalizeGrantCompanyId(row.GrantCompanyId);
      await assertCanMutateGrant({ grantAllCompanies: grantAll || isGrantAll(row.GrantAllCompanies), grantCompanyId: companyId || normalizeGrantCompanyId(row.GrantCompanyId) });
    }
    const out = await super.Update(condition, values, returnFields, options);
    if (!isHomeCompanyGrantCheckDeferred()) {
      for (const row of existing || []) {
        await assertHomeCompanyStillGranted(maybeId(row.UserId) || '');
      }
    }
    return out;
  }

  static override async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    return await UserRole.Update(['Id', '=', id], values, returnFields, options);
  }

  static override async Delete(condition: any, options?: any): Promise<number> {
    const existing = await UserRole.Search(condition, {
      fields: ['Id', 'UserId', 'GrantAllCompanies', 'GrantCompanyId'],
      limit: 5000,
    } as any);
    for (const row of existing || []) {
      await assertCanMutateGrant({
        grantAllCompanies: isGrantAll(row.GrantAllCompanies),
        grantCompanyId: normalizeGrantCompanyId(row.GrantCompanyId),
      });
    }
    const out = await super.Delete(condition, options);
    if (!isHomeCompanyGrantCheckDeferred()) {
      for (const row of existing || []) {
        await assertHomeCompanyStillGranted(maybeId(row.UserId) || '');
      }
    }
    return out;
  }

  static override async DeleteById(id: string, options?: any): Promise<number> {
    return await UserRole.Delete(['Id', '=', id], options);
  }
}
