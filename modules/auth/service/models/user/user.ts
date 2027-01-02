// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, Compute, SqlCompute, lockRowsById } from '@/core/service';
import { sql } from 'kysely';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import AttachmentOwnerMixin from '@/core/service/mixins/attachment_owner_model';
import { getCurrentReq, getOrInitReqServiceState, memoizeInReqState, withContext } from '@/core/service/api/context';
import type { ModelCtor } from '@/core/service';
import type { Insertable } from '@/core/service/api/input';
import type { ConditionEnvelope, FieldRuleSpec, RecordRuleOp } from '@/core/service/api/authz';
import { ChoysumError } from '@/core/service/error';
import { newAuthError, wrapAuthError, GrpcCode, AuthErrCode } from '../../error';
import { _t, _lt } from '../../i18n';
import Session from '../session';
import Role from '../role';
import Token from '../token';
import UserRole from '../user_role';
import { parseModelFullName, parseServiceFullName } from '@/core/service/utils/model_parsing';
import { uniqStrings, normalizeRefId } from '@/core/service/utils/normalization';
import { isIanaTimezone, listIanaTimezoneSelection } from '@/core/service/utils/datetime';
import { Constraint } from '@/core/service/api/constraint';
import type LanguageModel from '@/base/service/models/language';
import type Company from '@/base/service/models/company';
import { formatPersonName } from '@/core/service/utils/person_name';
import { createServiceByModel } from '@/core/service/rpc';
import { buildAuthzContextCacheKey, buildMethodAccessCacheKey } from '../_request_cache_invalidation';
import { withPermissionGraphBypass, sortStrings, getCompanyScopeFromRequestContext } from './_authz_shared';
import { withFieldRuleBypass, withRecordRuleBypass } from '@/core/service/api/authz_bypass';
import { isInstallModeContext } from '@/core/service/api/authz';
import {
  ensureUserIdentityUnique,
  identityTakenError,
  isUniqueConstraintError,
} from './_identity_unique';
import {
  prepareUserCreateWriteValues,
  assertUpdatePasswordSideChannelAllowed,
  prepareUserUpdateWriteValues,
  hashWirePassword,
  normalizeWirePassword,
  buildUnusablePasswordHash,
} from './_password_write';
import {
  withTrustedPasswordHashForCreate,
} from './_password_write_trust_context';
import { beginUserCreateFinishCompanySkip, requireCreatedUserId } from './_create_finish_company_skip';
import { evaluatePersonMethodAccess, resolveMethodAccessMeta } from './_method_access';
import type { MethodAccessDecision } from './_method_access';
import {
  assertCreateNotSystemUser,
  assertNotSystemUserRow,
  assertUsersNotSystem,
  excludeSystemUserCondition,
  lookupTechnicalUser,
  searchOptionsWithoutSystemFlag,
  shouldHideSystemUsers,
  userMayOmitCompany,
} from './_system_user';
import {
  assertUsersCanChangeActive,
  assertUsersCanDeactivate,
  loadUserActiveRows,
} from './_user_activate';
import {
  assertAuthIsActiveWriteAllowed,
  normalizeAuthIds,
  withAuthIsActiveInternalWrite,
} from '../_is_active_write';

const Language = createServiceByModel<typeof LanguageModel>('base.Language');
import {
  andCondition,
  assertCanWriteUsers,
  assertHomeCompanyStillGrantedForUsers,
  userVisibilityCondition,
  withDeferredHomeCompanyGrantCheck,
} from './_grant_acl';
import { applyUserGrants, rethrowGrantWriteError, takeGrantWrite, wantsGrantField } from './_grant_write';
import {
  buildAllowedCompanyIds,
  computeTokenCompanyScope,
  createSwitchCompanyScopeAuditEmitter,
  normalizeRequestedEnabledCompanyIds,
  normalizeScopeId,
  readStoredEnabledCompanyIds,
  uniqScopeIds,
  validateSwitchCompanyScopeInput,
} from './_lifecycle_scope';
import {
  ensureCreatedUserIdOrThrow,
  ensureRegistrationIdentityUnique,
  issueLoginTokensAndSession,
  normalizeInstallUserCreateValues,
  persistBrowserTimezoneIfEmpty,
  provisionRegisteredUserBaseline,
  refreshTokensWithLatestMetadata,
  revokeLogoutArtifacts,
  validateAndHashRegistrationInput,
  validateLoginCandidateOrThrow,
} from './_lifecycle_auth';
import {
  completeInitialSetupForUser,
  isInitialSetupComplete,
} from './_lifecycle_complete_initial_setup';
import {
  isSelfRegistrationAllowed,
  readPublicAuthPolicy,
} from './_auth_app_settings';
import {
  pickCompleteInitialSetupReq,
  pickRegisterUserInput,
  normalizeDeviceInfoInput,
  type ChangePasswordReq,
  type ChangePasswordResp,
  type CompleteInitialSetupReq,
  type CompleteInitialSetupResp,
  type GetInitialSetupStateReq,
  type GetInitialSetupStateResp,
  type GetPublicAuthPolicyReq,
  type GetPublicAuthPolicyResp,
  type ResolveTechnicalPrincipalReq,
  type ResolveTechnicalPrincipalResp,
  type LoginReq,
  type LogoutReq,
  type RefreshTokensReq,
  type RegisterReq,
  type RegisterResp,
  type SetPasswordReq,
  type SetPasswordResp,
  type SwitchCompanyScopeReq,
} from './_session_envelopes';
import { buildChangedPasswordHash, normalizeChangePasswordInput } from './_change_password';
import { loadPermissionStateMethodPacks } from './_permission_state_acl';
import { buildUiPermissionProjection } from './_permission_state_ui';
import { evaluateFieldRules } from './_field_rule_eval';
import { evaluateRecordRuleCondition } from './_record_rule_eval';
import { buildAuthzContext, computePermStateVersion } from './_authz_context';

export type {
  ChangePasswordReq,
  ChangePasswordResp,
  CompleteInitialSetupAdmin,
  CompleteInitialSetupOrganization,
  CompleteInitialSetupReq,
  CompleteInitialSetupResp,
  GetInitialSetupStateReq,
  GetInitialSetupStateResp,
  GetPublicAuthPolicyReq,
  GetPublicAuthPolicyResp,
  LoginReq,
  LogoutReq,
  RefreshTokensReq,
  RegisterReq,
  RegisterResp,
  RegisterUserInput,
  SetPasswordReq,
  SetPasswordResp,
  SwitchCompanyScopeReq,
} from './_session_envelopes';

/** Req for {@link User.CheckMethodAccess}. */
export type CheckMethodAccessReq = {
  CompanyId: string;
  ServiceFullName: string;
};

/** Params for {@link User.GetRecordRuleCondition}. */
export type GetRecordRuleConditionParams = {
  Model: string;
  Op: string;
};

/** Trusted client IP for the current request, empty when the runtime did not observe one. */
function sessionClientIp(): string {
  const clientIp = getCurrentReq()?.clientIp;
  if (typeof clientIp !== 'string') return '';
  const value = clientIp.trim();
  return value.length > 0 && value.length <= 45 ? value : '';
}

function requireSessionEnvelope(req: unknown, verb: string): asserts req is Record<string, unknown> {
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('%s requires a payload', { scope: 'service/models/user' }, verb),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
}

/**
 * Auth user model with identity, token, and company-scope operations.
 *
 * Layout: this file is the only non-`_` entry under `models/user/`. Register /
 * Login / Refresh / Logout / SwitchCompanyScope orchestrate here and call
 * adjacent `user/_lifecycle_*` / `user/_authz_*` / eval helpers. Other modules
 * extend via `@Model('User') export default class User extends UserBase` (import UserBase
 * from `@/auth/service/models` or `@/auth/service/models/user/user`).
 *
 * Extends {@link AttachmentOwnerMixin} so Avatar bind/unbind dials
 * `document.Attachment`.
 */
/** Activate command envelope (gRPC: auth.User/Activate). */
export type UserActivateReq = {
  Ids: string[];
};

/** One user after Activate: the account can sign in again. */
export type UserActivateRecord = {
  Id: string;
  Username: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type UserActivateResp = {
  Records: UserActivateRecord[];
};

/** Deactivate command envelope (gRPC: auth.User/Deactivate). */
export type UserDeactivateReq = {
  Ids: string[];
};

/** One user after Deactivate: the record stays on file but cannot sign in. */
export type UserDeactivateRecord = {
  Id: string;
  Username: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type UserDeactivateResp = {
  Records: UserDeactivateRecord[];
};

@Model('User')
export default class User extends AttachmentOwnerMixin {
  /**
   * Unique username used for sign-in.
   */
  @Field({
    type: 'varchar',
    size: 100,
    unique: true,
    notNull: true,
    tracking: true,
    string: _lt('Username', { scope: 'auth.model.User.fields' }),
    help: _lt('Login name. Unique even among deleted users.', {
      scope: 'auth.model.User.fields',
    }),
  })
  Username: string;

  /**
   * Primary email address for the user.
   */
  @Field({
    type: 'varchar',
    size: 100,
    unique: true,
    tracking: true,
    string: _lt('Email', { scope: 'auth.model.User.fields' }),
    help: _lt('Optional. When set, it can also be used to sign in and must be unique.', {
      scope: 'auth.model.User.fields',
    }),
  })
  Email: string;

  /**
   * Optional phone number for the user.
   */
  @Field({
    type: 'varchar',
    size: 20,
    unique: true,
    tracking: true,
    string: _lt('Phone', { scope: 'auth.model.User.fields' }),
    help: _lt('Optional contact number. When set, it must be unique and cannot be used to sign in.', {
      scope: 'auth.model.User.fields',
    }),
  })
  Phone: string;

  /**
   * Stored password hash for local authentication.
   * Interactive ORM denies read/write for every role; Login and password verbs
   * reach the column through field-rule skip or bypass.
   */
  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    copy: false,
    secret: true,
    string: _lt('Password Hash', { scope: 'auth.model.User.fields' }),
  })
  PasswordHash: string;

  /**
   * Whether a usable local login password is provisioned (not the Create placeholder).
   * False after admin Create without Password; true after set-password / Register / install.
   * Inverse of an admin "Set password" CTA; extensible beside future invite/SSO flags.
   */
  @Field({
    type: 'boolean',
    default: () => true,
    copy: false,
    string: _lt('Has Usable Password', { scope: 'auth.model.User.fields' }),
    help: _lt('True when a login password is provisioned. False after admin create without a password.', {
      scope: 'auth.model.User.fields',
    }),
  })
  HasUsablePassword: boolean;

  /**
   * Given name used in profile and display contexts.
   */
  @Field({
    type: 'varchar',
    size: 100,
    index: true,
    string: _lt('First Name', { scope: 'auth.model.User.fields' }),
  })
  FirstName: string;

  /**
   * Family name used in profile and display contexts.
   */
  @Field({
    type: 'varchar',
    size: 100,
    index: true,
    string: _lt('Last Name', { scope: 'auth.model.User.fields' }),
  })
  LastName: string;

  /**
   * Computed full name derived from first and last name.
   */
  @Field({
    type: 'varchar',
    size: 200,
    string: _lt('Full Name', { scope: 'auth.model.User.fields' }),
    help: _lt('Generated from first name, last name, and the language person-name format.', {
      scope: 'auth.model.User.fields',
    }),
  })
  FullName: string;

  @Compute<User>('FullName', {
    deps: ['FirstName', 'LastName', 'LanguageId'],
  })
  async computeFullName() {
    const first = String(this.FirstName ?? '').trim();
    const last = String(this.LastName ?? '').trim();
    let template: string | undefined;
    const languageId = normalizeRefId(this.LanguageId);
    if (languageId) {
      try {
        const rows = await Language.Search(['Id', '=', languageId], {
          fields: ['PersonNameFormat'],
          limit: 1,
        });
        const raw = rows?.[0]?.PersonNameFormat;
        if (raw != null) template = String(raw);
      } catch {
        // Best-effort; fall back to default template in formatPersonName.
      }
    }
    return formatPersonName({ FirstName: first, LastName: last }, template);
  }

  /**
   * Optional avatar image for the user profile.
   */
  @Field({
    type: 'image',
    index: true,
    string: _lt('Avatar', { scope: 'auth.model.User.fields' }),
  })
  Avatar?: string;

  /**
   * Preferred terminology language. Empty uses the session default.
   */
  @Field<LanguageModel>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Language' },
    condition: ['IsActive', '=', true],
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Language', { scope: 'auth.model.User.fields' }),
    help: _lt('Language for the UI and terminology. Empty uses the session default.', {
      scope: 'auth.model.User.fields',
    }),
  })
  LanguageId?: string | null;

  /**
   * Preferred IANA timezone for localization and display.
   */
  @Field({
    type: 'selection',
    selection: () => listIanaTimezoneSelection(),
    size: 64,
    tracking: true,
    string: _lt('Time Zone', { scope: 'auth.model.User.fields' }),
    help: _lt('Display timezone. Empty uses the browser timezone on first login.', {
      scope: 'auth.model.User.fields',
    }),
  })
  Timezone: string | null;

  /**
   * UI color theme (light, dark, or follow the system).
   */
  @Field({
    type: 'selection',
    // Static list (not a callable): decorator attaches labelText so FieldsGet can translate.
    selection: [
      { value: 'light', label: _lt('Light', { scope: 'auth.model.User.fields' }) },
      { value: 'dark', label: _lt('Dark', { scope: 'auth.model.User.fields' }) },
      { value: 'auto', label: _lt('System', { scope: 'auth.model.User.fields' }) },
    ],
    default: () => 'light',
    tracking: true,
    string: _lt('Theme', { scope: 'auth.model.User.fields' }),
  })
  Theme: 'light' | 'dark' | 'auto' | null;

  /**
   * Spacing density for lists and the app shell.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'comfortable', label: _lt('Comfortable', { scope: 'auth.model.User.fields' }) },
      { value: 'compact', label: _lt('Compact', { scope: 'auth.model.User.fields' }) },
    ],
    default: () => 'comfortable',
    tracking: true,
    string: _lt('Density', { scope: 'auth.model.User.fields' }),
  })
  Density: 'comfortable' | 'compact' | null;

  /**
   * Primary (home) company for the user.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    tracking: true,
    string: _lt('Primary Company', { scope: 'auth.model.User.fields' }),
    help: _lt('Home company for this user. Distinct from additional companies and from the active write company. It must stay in the accessible companies.', {
      scope: 'auth.model.User.fields',
    }),
  })
  CompanyId: string;

  /**
   * Companies the user may access, computed from live company grants.
   */
  @Field<Company>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    readonly: true,
    string: _lt('Accessible Companies', { scope: 'auth.model.User.fields' }),
    help: _lt('Companies this user can access. Computed from company-specific role grants. Global grants do not add companies, except a global auth.admin grant which includes every active company.', {
      scope: 'auth.model.User.fields',
    }),
  })
  CompanyIds: string[];

  /**
   * Distinct company ids from live company grants. Global grants do not add companies,
   * except a live global auth.admin grant which includes every active company.
   */
  @SqlCompute<User>('CompanyIds')
  sqlCompanyIds() {
    const selfIdRef = this.$sql.col('auth_user', 'Id');
    const dialect = String(resolveChoysum()?.db?.dialectName || 'postgres').toLowerCase();
    const companyGrantFilter = sql`
      ur.user_id = ${selfIdRef}
      and ur.deleted_at is null
      and ur.grant_all_companies = false
      and ur.grant_company_id is not null
    `;
    const platformAdminGrant = sql`
      exists (
        select 1
        from auth_user_role ur
        inner join auth_role r on r.id = ur.role_id
        where ur.user_id = ${selfIdRef}
          and ur.deleted_at is null
          and ur.grant_all_companies = true
          and r.deleted_at is null
          and r.code = 'auth.admin'
      )
    `;
    const accessibleIds = sql`
      select c.id as grant_company_id
      from base_company c
      where ${platformAdminGrant}
        and c.deleted_at is null
        and c.is_active = true
      union
      select distinct ur.grant_company_id as grant_company_id
      from auth_user_role ur
      where ${companyGrantFilter}
    `;

    if (dialect === 'sqlite') {
      return sql<unknown>`
        (
          select coalesce(json_group_array(grant_company_id), json('[]'))
          from (
            ${accessibleIds}
          )
        )
      `;
    }

    if (dialect === 'mysql') {
      return sql<unknown>`
        (
          select coalesce(json_arrayagg(grant_company_id), json_array())
          from (
            ${accessibleIds}
          ) grant_rows
        )
      `;
    }

    return sql<unknown>`
      (
        select coalesce(json_agg(grant_company_id), '[]'::json)
        from (
          ${accessibleIds}
        ) grant_rows
      )
    `;
  }

  /**
   * Current write company for the signed-in work context (must stay in EnabledCompanyIds).
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    string: _lt('Active Company', { scope: 'auth.model.User.fields' }),
    help: _lt('Company used for current write operations. Updated when switching company.', {
      scope: 'auth.model.User.fields',
    }),
  })
  ActiveCompanyId?: string | null;

  /**
   * Current readable company working set (subset of CompanyIds).
   */
  @Field<Company>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    string: _lt('Enabled Companies', { scope: 'auth.model.User.fields' }),
    help: _lt('Readable company scope for the current session. Must be a subset of accessible companies. Updated when switching company.', {
      scope: 'auth.model.User.fields',
    }),
  })
  EnabledCompanyIds?: string[];

  /**
   * Whether the account is currently active.
   */
  @Field({
    type: 'boolean',
    default: () => true,
    index: true,
    tracking: true,
    string: _lt('Active', { scope: 'auth.model.User.fields' }),
    help: _lt('Inactive users stay on file but cannot sign in. After create, change this with Activate or Deactivate.', {
      scope: 'auth.model.User.fields',
    }),
  })
  IsActive: boolean;

  /**
   * Timestamp of the most recent successful login.
   */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Last Login', { scope: 'auth.model.User.fields' }),
    help: _lt('Time of the most recent successful sign-in.', {
      scope: 'auth.model.User.fields',
    }),
  })
  LastLogin: Date;

  /**
   * Sessions currently associated with the user.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => Session, inverseField: 'UserId' },
    copy: false,
    string: _lt('Sessions', { scope: 'auth.model.User.fields' }),
  })
  Sessions: Session[];

  /**
   * Active (not revoked) tokens associated with the user.
   * Matches Token collection's default "Not Revoked" Search preset.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => Token, inverseField: 'UserId' },
    condition: ['Revoked', '=', false],
    copy: false,
    string: _lt('Tokens', { scope: 'auth.model.User.fields' }),
  })
  Tokens: Token[];

  /**
   * Live session rows for this user. Form stats Browse this count instead of the Sessions collection.
   */
  @Field({
    type: 'int',
    readonly: true,
    copy: false,
    string: _lt('Session Count', { scope: 'auth.model.User.fields' }),
    help: _lt('Number of login session records for this user, including expired and revoked sessions that are not deleted.', {
      scope: 'auth.model.User.fields',
    }),
  })
  SessionCount: number;

  /** Count of live `auth_session` rows owned by this user. */
  @SqlCompute<User>('SessionCount')
  sqlSessionCount() {
    const selfIdRef = this.$sql.col('auth_user', 'Id');
    return sql<unknown>`
      (
        select count(*)
        from auth_session s
        where s.user_id = ${selfIdRef}
          and s.deleted_at is null
      )
    `;
  }

  /**
   * Live, not-revoked tokens for this user. Matches the Tokens OneToMany condition.
   */
  @Field({
    type: 'int',
    readonly: true,
    copy: false,
    string: _lt('Token Count', { scope: 'auth.model.User.fields' }),
    help: _lt('Number of tokens for this user that are not revoked, including refresh tokens.', {
      scope: 'auth.model.User.fields',
    }),
  })
  TokenCount: number;

  /** Count of live `auth_token` rows owned by this user with revoked = false. */
  @SqlCompute<User>('TokenCount')
  sqlTokenCount() {
    const selfIdRef = this.$sql.col('auth_user', 'Id');
    return sql<unknown>`
      (
        select count(*)
        from auth_token t
        where t.user_id = ${selfIdRef}
          and t.deleted_at is null
          and t.revoked = false
      )
    `;
  }

  /**
   * Roles granted to the user through the auth graph.
   */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => UserRole,
      targetModel: () => Role,
      joinField: 'UserId',
      inverseJoinField: 'RoleId',
    },
    condition: ['IsActive', '=', true],
    readonly: true,
    string: _lt('Roles', { scope: 'auth.model.User.fields' }),
  })
  Roles: Role[];

  /**
   * Role grants for this user. Each row is a company-scoped or global UserRole.
   */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => UserRole, inverseField: 'UserId' },
    copy: false,
    string: _lt('Role Grants', { scope: 'auth.model.User.fields' }),
    help: _lt('Company-scoped and global role grants for this user.', {
      scope: 'auth.model.User.fields',
    }),
  })
  Grants: UserRole[];

  /**
   * Cleared / blank timezone is stored as null; non-empty values must be valid IANA ids.
   */
  @Constraint<User>(['Timezone'])
  validateTimezoneConstraint(): void {
    const raw = this.Timezone;
    if (raw == null || !String(raw).trim()) {
      this.Timezone = null;
      return;
    }
    const timezone = String(raw).trim();
    if (!isIanaTimezone(timezone)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Invalid IANA timezone: %s', { scope: 'service/models/user' }, timezone),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    this.Timezone = timezone;
  }

  /**
   * Normalize Theme to a known selection value or null.
   */
  @Constraint<User>(['Theme'])
  normalizeThemeConstraint(): void {
    const raw = this.Theme;
    this.Theme = raw === 'light' || raw === 'dark' || raw === 'auto' ? raw : null;
  }

  /**
   * Normalize Density; legacy `standard` maps to comfortable.
   */
  @Constraint<User>(['Density'])
  normalizeDensityConstraint(): void {
    const raw = this.Density as string | null | undefined;
    if (raw === 'compact') {
      this.Density = 'compact';
      return;
    }
    if (raw === 'comfortable' || raw === 'standard') {
      this.Density = 'comfortable';
      return;
    }
    this.Density = null;
  }

  /**
   * Interactive users must have a primary company.
   */
  @Constraint<User>(['CompanyId', 'Username', 'Id'])
  async requirePrimaryCompanyConstraint(): Promise<void> {
    if (await userMayOmitCompany(this)) return;
    const companyId = normalizeScopeId(this.CompanyId);
    if (!companyId) {
      // Password create seeds Username/PasswordHash first; CompanyId arrives on the follow-up write.
      if (!normalizeScopeId(this.ActiveCompanyId)) return;
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Primary company is required', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  }

  /**
   * When company grants exist, the primary company must be one of them.
   */
  @Constraint<User>(['CompanyId', 'CompanyIds', 'Username', 'Id'])
  async primaryCompanyInGrantsConstraint(): Promise<void> {
    if (await userMayOmitCompany(this)) return;
    const allowed = buildAllowedCompanyIds(this);
    if (allowed.length === 0) return;
    const companyId = normalizeScopeId(this.CompanyId);
    if (companyId && !allowed.includes(companyId)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Primary company must be included in the user company grants', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  }

  /**
   * Keep ActiveCompanyId / EnabledCompanyIds inside CompanyIds.
   */
  @Constraint<User>(['ActiveCompanyId', 'EnabledCompanyIds', 'CompanyId', 'CompanyIds'])
  trimCompanyWorkContextConstraint(): void {
    const allowed = buildAllowedCompanyIds(this);
    let enabled = readStoredEnabledCompanyIds(this).filter(id => allowed.includes(id));
    let active = normalizeScopeId(this.ActiveCompanyId);

    if (active && !allowed.includes(active)) {
      active = '';
    }
    if (!active) {
      const fallback = normalizeScopeId(this.CompanyId);
      active = fallback && allowed.includes(fallback) ? fallback : allowed[0] || '';
    }
    if (active && !enabled.includes(active)) {
      enabled = [active, ...enabled];
    }
    if (!enabled.length && active) {
      enabled = [active];
    }

    this.ActiveCompanyId = active || null;
    this.EnabledCompanyIds = uniqScopeIds(enabled);
  }

  /**
   * LanguageId must reference an active base.Language row.
   */
  @Constraint<User>(['LanguageId'])
  async validateLanguageConstraint(): Promise<void> {
    const languageId = normalizeRefId(this.LanguageId);
    if (!languageId) {
      this.LanguageId = null;
      return;
    }
    const active = await Language.Search(
      {
        And: [
          ['Id', '=', languageId],
          ['IsActive', '=', true],
        ],
      },
      { fields: ['Id'], limit: 1 }
    );
    if (!active?.length) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Invalid or inactive language: %s', { scope: 'service/models/user' }, languageId),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    this.LanguageId = languageId;
  }

  /**
   * After create, IsActive flips only via Activate/Deactivate.
   */
  @Constraint<User>(['IsActive', 'Id'])
  async validateIsActiveConstraint(): Promise<void> {
    const currentId = String(this.Id || '').trim();
    if (!currentId) return;
    if (this.IsActive === undefined) return;
    const existingRows = await User.Search(['Id', '=', currentId], {
      fields: ['IsActive'],
      includeSystemUsers: true,
      limit: 1,
    } as any);
    if (!existingRows?.length) return;
    const prevActive = Boolean(existingRows[0]?.IsActive);
    assertAuthIsActiveWriteAllowed({
      model: 'User',
      currentId,
      nextIsActive: this.IsActive,
      prevActive,
      message: _t('Use User.Activate or User.Deactivate to change active state', {
        scope: 'service/models/user',
      }),
    });
  }

  /**
   * Allow users to sign in again (sets IsActive=true).
   * gRPC: auth.User/Activate
   */
  public static async Activate(req: UserActivateReq): Promise<UserActivateResp> {
    const ids = normalizeAuthIds(req?.Ids);
    if (!ids.length) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Ids is required', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    await lockRowsById(this as unknown as ModelCtor<User>, ids);
    await loadUserActiveRows(ids);
    await assertUsersCanChangeActive(User, ids);
    const byId = new Map<string, UserActivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withAuthIsActiveInternalWrite('User', id, async () => {
          const row = await this.Browse(id, ['Id', 'Username', 'IsActive'] as any);
          if (!row) {
            throw newAuthError({
              code: AuthErrCode.USER_NOT_FOUND,
              message: _t('User not found', { scope: 'service/models/user' }),
            }).withGrpcCode(GrpcCode.NotFound);
          }
          const updated = await this.UpdateById(id, { IsActive: true } as any, ['Id', 'Username', 'IsActive'] as any);
          return {
            Id: String((updated as User).Id || id),
            Username: String((updated as User).Username || (row as User).Username || ''),
            IsActive: true as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Keep users on file but stop them from signing in (sets IsActive=false).
   * gRPC: auth.User/Deactivate
   */
  public static async Deactivate(req: UserDeactivateReq): Promise<UserDeactivateResp> {
    const ids = normalizeAuthIds(req?.Ids);
    if (!ids.length) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Ids is required', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    await lockRowsById(this as unknown as ModelCtor<User>, ids);
    await loadUserActiveRows(ids);
    await assertUsersCanChangeActive(User, ids);
    assertUsersCanDeactivate(ids);
    const byId = new Map<string, UserDeactivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withAuthIsActiveInternalWrite('User', id, async () => {
          const row = await this.Browse(id, ['Id', 'Username', 'IsActive'] as any);
          if (!row) {
            throw newAuthError({
              code: AuthErrCode.USER_NOT_FOUND,
              message: _t('User not found', { scope: 'service/models/user' }),
            }).withGrpcCode(GrpcCode.NotFound);
          }
          const updated = await this.UpdateById(id, { IsActive: false } as any, ['Id', 'Username', 'IsActive'] as any);
          return {
            Id: String((updated as User).Id || id),
            Username: String((updated as User).Username || (row as User).Username || ''),
            IsActive: false as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /** Search including soft-deleted rows (Username/Email/Phone UNIQUE spans them). */
  private static searchIdentityIncludingDeleted(
    condition: unknown,
    options?: { fields?: string[]; withDeleted?: boolean; limit?: number }
  ) {
    return User.Search(condition as any, { ...(options || {}), includeSystemUsers: true } as any) as Promise<
      Array<{ Id?: string }>
    >;
  }

  private static async assertIdentityUnique(
    values: Record<string, unknown>,
    excludeIds?: Iterable<string>
  ): Promise<void> {
    await ensureUserIdentityUnique(values, User.searchIdentityIncludingDeleted, { excludeIds });
  }

  private static assertCreatePayloadCompanyScope(values: Record<string, unknown>): void {
    const { enabledCompanyIds } = getCompanyScopeFromRequestContext();
    const enabled = uniqScopeIds(enabledCompanyIds);
    if (enabled.length === 0) return;

    const companyId = normalizeScopeId(values.CompanyId);
    if (companyId && !enabled.includes(companyId)) {
      throw new ChoysumError({
        domain: 'core.repository',
        code: 'company_scope_violation',
        message: _t('company scope violation', { scope: 'service/models/user' }),
      });
    }

  }

  private static stripComputedCompanyIds(values: Record<string, unknown>): void {
    if (Object.prototype.hasOwnProperty.call(values, 'CompanyIds')) {
      delete values.CompanyIds;
    }
  }

  private static async applyUserVisibility(condition: any): Promise<any> {
    const extra = await userVisibilityCondition();
    return andCondition(condition, extra);
  }

  private static async createWithIdentityGuard(
    payload: Partial<Insertable<User>>,
    returnFields: any,
  ): Promise<any> {
    await User.assertIdentityUnique(payload as Record<string, unknown>);
    const source = { ...(payload as Record<string, unknown>) };
    User.stripComputedCompanyIds(source);
    const passwordHash = typeof source.PasswordHash === 'string' ? source.PasswordHash : '';

    const insert = async () => {
      if (!isInstallModeContext()) {
        User.assertCreatePayloadCompanyScope(source);
      }
      // Install skips field rules, so one insert can include PasswordHash.
      if (!passwordHash || isInstallModeContext()) {
        return await super.Create(source as Partial<Insertable<User>>, returnFields);
      }
      delete source.PasswordHash;
      // PasswordHash is field-rule denied and notNull. Username is also notNull
      // and has no column default, so it shares this insert. Every other column
      // is written afterward without a field-rule bypass (field rules still apply).
      // The follow-up Update/Browse must see the just-created row, so record-rule
      // and company scope are skipped for that completion only.
      return await this.withSavepoint(async () => {
        const seed: Record<string, unknown> = { PasswordHash: passwordHash };
        if (Object.prototype.hasOwnProperty.call(source, 'Username')) {
          seed.Username = source.Username;
          delete source.Username;
        }
        if (Object.prototype.hasOwnProperty.call(source, 'Id')) {
          seed.Id = source.Id;
          delete source.Id;
        }
        // Seed IsActive so the finish Update does not look like an after-create flip.
        if (Object.prototype.hasOwnProperty.call(source, 'IsActive')) {
          seed.IsActive = source.IsActive;
          delete source.IsActive;
        }
        const seeded = await withFieldRuleBypass(() =>
          super.Create(seed as Partial<Insertable<User>>, ['Id'] as any)
        );
        const id = requireCreatedUserId(seeded as { Id?: string });
        const finishCreate = async () => {
          if (Object.keys(source).length > 0) {
            await super.UpdateById(id, source as Partial<Insertable<User>>, ['Id'] as any);
          }
          if (returnFields == null) {
            return await super.Browse(id);
          }
          return await super.Browse(id, returnFields);
        };
        const req = getCurrentReq() as Record<string, unknown> | undefined;
        const releaseCompanySkip = beginUserCreateFinishCompanySkip(req);
        try {
          return await withRecordRuleBypass(finishCreate);
        } finally {
          releaseCompanySkip();
        }
      });
    };

    try {
      const created = await insert();
      await User.provisionHomeCompanyGrant(created, payload as Record<string, unknown>);
      return created;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        await User.assertIdentityUnique(payload as Record<string, unknown>);
        throw identityTakenError();
      }
      throw err;
    }
  }

  /**
   * First company grant so computed CompanyIds includes the primary company.
   */
  private static async provisionHomeCompanyGrant(created: unknown, source: Record<string, unknown>): Promise<void> {
    const userId = String((created as { Id?: string } | undefined)?.Id || '').trim();
    if (await userMayOmitCompany({ Id: userId, Username: source.Username })) return;
    const companyId = normalizeScopeId(source.CompanyId);
    if (!userId || !companyId) return;
    await withPermissionGraphBypass(async () => {
      const roles = await Role.Search(['Code', '=', 'auth.user'], { fields: ['Id'], limit: 1 });
      const roleId = String(roles?.[0]?.Id || '').trim();
      if (!roleId) return;
      const existing = await UserRole.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['RoleId', '=', roleId],
            ['GrantCompanyId', '=', companyId],
            ['GrantAllCompanies', '=', false],
          ],
        },
        { fields: ['Id'], limit: 1 }
      );
      if (!existing?.length) {
        await UserRole.Create(
          {
            UserId: { Id: userId },
            RoleId: { Id: roleId },
            GrantCompanyId: companyId,
            GrantAllCompanies: false,
          } as any,
          ['Id'] as any
        );
      }
      const row = await User.Browse(userId, ['Id', 'CompanyId', 'CompanyIds', 'ActiveCompanyId', 'EnabledCompanyIds'] as any);
      const allowed = buildAllowedCompanyIds(row as any);
      if (!allowed.includes(companyId)) return;
      const active = normalizeScopeId((row as any)?.ActiveCompanyId);
      const enabled = readStoredEnabledCompanyIds(row as any).filter(id => allowed.includes(id));
      if (active && allowed.includes(active) && enabled.includes(active)) return;
      await User.UpdateById(
        userId,
        {
          ActiveCompanyId: companyId,
          EnabledCompanyIds: enabled.includes(companyId) ? enabled : [companyId, ...enabled],
        } as any,
        ['Id'] as any
      );
    });
  }

  /**
   * Create a user row.
   * install_mode: plain Password → PasswordHash (web $CH$ contract).
   * Otherwise: Password → hash, or an unusable placeholder when neither Password nor a
   * trusted PasswordHash is present. PasswordHash is written under field-rule bypass;
   * Username shares that insert because it is notNull and has no column default.
   * Every other column is written without a field-rule bypass.
   * Username/Email/Phone uniqueness is checked including soft-deleted rows so conflicts
   * surface as USERNAME_TAKEN / EMAIL_TAKEN / PHONE_TAKEN instead of a raw DB error.
   */
  static async Search(condition: any = [], options?: any): Promise<any> {
    const nextOptions = searchOptionsWithoutSystemFlag(options);
    const hidden = shouldHideSystemUsers(options) ? await excludeSystemUserCondition(condition) : condition;
    const nextCondition = await User.applyUserVisibility(hidden);
    return super.Search(nextCondition, nextOptions);
  }

  static async Browse(id: string, fields?: any, options?: any): Promise<any> {
    const row = await super.Browse(id, fields, options);
    if (!row) return row;
    const extra = await userVisibilityCondition();
    if (!extra) return row;
    const hits = await User.Search(['Id', '=', String(id || '').trim()] as any, {
      fields: ['Id'],
      includeSystemUsers: true,
      limit: 1,
    } as any);
    return Array.isArray(hits) && hits.length > 0 ? row : null;
  }

  static async BrowseMany(ids: string[], fields?: any, options?: any): Promise<any> {
    const rows = await super.BrowseMany(ids, fields, options);
    const extra = await userVisibilityCondition();
    if (!extra) return rows;
    const wanted = (ids || []).map(id => String(id || '').trim()).filter(Boolean);
    const hits = await User.Search(wanted.length ? (['Id', 'in', wanted] as any) : (['Id', '=', ''] as any), {
      fields: ['Id'],
      includeSystemUsers: true,
      limit: wanted.length || 1,
    } as any);
    const visible = new Set((hits || []).map((hit: { Id?: string }) => String(hit?.Id || '').trim()).filter(Boolean));
    return (rows || []).filter((row: { Id?: string }) => visible.has(String(row?.Id || '').trim()));
  }

  static async Count(condition: any = [], options?: any): Promise<number> {
    const nextOptions = searchOptionsWithoutSystemFlag(options);
    const hidden = shouldHideSystemUsers(options) ? await excludeSystemUserCondition(condition) : condition;
    const nextCondition = await User.applyUserVisibility(hidden);
    return super.Count(nextCondition, nextOptions);
  }

  static async NameSearch(name: string, condition: any = [], options?: any): Promise<any> {
    const nextOptions = searchOptionsWithoutSystemFlag(options);
    const hidden = shouldHideSystemUsers(options) ? await excludeSystemUserCondition(condition) : condition;
    const nextCondition = await User.applyUserVisibility(hidden);
    return super.NameSearch(name, nextCondition, nextOptions);
  }

  static async Create(
    value: Partial<Insertable<User>> & { Password?: string },
    returnFields?: any,
  ): Promise<any> {
    const raw = (value || {}) as Record<string, unknown>;
    assertCreateNotSystemUser(raw);
    const policy = await readPublicAuthPolicy();
    const prepared = prepareUserCreateWriteValues(raw, { passwordMinLength: policy.PasswordMinLength });
    const grantWrite = takeGrantWrite(prepared.values as Record<string, unknown>, 'Grants');
    let created: any;
    if (!prepared.passwordHashToWrite) {
      const normalized = normalizeInstallUserCreateValues(prepared.values) as Record<string, unknown>;
      if (typeof normalized.PasswordHash === 'string' && normalized.PasswordHash.length > 0) {
        normalized.HasUsablePassword = true;
      }
      created = await User.createWithIdentityGuard(normalized as Partial<Insertable<User>>, returnFields);
    } else {
      const payload = {
        ...prepared.values,
        PasswordHash: prepared.passwordHashToWrite,
      } as Partial<Insertable<User>>;
      created = await User.createWithIdentityGuard(payload, returnFields);
    }
    return await User.finishGrantWrite(created, grantWrite, returnFields);
  }

  /** Apply Grants after the user row exists, then re-browse when the caller asked for them. */
  private static async finishGrantWrite(created: any, grantWrite: { present: boolean; operations: unknown }, returnFields: any): Promise<any> {
    if (!grantWrite.present) return created;
    const id = String(created?.Id || '').trim();
    if (!id) return created;
    try {
      return await User.withSavepoint(async () => {
        await withDeferredHomeCompanyGrantCheck(async () => {
          await applyUserGrants(id, grantWrite.operations);
        });
        await assertHomeCompanyStillGrantedForUsers([id]);
        if (wantsGrantField(returnFields, 'Grants')) {
          return await withRecordRuleBypass(() =>
            returnFields == null ? User.Browse(id) : User.Browse(id, returnFields)
          );
        }
        return created;
      });
    } catch (err) {
      rethrowGrantWriteError(err);
    }
  }

  /**
   * Update matching users.
   * Password and PasswordHash are rejected outside install or an explicit internal trust flag.
   * Trusted hash writes use field-rule bypass for that column only (record rules still apply).
   */
  private static conditionForUserIds(ids: string[]): any {
    const normalized = ids.map(id => String(id || '').trim()).filter(Boolean);
    if (normalized.length === 0) return ['Id', '=', ''];
    if (normalized.length === 1) return ['Id', '=', normalized[0]];
    return ['Id', 'in', normalized];
  }

  static async Update(
    condition: any,
    values: Partial<Insertable<User>> & { Password?: string },
    returnFields?: any,
    options?: any,
  ): Promise<any> {
    const raw = (values || {}) as Record<string, unknown>;
    User.stripComputedCompanyIds(raw);
    assertUpdatePasswordSideChannelAllowed(raw);
    const guardedTargets = await User.Search(condition, {
      fields: ['Id'] as any,
      includeSystemUsers: true,
      ...(options || {}),
    } as any);
    if (Object.prototype.hasOwnProperty.call(raw, 'Grants')) {
      const ids = (guardedTargets || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean);
      if (ids.length !== 1) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('User.Update with Grants only supports a single record', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
      return [await User.UpdateById(ids[0], raw as any, returnFields, options)];
    }
    await assertUsersNotSystem(
      User,
      (guardedTargets || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean)
    );
    await assertCanWriteUsers((guardedTargets || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean));
    const passwordWire = typeof raw.Password === 'string' && raw.Password.length > 0 ? raw.Password : '';
    let usernameHint = typeof raw.Username === 'string' ? String(raw.Username).trim() : '';

    if (passwordWire) {
      const policy = await readPublicAuthPolicy();
      const normalizedPassword = normalizeWirePassword(passwordWire, policy.PasswordMinLength);
      // $CH$ embeds a single username; applying one transport hash to many users locks out all but one.
      if (normalizedPassword.startsWith('$CH$')) {
        const chTargets = await User.Search(condition, { fields: ['Id'] as any, ...(options || {}) });
        const chIds = (chTargets || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean);
        if (chIds.length > 1) {
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t('Client-hashed password cannot update multiple users', {
              scope: 'service/models/user',
            }),
          }).withGrpcCode(GrpcCode.InvalidArgument);
        }
      }
      if (!normalizedPassword.startsWith('$CH$') && !usernameHint) {
        const targets = await User.Search(condition, { fields: ['Id', 'Username'] as any, ...(options || {}) });
        const rows = (targets || [])
          .map((row: any) => ({
            id: String(row?.Id || '').trim(),
            username: String(row?.Username || '').trim(),
          }))
          .filter((row: { id: string }) => row.id);
        if (rows.length === 1) {
          usernameHint = rows[0].username;
        } else if (rows.length > 1) {
          const rest = { ...raw };
          delete rest.Password;
          const preparedRest = prepareUserUpdateWriteValues(rest);
          const identityRest = preparedRest.values as Record<string, unknown>;
          if (
            identityRest.Username !== undefined ||
            identityRest.Email !== undefined ||
            identityRest.Phone !== undefined
          ) {
            await User.assertIdentityUnique(identityRest, rows.map((row: any) => row.id));
          }
          return await this.withSavepoint(async () => {
            for (const row of rows as any[]) {
              const hashed = hashWirePassword(passwordWire, row.username, policy.PasswordMinLength);
              await withFieldRuleBypass(() =>
                super.UpdateById(
                  row.id,
                  { PasswordHash: hashed, HasUsablePassword: true } as Partial<Insertable<User>>,
                  ['Id'] as any,
                  options
                )
              );
            }
            if (Object.keys(preparedRest.values).length === 0) {
              return rows.map((row: any) => ({ Id: row.id }));
            }
            return super.Update(
              User.conditionForUserIds(rows.map((row: any) => row.id)),
              preparedRest.values as Partial<Insertable<User>>,
              returnFields,
              options
            );
          });
        }
      }
    }

    const updatePolicy = passwordWire ? await readPublicAuthPolicy() : null;
    const prepared = prepareUserUpdateWriteValues(raw, usernameHint || undefined, {
      passwordMinLength: updatePolicy?.PasswordMinLength,
    });
    const identity = prepared.values as Record<string, unknown>;
    if (
      identity.Username !== undefined ||
      identity.Email !== undefined ||
      identity.Phone !== undefined
    ) {
      const targets = await User.Search(condition, {
        fields: ['Id'] as any,
        includeSystemUsers: true,
        ...(options || {}),
      } as any);
      const excludeIds = (targets || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean);
      await User.assertIdentityUnique(identity, excludeIds);
    }
    if (!prepared.passwordHashToWrite) {
      return super.Update(condition, prepared.values as Partial<Insertable<User>>, returnFields, options);
    }
    const passwordPatch = {
      PasswordHash: prepared.passwordHashToWrite,
      HasUsablePassword: true,
    } as Partial<Insertable<User>>;
    const other = { ...prepared.values };
    delete (other as { HasUsablePassword?: unknown }).HasUsablePassword;
    const targetIds = (
      await User.Search(condition, {
        fields: ['Id'] as any,
        includeSystemUsers: true,
        ...(options || {}),
      } as any)
    )
      .map((row: any) => String(row?.Id || '').trim())
      .filter(Boolean);
    const writeCondition = targetIds.length > 0 ? User.conditionForUserIds(targetIds) : condition;
    return await this.withSavepoint(async () => {
      const passwordResult = await withFieldRuleBypass(() =>
        super.Update(writeCondition, passwordPatch, returnFields, options)
      );
      if (Object.keys(other).length > 0) {
        return super.Update(writeCondition, other as Partial<Insertable<User>>, returnFields, options);
      }
      return passwordResult;
    });
  }

  /**
   * Update one user by Id.
   * Password and PasswordHash are rejected outside install or an explicit internal trust flag.
   */
  static async UpdateById(
    id: string,
    values: Partial<Insertable<User>> & { Password?: string },
    returnFields?: any,
    options?: any,
  ): Promise<any> {
    const raw = (values || {}) as Record<string, unknown>;
    User.stripComputedCompanyIds(raw);
    const grantWrite = takeGrantWrite(raw, 'Grants');
    assertUpdatePasswordSideChannelAllowed(raw);
    await assertUsersNotSystem(User, [id]);
    await assertCanWriteUsers([id]);
    let usernameHint = typeof raw.Username === 'string' ? String(raw.Username).trim() : '';
    if (typeof raw.Password === 'string' && raw.Password.length > 0 && !usernameHint) {
      const row = (await this.Browse(id, ['Username'] as any)) as { Username?: string } | null;
      usernameHint = String(row?.Username ?? '').trim();
    }
    const updatePolicy =
      typeof raw.Password === 'string' && raw.Password.length > 0 ? await readPublicAuthPolicy() : null;
    const prepared = prepareUserUpdateWriteValues(raw, usernameHint || undefined, {
      passwordMinLength: updatePolicy?.PasswordMinLength,
    });
    takeGrantWrite(prepared.values as Record<string, unknown>, 'Grants');
    const identity = prepared.values as Record<string, unknown>;
    if (
      identity.Username !== undefined ||
      identity.Email !== undefined ||
      identity.Phone !== undefined
    ) {
      await User.assertIdentityUnique(identity, [id]);
    }
    const writeUser = async () => {
      if (!prepared.passwordHashToWrite) {
        return super.UpdateById(id, prepared.values as Partial<Insertable<User>>, returnFields, options);
      }
      const passwordPatch = {
        PasswordHash: prepared.passwordHashToWrite,
        HasUsablePassword: true,
      } as Partial<Insertable<User>>;
      const other = { ...prepared.values };
      delete (other as { HasUsablePassword?: unknown }).HasUsablePassword;
      return await this.withSavepoint(async () => {
        if (Object.keys(other).length > 0) {
          await super.UpdateById(id, other as Partial<Insertable<User>>, ['Id'] as any, options);
        }
        return await withFieldRuleBypass(() => super.UpdateById(id, passwordPatch, returnFields, options));
      });
    };
    if (!grantWrite.present) {
      return await writeUser();
    }
    try {
      return await User.withSavepoint(async () => {
        await withDeferredHomeCompanyGrantCheck(async () => {
          await applyUserGrants(id, grantWrite.operations);
        });
        // Grant writes can drop the operator out of the active company; this save was already authorized.
        const row = await withRecordRuleBypass(() => writeUser());
        await assertHomeCompanyStillGrantedForUsers([id]);
        if (wantsGrantField(returnFields, 'Grants')) {
          return await withRecordRuleBypass(() =>
            returnFields == null ? User.Browse(id) : User.Browse(id, returnFields)
          );
        }
        return row;
      });
    } catch (err) {
      rethrowGrantWriteError(err);
    }
  }

  /**
   * Anonymous probe: whether initial setup is already complete.
   * Used by the web shell to route SetupPending ↔ Ready without creating a session.
   */
  static async GetInitialSetupState(req: GetInitialSetupStateReq): Promise<GetInitialSetupStateResp> {
    requireSessionEnvelope(req, 'GetInitialSetupState');
    return { Complete: await isInitialSetupComplete() };
  }

  /**
   * Anonymous public auth policy for login, register, setup, and password forms.
   * Does not expose AppSetting keys or setup.completed_at.
   */
  static async GetPublicAuthPolicy(req: GetPublicAuthPolicyReq): Promise<GetPublicAuthPolicyResp> {
    requireSessionEnvelope(req, 'GetPublicAuthPolicy');
    return await readPublicAuthPolicy();
  }

  /**
   * Resolve the seeded technical principal Id from xml_id auth.user_choybot.
   * Used by the user form lock; does not require MetaModelData read.
   */
  static async ResolveTechnicalPrincipal(req: ResolveTechnicalPrincipalReq): Promise<ResolveTechnicalPrincipalResp> {
    requireSessionEnvelope(req, 'ResolveTechnicalPrincipal');
    const lookup = await lookupTechnicalUser();
    if (!lookup.resolved || !lookup.id) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Technical principal is unavailable', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.FailedPrecondition);
    }
    return { Id: lookup.id };
  }

  /**
   * Complete initial setup: write the main company (base.Company/ApplyInitialSetup),
   * then update the seed admin (username, password, language, email) and write
   * auth.AppSetting `setup.completed_at`. Returns UserId; callers Login for a session.
   * Field-level validation errors carry metadata `Field` (e.g. `Organization.CurrencyCode`).
   */
  static async CompleteInitialSetup(req: CompleteInitialSetupReq): Promise<CompleteInitialSetupResp> {
    requireSessionEnvelope(req, 'CompleteInitialSetup');
    const picked = pickCompleteInitialSetupReq(req as Record<string, unknown>);
    if (!picked.Admin) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('CompleteInitialSetup requires an Admin object', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!picked.Organization) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('CompleteInitialSetup requires an Organization object', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (typeof picked.Admin.Username !== 'string' || !picked.Admin.Username.trim()) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('CompleteInitialSetup requires a username', { scope: 'service/models/user' }),
      })
        .withGrpcCode(GrpcCode.InvalidArgument)
        .withMetadata({ Field: 'Admin.Username' });
    }
    if (typeof picked.Admin.Password !== 'string' || picked.Admin.Password.length === 0) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('CompleteInitialSetup requires a password string', { scope: 'service/models/user' }),
      })
        .withGrpcCode(GrpcCode.InvalidArgument)
        .withMetadata({ Field: 'Admin.Password' });
    }
    return await completeInitialSetupForUser(this, {
      Admin: {
        Username: picked.Admin.Username,
        Password: picked.Admin.Password,
        LanguageCode: picked.Admin.LanguageCode ?? '',
        Email: picked.Admin.Email,
      },
      Organization: {
        Name: picked.Organization.Name ?? '',
        CountryCode: picked.Organization.CountryCode,
        CurrencyCode: picked.Organization.CurrencyCode ?? '',
        Timezone: picked.Organization.Timezone ?? '',
      },
    });
  }

  /**
   * Register a new local user and provision the default auth baseline.
   * Returns UserId only (Register result shape B); callers Login for a session.
   */
  static async Register(req: RegisterReq): Promise<RegisterResp> {
    requireSessionEnvelope(req, 'Register');
    if (req.User == null || typeof req.User !== 'object' || Array.isArray(req.User)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Register requires a User object', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (typeof req.Password !== 'string' || req.Password.length === 0) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Register requires a password string', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!(await isSelfRegistrationAllowed())) {
      throw newAuthError({
        code: AuthErrCode.REGISTRATION_DISABLED,
        message: _t('Self-registration is disabled', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.PermissionDenied);
    }
    const userData = pickRegisterUserInput(req.User as Record<string, unknown>);
    const password = req.Password;
    const policy = await readPublicAuthPolicy();
    const passwordHash = validateAndHashRegistrationInput(userData, password, {
      usernameMinLength: policy.UsernameMinLength,
      passwordMinLength: policy.PasswordMinLength,
    });
    await ensureRegistrationIdentityUnique(userData, {
      // UNIQUE spans soft-deleted rows; include them so conflicts are USERNAME_TAKEN / EMAIL_TAKEN.
      searchByUsername: async (username: string) =>
        await this.Search(['Username', '=', username], { withDeleted: true, includeSystemUsers: true } as any),
      searchByEmail: async (email: string) =>
        await this.Search(['Email', '=', email], { withDeleted: true, includeSystemUsers: true } as any),
    });

    try {
      const main = await withPermissionGraphBypass(async () => {
        const CompanyService = createServiceByModel<typeof Company>('base.Company');
        return await CompanyService.Search(['Code', '=', 'MAIN'], { fields: ['Id'], limit: 1 });
      });
      const mainCompanyId = String(main?.[0]?.Id || '').trim();
      // Create the user record first so follow-up provisioning has a stable id.
      const created = await withTrustedPasswordHashForCreate(passwordHash, () =>
        this.Create({ ...userData, CompanyId: mainCompanyId || undefined } as any)
      );

      const userId = ensureCreatedUserIdOrThrow(created?.Id);
      await provisionRegisteredUserBaseline(userId, {
        updateUserCompanyContext: async values => {
          await this.UpdateById(userId, values as Partial<Insertable<User>>, ['Id']);
        },
      });

      // Persist browser IANA when registration left Timezone empty.
      await persistBrowserTimezoneIfEmpty(
        { Id: userId, Timezone: created?.Timezone ?? userData?.Timezone },
        {
          updateTimezone: async (uid, timezone) => {
            await this.UpdateById(uid, { Timezone: timezone }, ['Id']);
          },
        }
      );

      return { UserId: userId };
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.USER_CREATION_FAILED,
        message: _t('User registration failed', { scope: 'service/models/user@Register' }),
      }).withMetadata({ username: String(userData.Username || '') });
    }
  }

  /**
   * Authenticate a local user and create a token pair.
   * Session IP comes from the trusted request client IP.
   */
  static async Login(req: LoginReq): Promise<TokenPair> {
    requireSessionEnvelope(req, 'Login');
    const usernameOrEmail = typeof req.UsernameOrEmail === 'string' ? req.UsernameOrEmail.trim() : '';
    const password = typeof req.Password === 'string' ? req.Password : '';
    if (!usernameOrEmail || !password) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Login requires username and password', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (req.RememberMe != null && typeof req.RememberMe !== 'boolean') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Login requires a boolean RememberMe', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const deviceInfo = normalizeDeviceInfoInput(req.DeviceInfo);
    if (deviceInfo === null) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Login requires an object DeviceInfo', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const users = await this.Search(
      {
        Or: [
          ['Username', '=', usernameOrEmail],
          ['Email', '=', usernameOrEmail],
        ],
      },
      { includeSystemUsers: true } as any
    );
    const user = await validateLoginCandidateOrThrow((users || [])[0], usernameOrEmail, password);

    try {
      // First login with empty User.Timezone + baggage clientTz → persist and refresh metadata.
      const loginUser = await persistBrowserTimezoneIfEmpty(user, {
        updateTimezone: async (uid, timezone) => {
          await this.UpdateById(uid, { Timezone: timezone });
        },
        reloadUser: async uid => await this.Browse(uid),
      });
      const scopedUser = await withPermissionGraphBypass(async () => await this.Browse(String(loginUser.Id)));

      return await issueLoginTokensAndSession(
        scopedUser,
        {
          extractUserMetadata: async u => await this.extractUserMetadata(u),
          updateLastLogin: async (uid: string, timestamp: Date) => {
            await this.UpdateById(uid, { LastLogin: timestamp });
          },
        },
        {
          ipAddress: sessionClientIp(),
          deviceInfo,
          rememberMe: req.RememberMe,
        }
      );
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.TOKEN_CREATION_FAILED,
        message: _t('Login failed: unable to create token pair', { scope: 'service/models/user@Login' }),
      }).withMetadata({ userId: user.Id, username: user.Username });
    }
  }

  /**
   * Build token metadata from the current user record and company scope.
   */
  static async extractUserMetadata(user: User): Promise<TokenMetadata> {
    const userId = String(user?.Id || '').trim();
    const userVersion = Number(new Date(user?.UpdatedAt || Date.now()));
    const permStateVersion = userId ? await computePermStateVersion(userId) : 0;
    const companyScope = computeTokenCompanyScope(user);

    let companyTimezone: string | undefined;
    const activeCompanyId = String(companyScope.activeCompanyId || '').trim();
    if (activeCompanyId) {
      try {
        const CompanyService = createServiceByModel<typeof Company>('base.Company');
        const company = await CompanyService.Browse(activeCompanyId, ['Timezone']);
        const tz = String(company?.Timezone || '').trim();
        if (tz && isIanaTimezone(tz)) companyTimezone = tz;
      } catch {
        // Company may be unavailable during early bootstrap; leave companyTimezone unset.
      }
    }

    let language: string | undefined;
    const languageId = normalizeRefId(user?.LanguageId) || '';
    if (languageId) {
      try {
        const row = await Language.Browse(languageId, ['Code', 'IsActive']);
        const code = String(row?.Code || '').trim();
        if (row && row.IsActive !== false && code) language = code;
      } catch {
        // Missing language row leaves terminology language unset.
      }
    }

    return {
      language,
      timezone: user.Timezone || undefined,
      companyTimezone,
      allowedCompanyIds: companyScope.allowedCompanyIds,
      activeCompanyId: companyScope.activeCompanyId,
      enabledCompanyIds: companyScope.enabledCompanyIds,
      userVersion,
      permStateVersion,
    };
  }

  /**
   * Refresh a token pair using the latest user metadata snapshot.
   */
  static async RefreshTokens(req: RefreshTokensReq): Promise<TokenPair> {
    requireSessionEnvelope(req, 'RefreshTokens');
    if (typeof req.RefreshToken !== 'string' || req.RefreshToken.trim() === '') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('RefreshTokens requires a refresh token', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const refreshToken = req.RefreshToken.trim();
    try {
      return await refreshTokensWithLatestMetadata(refreshToken, {
        browseUser: async (userId: string) => await this.Browse(userId),
        extractUserMetadata: async user => await this.extractUserMetadata(user),
      });
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.TOKEN_REFRESH_FAILED,
        message: _t('Token refresh failed', { scope: 'service/models/user' }),
      });
    }
  }

  /**
   * Switch the current company scope for the authenticated user.
   * - ActiveCompanyId: company used for current write operations.
   * - EnabledCompanyIds: readable company scope; omit defaults to stored EnabledCompanyIds or [ActiveCompanyId].
   *
   * Strict fail-closed validation:
   * - enabled ⊆ allowed
   * - active ∈ enabled
   */
  static async SwitchCompanyScope(req: SwitchCompanyScopeReq): Promise<TokenPair> {
    requireSessionEnvelope(req, 'SwitchCompanyScope');
    if (typeof req.ActiveCompanyId !== 'string' || req.ActiveCompanyId.trim() === '') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('SwitchCompanyScope requires an ActiveCompanyId', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const activeCompanyId = req.ActiveCompanyId.trim();
    const enabledCompanyIds = req.EnabledCompanyIds;
    const userId = String(this.userId || '').trim();
    if (!userId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('User is not logged in', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.Unauthenticated);
    }

    const audit = createSwitchCompanyScopeAuditEmitter('auth.user.switch_company_scope');
    const normalizedRequestedEnabled = normalizeRequestedEnabledCompanyIds(enabledCompanyIds);
    const active = normalizeScopeId(activeCompanyId);
    if (!active) {
      audit.emitOnce({
        ok: false,
        userId,
        targetActive: active,
        targetEnabled: null,
        reason: 'activeCompanyId cannot be empty',
      });
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('activeCompanyId cannot be empty', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }

    try {
      const user = await this.Browse(userId);
      const validated = validateSwitchCompanyScopeInput(user, active, enabledCompanyIds);
      if (!validated.ok) {
        if (validated.code === 'enabled_type') {
          audit.emitOnce({
            ok: false,
            userId,
            targetActive: active,
            targetEnabled: null,
            reason: 'enabledCompanyIds must be a string[] or omitted',
          });
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t('enabledCompanyIds must be a string[] or omitted', { scope: 'service/models/user' }),
          }).withGrpcCode(GrpcCode.InvalidArgument);
        }

        if (validated.code === 'enabled_unauthorized') {
          const targetEnabled = validated.enabled || [];
          audit.emitOnce({
            ok: false,
            userId,
            targetActive: active,
            targetEnabled,
            reason: 'enabledCompanyIds contains an unauthorized company',
            companyId: validated.companyId,
          });
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t('enabledCompanyIds contains an unauthorized company', { scope: 'service/models/user' }),
          })
            .withGrpcCode(GrpcCode.InvalidArgument)
            .withMetadata({ companyId: validated.companyId || '' });
        }

        if (validated.code === 'active_outside_allowed') {
          audit.emitOnce({
            ok: false,
            userId,
            targetActive: active,
            targetEnabled: validated.enabled || [],
            reason: 'activeCompanyId is outside the allowed company scope',
          });
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t('activeCompanyId is outside the allowed company scope', { scope: 'service/models/user' }),
          })
            .withGrpcCode(GrpcCode.InvalidArgument)
            .withMetadata({ activeCompanyId: active });
        }

        audit.emitOnce({
          ok: false,
          userId,
          targetActive: active,
          targetEnabled: validated.enabled || [],
          reason: 'activeCompanyId must be included in enabledCompanyIds',
        });
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('activeCompanyId must be included in enabledCompanyIds', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }

      const enabled = validated.enabled;
      // Write under the target (and allowed) company context so M2O/M2M Company
      // links resolve; session scope may still be the previous single-company set.
      const writeEnabled = uniqScopeIds([...validated.allowed, ...enabled, active]);

      // Self-service auth write: bypass RecordRule/FieldRule (still guarded by validation above).
      await withPermissionGraphBypass(async () => {
        await withContext({ activeCompanyId: active, enabledCompanyIds: writeEnabled }, async () => {
          await this.UpdateById(userId, {
            ActiveCompanyId: active,
            EnabledCompanyIds: enabled,
          } as Partial<Insertable<User>>);
        });
      });

      const updated = await this.Browse(userId);
      const metadata = await this.extractUserMetadata(updated);

      audit.emitOnce({
        ok: true,
        userId,
        targetActive: active,
        targetEnabled: enabled,
        reason: 'ok',
      });
      return await Token.createTokenPair(userId, metadata);
    } catch (error) {
      // Emit an audit failure record without changing error semantics.
      if (!audit.wasEmitted()) {
        try {
          const errBag = error && typeof error === 'object' ? (error as { message?: unknown; code?: unknown }) : undefined;
          const msg = typeof errBag?.message === 'string' ? errBag.message : String(error);
          const code = errBag?.code != null ? String(errBag.code) : undefined;
          audit.emitOnce({
            ok: false,
            userId,
            targetActive: active,
            targetEnabled: normalizedRequestedEnabled,
            reason: msg,
            errorCode: code,
          });
        } catch {}
      }

      // Preserve auth-domain errors, especially VALIDATION_FAILED, without wrapping them.
      if (error instanceof ChoysumError && error.domain === 'auth') {
        throw error;
      }
      const cause =
        error instanceof Error
          ? error.message
          : error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
            ? String((error as { message: string }).message)
            : String(error);
      throw wrapAuthError(error, {
        code: AuthErrCode.UNKNOWN,
        message: `${_t('Switch company scope failed', { scope: 'service/models/user' })}: ${cause || 'unknown'}`,
      });
    }
  }

  /**
   * Change the signed-in user's password after verifying the current password.
   * Writes PasswordHash under authz bypass (field rules deny direct client writes).
   */
  static async ChangePassword(req: ChangePasswordReq): Promise<ChangePasswordResp> {
    requireSessionEnvelope(req, 'ChangePassword');
    const userId = String(this.userId || '').trim();
    if (!userId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('User is not logged in', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.Unauthenticated);
    }
    const changePolicy = await readPublicAuthPolicy();
    const { currentPassword, newPassword } = normalizeChangePasswordInput(req, changePolicy.PasswordMinLength);

    try {
      const nextHash = await withPermissionGraphBypass(async () => {
        const user = await this.Browse(userId, ['Id', 'Username', 'PasswordHash', 'IsActive'] as any);
        if (!user) {
          throw newAuthError({
            code: AuthErrCode.USER_NOT_FOUND,
            message: _t('User not found', { scope: 'service/models/user' }),
          }).withGrpcCode(GrpcCode.NotFound);
        }
        if (!(user as any).IsActive) {
          throw newAuthError({
            code: AuthErrCode.ACCOUNT_DISABLED,
            message: _t('Account is disabled', { scope: 'service/models/user' }),
          }).withGrpcCode(GrpcCode.PermissionDenied);
        }
        const passwordHash = String((user as any).PasswordHash || '');
        const hashed = buildChangedPasswordHash({
          currentPassword,
          newPassword,
          passwordHash,
        });
        await withFieldRuleBypass(() =>
          super.UpdateById(
            userId,
            { PasswordHash: hashed, HasUsablePassword: true } as Partial<Insertable<User>>,
            ['Id'] as any,
          )
        );
        return hashed;
      });
      void nextHash;
      return { Ok: true };
    } catch (error) {
      if (error instanceof ChoysumError) throw error;
      throw wrapAuthError(error, {
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Failed to change password', { scope: 'service/models/user' }),
      });
    }
  }

  /**
   * Set a target user's login password (admin / privileged). Does not require the current password.
   * Password must not travel via UpdateById values (not a model field; breaks gRPC wire encoding).
   */
  static async SetPassword(req: SetPasswordReq): Promise<SetPasswordResp> {
    requireSessionEnvelope(req, 'SetPassword');
    const targetId = String((req as { UserId?: unknown }).UserId || '').trim();
    if (!targetId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('SetPassword requires UserId', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    // requireSessionEnvelope narrows to Record<string, unknown>; re-validate Password here.
    const setPolicy = await readPublicAuthPolicy();
    const password = normalizeWirePassword(req.Password, setPolicy.PasswordMinLength);
    try {
      const { activeCompanyId } = getCompanyScopeFromRequestContext();
      // Fail closed: missing company scope yields CheckMethodAccess deny (missing_company_id).
      const methodAccess = await this.CheckMethodAccess({
        CompanyId: activeCompanyId,
        ServiceFullName: '/auth.User/SetPassword',
      });
      if (!methodAccess.allowed) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Not allowed to set password for this user', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.PermissionDenied);
      }
      // Record ACL: Browse under the caller's rules (visibility). UpdateById below still
      // applies record-rule write ACL; field-rule bypass is only for PasswordHash.
      const user = await this.Browse(targetId, ['Id', 'Username', 'IsActive'] as any);
      if (!user) {
        throw newAuthError({
          code: AuthErrCode.USER_NOT_FOUND,
          message: _t('User not found', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.NotFound);
      }
      await assertNotSystemUserRow(user as { Id?: string; Username?: string });
      const username = String((user as { Username?: string }).Username || '').trim();
      const hashed = hashWirePassword(password, username, setPolicy.PasswordMinLength);
      await withFieldRuleBypass(() =>
        super.UpdateById(
          targetId,
          { PasswordHash: hashed, HasUsablePassword: true } as Partial<Insertable<User>>,
          ['Id'] as any
        )
      );
      return { Ok: true };
    } catch (error) {
      if (error instanceof ChoysumError) throw error;
      throw wrapAuthError(error, {
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Failed to set password', { scope: 'service/models/user' }),
      });
    }
  }

  /**
   * Revoke the current token or every token owned by the current user.
   */
  static async Logout(req: LogoutReq): Promise<boolean> {
    requireSessionEnvelope(req, 'Logout');
    if (typeof req.Token !== 'string' || req.Token.trim() === '') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Logout requires a token string', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const token = req.Token.trim();
    if (req.AllDevices != null && typeof req.AllDevices !== 'boolean') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Logout requires a boolean AllDevices', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const allDevices = req.AllDevices === true;
    const deviceInfo = normalizeDeviceInfoInput(req.DeviceInfo);
    if (deviceInfo === null) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Logout requires an object DeviceInfo', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }

    try {
      await revokeLogoutArtifacts(token, allDevices);

      return true;
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.TOKEN_REVOCATION_FAILED,
        message: _t('Logout failed', { scope: 'service/models/user' }),
      }).withMetadata({
        allDevices: String(allDevices),
        deviceInfo: deviceInfo ? JSON.stringify(deviceInfo) : '',
      });
    }
  }

  /**
   * Get the frontend permission projection used for UX-only pruning.
   *
   * The return shape follows docs/frontend_permission_design.md.
   */
  static async GetPermissionState(): Promise<{
    permStateVersion: number;
    byCompany: Record<
      string,
      {
        ui?: {
          routes?: string[];
          menus?: string[];
          actions?: string[];
        };
      }
    >;
  }> {
    try {
      const userId = String(this.userId || '').trim();
      const companyIds = Array.isArray(this.companyIds) ? this.companyIds.map(c => String(c || '').trim()).filter(Boolean) : [];
      const hasCompany = companyIds.length > 0;

      if (!userId) {
        return { permStateVersion: 0, byCompany: {} };
      }

      return await withPermissionGraphBypass(async () => {
        const permStateVersion = await computePermStateVersion(userId);
        const authz = await this._getAuthzContext();
        const roleIds = authz.roleIds;

        const methodPacks = await loadPermissionStateMethodPacks(roleIds);
        const byCompany = await buildUiPermissionProjection(
          roleIds,
          authz.roleScopesById,
          authz.enabledCompanyIds || [],
          methodPacks
        );
        return { permStateVersion, byCompany };
      });
    } catch {
      // fail-closed
      return { permStateVersion: 0, byCompany: {} };
    }
  }

  /**
   * Build or reuse the request-scoped authorization context for the current user.
   */
  private static async _getAuthzContext(): Promise<{
    userId: string;
    activeCompanyId: string;
    enabledCompanyIds: string[];
    roleScopesById: Record<string, { global: boolean; companies: string[] }>;
    roleIds: string[];
    rolesByCompany: Record<string, string[]>;
    roles: string[];
  }> {
    const req = getCurrentReq();
    const state = getOrInitReqServiceState(req);

    const userId = String(this.userId || '').trim();
    const companyScope = getCompanyScopeFromRequestContext();
    const enabledCompanyIdsKey = sortStrings(uniqStrings(companyScope.enabledCompanyIds));
    const companyScopeKey = `${companyScope.activeCompanyId}::${enabledCompanyIdsKey.join(',')}`;

    const KEY = buildAuthzContextCacheKey(userId, companyScopeKey);

    return await memoizeInReqState(state, KEY, async () =>
      buildAuthzContext({ userId, activeCompanyId: companyScope.activeCompanyId, enabledCompanyIds: enabledCompanyIdsKey })
    );
  }

  /**
   * Check whether the user can call a gRPC service method under P1 ACL rules.
   *
   * Keep ACL evaluation centralized in auth so other modules do not query auth tables directly.
   * This path is deny-by-default: each role pack decides, then any pack allow opens the person.
   * Returns `{ allowed, reason, hitRuleIds }` so the Go guard / audit log can record the same
   * diagnostics vocabulary as RR/FR. Callers that only need a boolean should read `.allowed`.
   */
  static async CheckMethodAccess(req: CheckMethodAccessReq): Promise<MethodAccessDecision> {
    const deny = (reason: string, hitRuleIds: string[]): MethodAccessDecision => ({
      allowed: false,
      reason,
      hitRuleIds,
    });
    const allow = (reason: string, hitRuleIds: string[]): MethodAccessDecision => ({
      allowed: true,
      reason,
      hitRuleIds,
    });

    try {
      const userId = this.userId;
      const serviceFullName = String(req?.ServiceFullName || '').trim();
      if (!userId || !serviceFullName) return deny('missing_identity_or_method', []);

      const parsed = parseServiceFullName(serviceFullName);
      if (!parsed) return deny('invalid_service_full_name', []);
      const { appName, modelName, methodName } = parsed;
      const normalizedFullMethod = `/${appName}.${modelName}/${methodName}`;

      const normalizedCompanyId = String(req?.CompanyId || '').trim();
      const hasCompany = normalizedCompanyId.length > 0;
      if (!hasCompany) return deny('missing_company_id', []);

      // Company view must be within enabledCompanyIds (fail-closed).
      const { enabledCompanyIds } = getCompanyScopeFromRequestContext();
      if (enabledCompanyIds.length > 0 && !enabledCompanyIds.includes(normalizedCompanyId)) {
        return deny('company_not_in_enabled_scope', []);
      }

      // Permission graph reads must bypass RecordRule/FieldRule.
      // Otherwise a request with activeCompanyId=c1 can never evaluate roles scoped to c2,
      // because UserRole/RoleMethodAccess reads may be fail-closed by RecordRule injection.
      return await withPermissionGraphBypass(async () => {
        const authz = await this._getAuthzContext();
        const roleIds = authz.rolesByCompany?.[normalizedCompanyId] || [];
        if (roleIds.length === 0) return deny('no_roles_for_company', []);

        const req = getCurrentReq();
        const state = getOrInitReqServiceState(req);
        const cacheKey = buildMethodAccessCacheKey(String(authz.userId || '').trim(), normalizedCompanyId, normalizedFullMethod);
        const cached = state?.[cacheKey];
        if (cached && typeof cached === 'object' && typeof (cached as MethodAccessDecision).allowed === 'boolean') {
          return cached as MethodAccessDecision;
        }
        // Legacy boolean cache entries (pre-E-5) — recompute with diagnostics.
        if (state && typeof cached === 'boolean') {
          delete state[cacheKey];
        }

        const accessMeta = await resolveMethodAccessMeta(appName, modelName, methodName);
        if (!accessMeta) return deny('method_meta_not_found', []);

        const accessResult = await evaluatePersonMethodAccess(roleIds, accessMeta);
        const decision = accessResult.allowed
          ? allow(accessResult.reason, accessResult.hitRuleIds)
          : deny(accessResult.reason, accessResult.hitRuleIds);
        if (state) state[cacheKey] = decision;
        return decision;
      });
    } catch {
      // fail-closed
      return deny('internal_error', []);
    }
  }

  /**
   * Get the effective RecordRule condition for the current user, model, and operation.
   *
   * Notes:
   * - userId comes from the current request identity.
   * - Model should be "<app>.<Model>" such as "base.Company".
   * - Op should be "read" | "write" | "create" | "delete".
   * - returns a ConditionEnvelope (proto message; expr may still be Value-shaped).
   */
  static async GetRecordRuleCondition(params: GetRecordRuleConditionParams): Promise<ConditionEnvelope> {
    try {
      const userId = this.userId;
      if (!userId) {
        return { kind: 'false', reason: 'missing_identity_user_id' };
      }

      const modelFullName = String(params?.Model || '').trim();
      const rawOp = String(params?.Op || '')
        .trim()
        .toLowerCase();
      if (!modelFullName) return { kind: 'false', reason: 'missing_model' };

      const opValue = rawOp as RecordRuleOp;
      if (!['read', 'write', 'create', 'delete'].includes(opValue)) {
        return { kind: 'false', reason: 'invalid_op' };
      }

      const parsedModel = parseModelFullName(modelFullName);
      if (!parsedModel) return { kind: 'false', reason: 'invalid_model_full_name' };

      const { enabledCompanyIds } = getCompanyScopeFromRequestContext();
      const authz = await this._getAuthzContext();

      return await evaluateRecordRuleCondition({
        appName: parsedModel.appName,
        modelName: parsedModel.modelName,
        hasCompany: enabledCompanyIds.length > 0,
        opValue,
        roleIds: authz.roles || [],
        roleScopesById: authz.roleScopesById as Record<string, { global: boolean; companies: string[] }>,
      });
    } catch {
      // fail-closed
      return { kind: 'false', reason: 'internal_error' };
    }
  }

  /**
   * Get the effective FieldRule spec for the current user and model.
   *
   * Notes:
   * - userId comes from the current request identity.
   * - model should be "<app>.<Model>" such as "auth.User".
   * - returns a FieldRuleSpec protobuf message.
   */
  static async GetFieldRuleSpec(model: string): Promise<FieldRuleSpec> {
    try {
      const userId = this.userId;
      if (!userId) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Missing identity information (userId)', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.Unauthenticated);
      }

      const modelFullName = String(model || '').trim();
      if (!modelFullName) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Missing model name (model)', { scope: 'service/models/user' }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }

      const parsedModel = parseModelFullName(modelFullName);
      if (!parsedModel) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('Invalid model full name; expected "<app>.<Model>"', { scope: 'service/models/user' }),
        })
          .withGrpcCode(GrpcCode.InvalidArgument)
          .withMetadata({ model: modelFullName });
      }

      return await withPermissionGraphBypass(async () => {
        const authz = await this._getAuthzContext();
        const roleIds = Array.isArray(authz?.roles) ? authz.roles : [];
        return await evaluateFieldRules({
          appName: parsedModel.appName,
          modelName: parsedModel.modelName,
          modelFullName,
          roleIds,
        });
      });
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.UNKNOWN,
        message: _t('Failed to compute field rule spec', { scope: 'service/models/user' }),
      }).withMetadata({ model: String(model || '').trim() });
    }
  }

  /**
   * Deletes matching users. System users are not deletable outside install_mode.
   */
  static async Delete(condition: any, options?: any): Promise<number> {
    const rows = await User.Search(condition, {
      fields: ['Id'] as any,
      includeSystemUsers: true,
      ...(options || {}),
    } as any);
    await assertUsersNotSystem(
      User,
      (rows || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean)
    );
    return super.Delete(condition, options);
  }

  /**
   * Deletes one user by Id. System users are not deletable outside install_mode.
   */
  static async DeleteById(id: string, options?: any): Promise<number> {
    await assertUsersNotSystem(User, [id]);
    return super.DeleteById(id, options);
  }

  /**
   * Restores matching users. System users cannot be archived or restored interactively.
   */
  static async Restore(condition: any, options?: any): Promise<number> {
    const rows = await User.Search(condition, {
      fields: ['Id'] as any,
      includeSystemUsers: true,
      onlyDeleted: true,
      ...(options || {}),
    } as any);
    await assertUsersNotSystem(
      User,
      (rows || []).map((row: any) => String(row?.Id || '').trim()).filter(Boolean)
    );
    return super.Restore(condition, options);
  }

  /**
   * Restores one user by Id. System users cannot be archived or restored interactively.
   */
  static async RestoreById(id: string, options?: any): Promise<number> {
    const row = await this.Browse(id, ['Id', 'Username'] as any, { withDeleted: true } as any);
    await assertNotSystemUserRow(row as { Id?: string; Username?: string } | null);
    return super.RestoreById(id, options);
  }

  /**
   * Copies a user. System users cannot be duplicated.
   * PasswordHash is copy:false and notNull, so the clone gets an unusable hash
   * unless install_mode supplies a trusted PasswordHash in defaults.
   */
  static async Copy(id: string, defaults?: Partial<Record<string, unknown>>, options?: any): Promise<any> {
    const row = await this.Browse(id, ['Id', 'Username'] as any);
    await assertNotSystemUserRow(row as { Id?: string; Username?: string } | null);
    const next = { ...((defaults || {}) as Record<string, unknown>) };
    assertCreateNotSystemUser(next);
    delete next.Password;
    if (!isInstallModeContext()) {
      delete next.PasswordHash;
    }
    if (typeof next.PasswordHash !== 'string' || !String(next.PasswordHash).trim()) {
      next.PasswordHash = buildUnusablePasswordHash();
      next.HasUsablePassword = false;
    }
    return await withFieldRuleBypass(() => super.Copy(id, next, options));
  }
}
