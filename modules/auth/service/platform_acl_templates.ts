// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Role xml_id + xml_id token used in host-owned materialized grant names. */
export type PlatformAclRole = {
  xmlId: string;
  key: string;
};

/** Model-scope field grant expanded onto each host that injects `modelName`. */
export type PlatformAclFieldTemplate = {
  role: PlatformAclRole;
  modelName: string;
  op: 'read' | 'write';
  allow: boolean;
};

/** Service-scope method grant expanded onto each host that injects `modelName`. */
export type PlatformAclMethodTemplate = {
  role: PlatformAclRole;
  modelName: string;
  methods: readonly string[];
  allow: boolean;
};

const BASE_USER: PlatformAclRole = { xmlId: 'auth.role_base_user', key: 'base_user' };
const SYS_ADMIN: PlatformAclRole = { xmlId: 'auth.role_sys_admin', key: 'sys_admin' };

/**
 * Platform field packs previously stored as LogicalModel RoleFieldRule seeds.
 * Each template becomes one MetaModelId row per host application.
 */
export const PLATFORM_ACL_FIELD_TEMPLATES: readonly PlatformAclFieldTemplate[] = [
  { role: BASE_USER, modelName: 'FieldDefault', op: 'read', allow: true },
  { role: BASE_USER, modelName: 'FieldDefault', op: 'write', allow: true },
  { role: BASE_USER, modelName: 'PropertyDefinition', op: 'read', allow: true },
  { role: SYS_ADMIN, modelName: 'FieldDefault', op: 'read', allow: true },
  { role: SYS_ADMIN, modelName: 'FieldDefault', op: 'write', allow: true },
  { role: SYS_ADMIN, modelName: 'AppSetting', op: 'read', allow: true },
  { role: SYS_ADMIN, modelName: 'AppSetting', op: 'write', allow: true },
  { role: SYS_ADMIN, modelName: 'PropertyDefinition', op: 'read', allow: true },
  { role: SYS_ADMIN, modelName: 'PropertyDefinition', op: 'write', allow: true },
];

/**
 * Platform method packs previously stored as LogicalModel RoleMethodAccess seeds.
 * Whitelists expand to MetaServiceId rows; model scope would allow every method.
 */
export const PLATFORM_ACL_METHOD_TEMPLATES: readonly PlatformAclMethodTemplate[] = [
  { role: BASE_USER, modelName: 'FieldDefault', methods: ['Get', 'Set'], allow: true },
  {
    role: BASE_USER,
    modelName: 'PropertyDefinition',
    methods: ['Search', 'Browse', 'Count'],
    allow: true,
  },
  {
    role: SYS_ADMIN,
    modelName: 'FieldDefault',
    methods: [
      'Create',
      'CreateMany',
      'Update',
      'UpdateById',
      'Delete',
      'DeleteById',
      'Restore',
      'RestoreById',
      'Search',
      'Browse',
      'Count',
    ],
    allow: true,
  },
  {
    role: SYS_ADMIN,
    modelName: 'AppSetting',
    methods: [
      'Get',
      'Set',
      'Search',
      'Browse',
      'Count',
      'Create',
      'CreateMany',
      'Update',
      'UpdateById',
      'Delete',
      'DeleteById',
    ],
    allow: true,
  },
  {
    role: SYS_ADMIN,
    modelName: 'PropertyDefinition',
    methods: [
      'Create',
      'CreateMany',
      'Update',
      'UpdateById',
      'Delete',
      'DeleteById',
      'Restore',
      'RestoreById',
      'Search',
      'Browse',
      'Count',
    ],
    allow: true,
  },
];

/** Convert a PascalCase model or method token into a lowercase xml_id fragment. */
export function platformAclXmlToken(value: string): string {
  return String(value ?? '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

/** Host xml_id name for a materialized field grant. */
export function platformAclFieldXmlName(roleKey: string, modelName: string, op: string): string {
  return `rfr_${roleKey}_${platformAclXmlToken(modelName)}_${platformAclXmlToken(op)}`;
}

/** Host xml_id name for a materialized method grant. */
export function platformAclMethodXmlName(roleKey: string, modelName: string, method: string): string {
  return `rma_${roleKey}_${platformAclXmlToken(modelName)}_${platformAclXmlToken(method)}`;
}

const PLATFORM_MODEL_TOKENS = new Set(
  [...PLATFORM_ACL_FIELD_TEMPLATES, ...PLATFORM_ACL_METHOD_TEMPLATES].map(t => platformAclXmlToken(t.modelName))
);
const PLATFORM_ROLE_KEYS = new Set(
  [...PLATFORM_ACL_FIELD_TEMPLATES, ...PLATFORM_ACL_METHOD_TEMPLATES].map(t => t.role.key)
);

/**
 * Whether a host xml_id name belongs to the platform ACL materializer.
 * Domain seeds such as `rma_base_user_web_user_filter_search` stay unmatched.
 */
export function isPlatformAclXmlName(name: string): boolean {
  const raw = String(name ?? '').trim();
  const match = /^(rma|rfr)_(base_user|sys_admin)_([a-z0-9_]+)$/.exec(raw);
  if (!match) return false;
  if (!PLATFORM_ROLE_KEYS.has(match[2])) return false;
  for (const token of PLATFORM_MODEL_TOKENS) {
    if (match[3] === token || match[3].startsWith(`${token}_`)) return true;
  }
  return false;
}
