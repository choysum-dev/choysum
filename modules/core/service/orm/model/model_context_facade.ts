// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  getReadonlyCtx,
  getActiveCompanyId,
  getEnabledCompanyIds,
  getContextLang,
  getContextTimezone,
  getContextCompanyTimezone,
  getUserId,
  withContext,
  withUser,
  withCompany,
  type WithCompanyTarget,
} from '../../runtime/context';
import type { Context } from '../../runtime/context';
import { withModelSudo } from './model_sudo';

type ModelContextAccessor = {
  ctx: Context;
  companyId: string | undefined;
  companyIds: string[];
  lang: string | undefined;
  tz: string | undefined;
  companyTz: string | undefined;
  userId: string | undefined;
  withContext<R>(ctx: Partial<Context> | (() => Partial<Context>), fn: () => R, opts?: { merge?: boolean }): R;
  withUser<R>(userId: string, fn: () => R): R;
  withCompany<R>(company: WithCompanyTarget, fn: () => R): R;
  sudo<R>(fn: () => R, opts?: { hint?: string; skipCompany?: boolean }): R;
};

type ModelInstanceLike = {
  constructor: Function;
};

function getModelContextAccessor(instance: ModelInstanceLike): ModelContextAccessor {
  return instance.constructor as unknown as ModelContextAccessor;
}

export function getModelContext(): Context {
  return getReadonlyCtx();
}

export function getModelCompanyId(): string | undefined {
  return getActiveCompanyId();
}

export function getModelCompanyIds(): string[] {
  return getEnabledCompanyIds();
}

export function getModelLang(): string | undefined {
  return getContextLang();
}

export function getModelTimezone(): string | undefined {
  return getContextTimezone();
}

export function getModelCompanyTimezone(): string | undefined {
  return getContextCompanyTimezone();
}

export function getModelUserId(): string | undefined {
  return getUserId();
}

export function withModelContext<R>(ctx: Partial<Context> | (() => Partial<Context>), fn: () => R, opts?: { merge?: boolean }): R {
  return withContext(ctx, fn, opts);
}

export function withModelUser<R>(userId: string, fn: () => R): R {
  return withUser(userId, fn);
}

export function withModelCompany<R>(company: WithCompanyTarget, fn: () => R): R {
  return withCompany(company, fn);
}

export function withModelElevate<R>(fn: () => R, opts?: { hint?: string; skipCompany?: boolean }): R {
  return withModelSudo(fn, opts);
}

export function getInstanceModelContext(instance: ModelInstanceLike): Context {
  return getModelContextAccessor(instance).ctx;
}

export function getInstanceModelCompanyId(instance: ModelInstanceLike): string | undefined {
  return getModelContextAccessor(instance).companyId;
}

export function getInstanceModelCompanyIds(instance: ModelInstanceLike): string[] {
  return getModelContextAccessor(instance).companyIds;
}

export function getInstanceModelLang(instance: ModelInstanceLike): string | undefined {
  return getModelContextAccessor(instance).lang;
}

export function getInstanceModelTimezone(instance: ModelInstanceLike): string | undefined {
  return getModelContextAccessor(instance).tz;
}

export function getInstanceModelCompanyTimezone(instance: ModelInstanceLike): string | undefined {
  return getModelContextAccessor(instance).companyTz;
}

export function getInstanceModelUserId(instance: ModelInstanceLike): string | undefined {
  return getModelContextAccessor(instance).userId;
}

export function withInstanceModelContext<R>(
  instance: ModelInstanceLike,
  ctx: Partial<Context> | (() => Partial<Context>),
  fn: () => R,
  opts?: { merge?: boolean }
): R {
  return getModelContextAccessor(instance).withContext(ctx, fn, opts);
}

export function withInstanceModelUser<R>(instance: ModelInstanceLike, userId: string, fn: () => R): R {
  return getModelContextAccessor(instance).withUser(userId, fn);
}

export function withInstanceModelCompany<R>(instance: ModelInstanceLike, company: WithCompanyTarget, fn: () => R): R {
  return getModelContextAccessor(instance).withCompany(company, fn);
}

export function withInstanceModelElevate<R>(
  instance: ModelInstanceLike,
  fn: () => R,
  opts?: { hint?: string; skipCompany?: boolean },
): R {
  return getModelContextAccessor(instance).sudo(fn, opts);
}
