// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type UiResourceSeed = {
  Name: string;
  Type: string;
  Title?: string;
  Sequence?: number;
  Requires?: string[] | null;
  Module?: string;
  Path?: string;
  ParentId?: { Id?: string } | string | null;
  MetaApplicationId?: string | null;
  UiPath?: string;
  DefaultRoles?: string[] | null;
};

function db(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.db) {
    throw new Error('missing $choysum.db for catalog fixture seed');
  }
  return root.db;
}

function newId(): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const id = typeof xid === 'string' ? xid.trim() : '';
  if (!id) throw new Error('missing $choysum.xid for catalog fixture seed');
  return id;
}

function parentIdOf(value: UiResourceSeed['ParentId']): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const id = value.trim();
    return id || null;
  }
  const id = String(value.Id || '').trim();
  return id || null;
}

async function queryRows(sql: string, params: unknown[]): Promise<any[]> {
  const raw = await db().query(sql, JSON.stringify(params));
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return Array.isArray(parsed) ? parsed : [];
}

async function execSql(sql: string, params: unknown[]): Promise<void> {
  if (typeof db().execute !== 'function') {
    throw new Error('missing $choysum.db.execute for catalog fixture seed');
  }
  await db().execute(sql, JSON.stringify(params));
}

/**
 * Inserts a catalog UI resource row for tests. Production writes stay on the Go loader;
 * auth unit tests cannot Create through the readonly meta mapping.
 */
export async function seedCatalogUiResource(values: UiResourceSeed): Promise<{ Id: string; Name: string }> {
  const id = newId();
  const type = String(values.Type || '').trim();
  const parentId = parentIdOf(values.ParentId);
  let parentPath: string | null = null;
  if (type === 'MENU') {
    let prefix = '';
    if (parentId) {
      const rows = await queryRows('SELECT parent_path FROM meta_ui_resource WHERE id = ?', [parentId]);
      prefix = String(rows?.[0]?.parent_path || rows?.[0]?.ParentPath || '');
    }
    parentPath = `${prefix}${id}/`;
  }
  const now = new Date().toISOString();
  await execSql(
    `INSERT INTO meta_ui_resource (
      id, created_at, updated_at, name, type, title, sequence, requires, module, path,
      parent_id, parent_path, meta_application_id, ui_path, default_roles
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      now,
      now,
      String(values.Name || '').trim(),
      type,
      values.Title ?? null,
      Number.isFinite(values.Sequence) ? Number(values.Sequence) : 0,
      JSON.stringify(values.Requires ?? []),
      values.Module ?? null,
      values.Path ?? null,
      parentId,
      parentPath,
      values.MetaApplicationId ?? null,
      values.UiPath ?? null,
      JSON.stringify(values.DefaultRoles ?? []),
    ]
  );
  return { Id: id, Name: String(values.Name || '').trim() };
}

/** Inserts a menu→route catalog edge for tests. */
export async function seedCatalogMenuRoute(menuUiResourceId: string, routeUiResourceId: string): Promise<{ Id: string }> {
  const id = newId();
  const now = new Date().toISOString();
  await execSql(
    `INSERT INTO meta_ui_resource_menu_route (
      id, created_at, updated_at, menu_ui_resource_id, route_ui_resource_id
    ) VALUES (?, ?, ?, ?, ?)`,
    [id, now, now, menuUiResourceId, routeUiResourceId]
  );
  return { Id: id };
}

/** Inserts a route→action catalog edge for tests. */
export async function seedCatalogRouteAction(routeUiResourceId: string, actionUiResourceId: string): Promise<{ Id: string }> {
  const id = newId();
  const now = new Date().toISOString();
  await execSql(
    `INSERT INTO meta_ui_resource_route_action (
      id, created_at, updated_at, route_ui_resource_id, action_ui_resource_id
    ) VALUES (?, ?, ?, ?, ?)`,
    [id, now, now, routeUiResourceId, actionUiResourceId]
  );
  return { Id: id };
}
