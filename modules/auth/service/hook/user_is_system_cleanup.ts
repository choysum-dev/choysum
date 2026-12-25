// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type ChoysumDb = {
  execute?: (sql: string, params: string) => Promise<unknown>;
};

function resolveDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
}

/**
 * Drop leftover auth_user.is_system after identity moved to xml_id auth.user_choybot.
 * Same-version upgrades skip migration scripts, so post-upgrade still clears the column.
 */
export async function dropLeftoverUserIsSystemColumn(): Promise<void> {
  const db = resolveDb();
  if (!db?.execute) return;
  try {
    await db.execute('ALTER TABLE auth_user DROP COLUMN IF EXISTS is_system', '[]');
  } catch (err) {
    console.warn('[auth] leftover User.is_system column cleanup failed', err);
  }
}
