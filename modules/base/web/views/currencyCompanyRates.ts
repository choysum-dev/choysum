// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Record id for Currency Form: explicit prop, then route params. */
export function currencyFormRecordId(
  recordId: unknown,
  routeParams: Record<string, unknown> | undefined,
): string {
  const fromProp = String(recordId || '').trim();
  if (fromProp) return fromProp;
  const fromRoute = String(routeParams?.id ?? routeParams?.Id ?? '').trim();
  if (!fromRoute || fromRoute === 'new') return '';
  return fromRoute;
}

/** Active company id from request context, then auth identity metadata. */
export function activeCompanyIdFrom(
  ctx: Record<string, unknown> | undefined,
  identity: unknown,
): string {
  const fromCtx = String(ctx?.activeCompanyId || ctx?.companyId || '').trim();
  if (fromCtx) return fromCtx;
  const meta = identity && typeof identity === 'object'
    ? (identity as { metadata?: { activeCompanyId?: unknown } }).metadata
    : undefined;
  return String(meta?.activeCompanyId || '').trim();
}
