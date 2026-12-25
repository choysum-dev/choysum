// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, flushPromises, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import UserGrantAccessField from './UserGrantAccessField.vue';
import GrantRelationList from './GrantRelationList.vue';
import { grantRefId } from './grant_company_tree';

type FeStoreHook = (model: string) => unknown;

function flattenTree(nodes: any[] | undefined): any[] {
  const out: any[] = [];
  for (const node of nodes || []) {
    out.push(node);
    out.push(...flattenTree(node.children));
  }
  return out;
}

function walkConditionLeaves(condition: unknown, out: Array<[string, string, unknown]>): void {
  if (!condition) return;
  if (Array.isArray(condition) && typeof condition[0] === 'string') {
    out.push(condition as [string, string, unknown]);
    return;
  }
  const node = condition as { And?: unknown[]; Or?: unknown[] };
  for (const child of node.And || []) walkConditionLeaves(child, out);
  for (const child of node.Or || []) walkConditionLeaves(child, out);
}

function idsFromIn(condition: unknown, field: string): string[] | null {
  const leaves: Array<[string, string, unknown]> = [];
  walkConditionLeaves(condition, leaves);
  const hit = leaves.find((leaf) => leaf[0] === field && leaf[1] === 'in');
  return hit && Array.isArray(hit[2]) ? hit[2].map((id) => String(id)) : null;
}

const GRANT_COMPANIES = [
  { Id: 'c1', Name: 'Main', DisplayName: 'Main' },
  { Id: 'c2', Name: 'Branch', DisplayName: 'Branch' },
];

function companySearch(rows: typeof GRANT_COMPANIES) {
  return async (condition: unknown) => {
    const leaves: Array<[string, string, unknown]> = [];
    walkConditionLeaves(condition, leaves);
    const parentEq = leaves.find((leaf) => leaf[0] === 'ParentId' && leaf[1] === '=');
    const parentIn = leaves.find((leaf) => leaf[0] === 'ParentId' && leaf[1] === 'in');
    if (parentEq) return rows.filter((row) => grantRefId((row as any).ParentId) === String(parentEq[2] || ''));
    if (parentIn) {
      const parentIds = new Set((Array.isArray(parentIn[2]) ? parentIn[2] : []).map((id) => String(id)));
      return rows.filter((row) => parentIds.has(grantRefId((row as any).ParentId)));
    }
    return rows.filter((row) => !grantRefId((row as any).ParentId));
  };
}

function userStore() {
  return {
    storeId: 'auth.User',
    metadata: { fields: { Grants: { type: 'OneToMany', relationModel: 'auth.UserRole' } } },
  };
}

function installGrantStores(): () => void {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'auth.Role') {
      const roles = [
        { Id: 'r-global', Name: 'Global Role', Code: 'g' },
        { Id: 'r-local', Name: 'Local Role', Code: 'l' },
      ];
      return {
        Search: async (condition: unknown) => {
          const ids = idsFromIn(condition, 'Id');
          return ids ? roles.filter((row) => ids.includes(row.Id)) : roles;
        },
      };
    }
    if (model === 'base.Company') {
      return { Search: companySearch(GRANT_COMPANIES) };
    }
    return previous ? previous(model) : null;
  };
  return () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
}

test('UserGrantAccessField mounts company tree and all-companies node', async () => {
  const restoreStores = installGrantStores();
  const stubTargets = [ChoyTree, ChoyTreeLayout, GrantRelationList] as any[];
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubSfc(Comp, {
        name: Comp.name || 'Stub',
        setup(_: unknown, { slots }: any) {
          return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.() ?? slots.nav?.());
        },
      });
    }
    mounted = mountApp(UserGrantAccessField as any, {
      props: { store: userStore() },
      provide: { 'form-root': { mode: 'display', draft: { Id: '', Grants: [] } } },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=user-grant-access-field]')).not.toBeNull();
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreStores();
  }
});

test('UserGrantAccessField lists only local grants on a company page and edits the form draft', async () => {
  const restoreStores = installGrantStores();
  const draft = {
    Id: 'u1',
    Grants: [
      { Id: 'g1', RoleId: { Id: 'r-global' }, GrantAllCompanies: true },
      { Id: 'g2', RoleId: { Id: 'r-local' }, GrantAllCompanies: false, GrantCompanyId: 'c1' },
    ],
  };
  let mounted: MountAppResult | null = null;
  try {
    stubSfc(ChoyTreeLayout, {
      name: 'ChoyTreeLayout',
      setup(_: unknown, { slots }: any) {
        return () => h('div', [slots.nav?.(), slots.default?.()]);
      },
    });
    stubSfc(ChoyTree, {
      name: 'ChoyTree',
      props: ['data'],
      setup(props: any) {
        return () =>
          h(
            'div',
            flattenTree(props.data).map((node: any) => h('span', { 'data-node': node.__id }, node.__label)),
          );
      },
    });
    stubSfc(GrantRelationList, {
      name: 'GrantRelationList',
      props: ['rows'],
      setup(props: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'GrantRelationList' },
            (props.rows || []).map((row: any) =>
              h('span', { 'data-role': row.locked ? 'global' : 'local', 'data-locked': row.locked ? '1' : '0' }, row.values?.Name || row.id),
            ),
          );
      },
    });
    mounted = mountApp(UserGrantAccessField as any, {
      props: { store: userStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    expect(mounted.text()).toContain('All companies');
    expect(mounted.q('[data-node=c1]')?.textContent).toBe('Main');
    expect(mounted.q('[data-node=c2]')?.textContent).toBe('Branch');
    expect(mounted.q('[data-testid=user-grant-access-scope]')?.textContent).toBe('All companies');
    expect(mounted.text()).toContain('Global Role');
    expect(mounted.text()).toContain('Global grants apply this role in companies the user can already access. They do not add companies.');
    const state = mounted.setupState();
    const nodes = flattenTree(state.treeNodes);
    expect(nodes.find((node: any) => node.__id === '__all__')?.__leafKnown).toBe(false);
    expect(nodes.find((node: any) => node.__id === 'c1')?.__leafKnown).toBe(true);
    expect(nodes.find((node: any) => node.__id === 'c2')?.__leafKnown).toBe(true);
    state.selectedKey = 'c1';
    await flushPromises();
    expect(mounted.q('[data-testid=user-grant-access-scope]')?.textContent).toBe('Main');
    expect(mounted.q('[data-role=global]')).toBeNull();
    expect(mounted.text()).toContain('Local Role');
    expect(mounted.text()).not.toContain('Global Role');
    expect(mounted.text()).not.toContain('Roles granted in the selected company.');
    expect(mounted.text()).not.toContain('Global grants apply this role in companies the user can already access. They do not add companies.');
    await state.addRoles([{ Id: 'r-global' }]);
    await flushPromises();
    expect(draft.Grants.some((row: any) => row?.GrantCompanyId === 'c1' && row?.GrantAllCompanies === false && String(row?.RoleId?.Id || row?.RoleId) === 'r-global')).toBe(true);
    if (state.selectedKey && typeof state.selectedKey === 'object' && 'value' in state.selectedKey) {
      state.selectedKey.value = '__all__';
    } else {
      state.selectedKey = '__all__';
    }
    await flushPromises();
    await state.addRoles([{ Id: 'r-new' }]);
    await state.addRoles([{ Id: 'r-new' }]);
    expect(draft.Grants.some((row: any) => String(row?.RoleId?.Id || row?.RoleId) === 'r-new')).toBe(true);
    expect(typeof state.isGlobalGrant).toBe('function');
    state.isGlobalGrant('r-new');
    state.isGlobalGrant('r-global');
    expect(typeof state.companyGrant).toBe('function');
    state.companyGrant('r-local', 'c1');
    await state.addRoles([{ Id: 'r-global' }]);
    if (state.selectedKey && typeof state.selectedKey === 'object' && 'value' in state.selectedKey) {
      state.selectedKey.value = 'c1';
    } else {
      state.selectedKey = 'c1';
    }
    await flushPromises();
    await state.addRoles([{ Id: 'r-local' }]);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyTree);
    restoreSfc(ChoyTreeLayout);
    restoreSfc(GrantRelationList);
    restoreStores();
  }
});

test('UserGrantAccessField uses nested Role Name/Code without a title Search', async () => {
  let roleSearchCalls = 0;
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'auth.Role') {
      return {
        Search: async () => {
          roleSearchCalls += 1;
          return [];
        },
      };
    }
    if (model === 'base.Company') {
      return { Search: companySearch(GRANT_COMPANIES) };
    }
    return previous ? previous(model) : null;
  };
  const draft = {
    Id: 'u1',
    Grants: [
      {
        Id: 'g1',
        RoleId: { Id: 'r-nested', Name: 'Nested Role', Code: 'nested' },
        GrantAllCompanies: true,
      },
    ],
  };
  let mounted: MountAppResult | null = null;
  try {
    stubSfc(ChoyTreeLayout, {
      name: 'ChoyTreeLayout',
      setup(_: unknown, { slots }: any) {
        return () => h('div', [slots.nav?.(), slots.default?.()]);
      },
    });
    stubSfc(ChoyTree, {
      name: 'ChoyTree',
      props: ['data'],
      setup(props: any) {
        return () =>
          h(
            'div',
            flattenTree(props.data).map((node: any) => h('span', { 'data-node': node.__id }, node.__label)),
          );
      },
    });
    stubSfc(GrantRelationList, {
      name: 'GrantRelationList',
      props: ['rows'],
      setup(props: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'GrantRelationList' },
            (props.rows || []).map((row: any) => h('span', row.values?.Name || row.id)),
          );
      },
    });
    mounted = mountApp(UserGrantAccessField as any, {
      props: { store: userStore() },
      provide: { 'form-root': { mode: 'display', draft } },
    });
    await flushPromises();
    expect(mounted.text()).toContain('Nested Role');
    expect(roleSearchCalls).toBe(0);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyTree);
    restoreSfc(ChoyTreeLayout);
    restoreSfc(GrantRelationList);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('UserGrantAccessField hydrates missing role titles and removes a visible grant', async () => {
  const restoreStores = installGrantStores();
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'auth.Role') {
      return {
        Search: async () => {
          throw new Error('role titles down');
        },
      };
    }
    if (model === 'base.Company') {
      return { Search: companySearch(GRANT_COMPANIES) };
    }
    return previous ? previous(model) : null;
  };
  const draft = {
    Id: 'u1',
    Grants: [{ Id: 'g1', RoleId: { Id: 'r-missing' }, GrantAllCompanies: true }],
  };
  let mounted: MountAppResult | null = null;
  try {
    stubSfc(ChoyTreeLayout, {
      name: 'ChoyTreeLayout',
      setup(_: unknown, { slots }: any) {
        return () => h('div', [slots.nav?.(), slots.default?.()]);
      },
    });
    stubSfc(ChoyTree, {
      name: 'ChoyTree',
      props: ['data'],
      setup() {
        return () => h('div');
      },
    });
    stubSfc(GrantRelationList, {
      name: 'GrantRelationList',
      props: ['rows'],
      setup() {
        return () => h('div');
      },
    });
    mounted = mountApp(UserGrantAccessField as any, {
      props: { store: userStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    const state = mounted.setupState() as any;
    expect(String(state.errorText || '')).toContain('role titles down');
    await state.removeVisibleGrant('r-missing');
    await flushPromises();
    expect(draft.Grants.length).toBe(0);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyTree);
    restoreSfc(ChoyTreeLayout);
    restoreSfc(GrantRelationList);
    restoreStores();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('UserGrantAccessField hydrates string RoleId grants and company catalog errors', async () => {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return {
        Search: async () => {
          throw new Error('company tree down');
        },
      };
    }
    if (model === 'auth.Role') {
      return { Search: async () => [{ Id: 'r-str', Name: 'String Role', Code: 'str' }] };
    }
    return previous ? previous(model) : null;
  };
  const draft = {
    Id: 'u1',
    Grants: [{ Id: 'g-str', RoleId: 'r-str', GrantAllCompanies: true }],
  };
  let mounted: MountAppResult | null = null;
  try {
    stubSfc(ChoyTreeLayout, {
      name: 'ChoyTreeLayout',
      setup(_: unknown, { slots }: any) {
        return () => h('div', [slots.nav?.(), slots.default?.()]);
      },
    });
    stubSfc(ChoyTree, { name: 'ChoyTree', setup: () => () => h('div') });
    stubSfc(GrantRelationList, { name: 'GrantRelationList', setup: () => () => h('div') });
    mounted = mountApp(UserGrantAccessField as any, {
      props: { store: userStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    expect(String((mounted.setupState() as any).errorText || '')).toContain('company tree down');
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyTree);
    restoreSfc(ChoyTreeLayout);
    restoreSfc(GrantRelationList);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

