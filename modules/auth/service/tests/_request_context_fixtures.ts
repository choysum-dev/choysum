// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

/**
 * Ensure `$choysum.request.context` exists for QuickJS auth unit tests.
 */
export function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};

  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};

  (globalThis as any).$choysum = root;
  return jsCtx;
}

/**
 * Reset request context and request-scoped authz symbol caches between tests.
 */
export function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip' };
  jsCtx.identity = {};
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

/**
 * Build a unique id prefix for fixtures.
 */
export function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

/**
 * Drop the auto auth.user home grant so deny-default fixtures are not masked by gift packs.
 */
export async function dropBootstrapUserGrant(userId: string): Promise<void> {
  const { withPermissionGraphBypass } = await import('@/core/service/api/authz_bypass');
  const Role = (await import('@/auth/service/models/role')).default;
  const UserRole = (await import('@/auth/service/models/user_role')).default;
  await withPermissionGraphBypass(async () => {
    const roles = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
    const roleId = String((roles as any)?.[0]?.Id || '').trim();
    if (!roleId) return;
    await UserRole.Delete({ And: [['UserId', '=', userId], ['RoleId', '=', roleId]] } as any);
  });
}
