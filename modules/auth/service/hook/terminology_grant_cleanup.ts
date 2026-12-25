// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type ChoysumDb = {
  execute?: (sql: string, params: string) => Promise<unknown>;
};

function resolveDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
}

const TERMINOLOGY_EDITOR_ROLE_IDS = `(
        SELECT id FROM auth_role WHERE code = 'terminology.editor'
        UNION
        SELECT res_id FROM meta_model_data
        WHERE module = 'auth' AND name = 'role_terminology_editor'
      )`;

/**
 * Init-data does not delete omitted xml_ids. Drop leftover terminology.editor
 * grants, assignments, and the system role after it left bootstrap.
 */
export async function purgeObsoleteTerminologyEditorRole(): Promise<void> {
  const db = resolveDb();
  if (!db?.execute) return;

  const grantXmlIdDeletes = [
    `DELETE FROM auth_role_method_access WHERE id IN (
        SELECT res_id FROM meta_model_data
        WHERE module = 'auth' AND name = 'rma_terminology_editor_tt_logical'
      )`,
    `DELETE FROM auth_role_field_rule WHERE id IN (
        SELECT res_id FROM meta_model_data
        WHERE module = 'auth' AND name = 'rfr_terminology_editor_tt_logical'
      )`,
  ];

  const roleChildDeletes = [
    `DELETE FROM auth_user_role WHERE role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
    `DELETE FROM auth_role_inheritance
       WHERE parent_role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}
          OR child_role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
    `DELETE FROM auth_role_method_access WHERE role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
    `DELETE FROM auth_role_field_rule WHERE role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
    `DELETE FROM auth_role_record_rule WHERE role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
    `DELETE FROM auth_role_ui_resource WHERE role_id IN ${TERMINOLOGY_EDITOR_ROLE_IDS}`,
  ];

  let grantXmlIdDeletesOk = true;
  for (const sql of grantXmlIdDeletes) {
    try {
      await db.execute(sql, '[]');
    } catch (err) {
      grantXmlIdDeletesOk = false;
      console.warn('[auth] obsolete terminology.editor cleanup failed', err);
    }
  }

  let roleChildDeletesOk = true;
  for (const sql of roleChildDeletes) {
    try {
      await db.execute(sql, '[]');
    } catch (err) {
      roleChildDeletesOk = false;
      console.warn('[auth] obsolete terminology.editor cleanup failed', err);
    }
  }

  let roleDeleteOk = false;
  if (roleChildDeletesOk) {
    try {
      await db.execute(
        `DELETE FROM auth_role
           WHERE code = 'terminology.editor'
              OR id IN (
                SELECT res_id FROM meta_model_data
                WHERE module = 'auth' AND name = 'role_terminology_editor'
              )`,
        '[]'
      );
      roleDeleteOk = true;
    } catch (err) {
      console.warn('[auth] obsolete terminology.editor cleanup failed', err);
    }
  }

  if (grantXmlIdDeletesOk) {
    try {
      await db.execute(
        `DELETE FROM meta_model_data
           WHERE module = 'auth'
             AND name IN ('rma_terminology_editor_tt_logical', 'rfr_terminology_editor_tt_logical')`,
        '[]'
      );
    } catch (err) {
      console.warn('[auth] obsolete terminology.editor cleanup failed', err);
    }
  }

  if (roleDeleteOk) {
    try {
      await db.execute(
        `DELETE FROM meta_model_data
           WHERE module = 'auth' AND name = 'role_terminology_editor'`,
        '[]'
      );
    } catch (err) {
      console.warn('[auth] obsolete terminology.editor cleanup failed', err);
    }
  }
}
