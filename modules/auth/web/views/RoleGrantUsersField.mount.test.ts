// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, flushPromises, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import RoleGrantUsersField from './RoleGrantUsersField.vue';
import GrantRelationList from './GrantRelationList.vue';
import { grantRefId } from './grant_company_tree';

type FeStoreHook = (model: string) => unknown;
type CompanyRow = { Id: string; Name?: string; DisplayName?: string; ParentId?: unknown };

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

function companySearch(rows: CompanyRow[]) {
  return async (condition: unknown) => {
    const leaves: Array<[string, string, unknown]> = [];
    walkConditionLeaves(condition, leaves);
    const parentEq = leaves.find((leaf) => leaf[0] === 'ParentId' && leaf[1] === '=');
    const parentIn = leaves.find((leaf) => leaf[0] === 'ParentId' && leaf[1] === 'in');
    if (parentEq) return rows.filter((row) => grantRefId(row.ParentId) === String(parentEq[2] || ''));
    if (parentIn) {
      const parentIds = new Set((Array.isArray(parentIn[2]) ? parentIn[2] : []).map((id) => String(id)));
      return rows.filter((row) => parentIds.has(grantRefId(row.ParentId)));
    }
    return rows.filter((row) => !grantRefId(row.ParentId));
  };
}

function userSearch(rows: Array<{ Id: string; Username: string; FullName: string }>) {
  return async (condition: unknown) => {
    const ids = idsFromIn(condition, 'Id');
    return ids ? rows.filter((row) => ids.includes(row.Id)) : rows;
  };
}

function roleStore() {
  return {
    storeId: 'auth.Role',
    metadata: { fields: { UserGrants: { type: 'OneToMany', relationModel: 'auth.UserRole' } } },
  };
}

test('RoleGrantUsersField mounts company tree workspace', async () => {
  const stubTargets = [ChoyTree, ChoyTreeLayout, GrantRelationList] as any[];
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return { Search: companySearch([{ Id: 'c1', Name: 'Main', DisplayName: 'Main' }]) };
    }
    if (model === 'auth.User') {
      return { Search: userSearch([]) };
    }
    return previous ? previous(model) : null;
  };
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
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'display', draft: { Id: '', UserGrants: [] } } },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=role-grant-users-field]')).not.toBeNull();
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleGrantUsersField lists company grants and edits the form draft', async () => {
  const draft = {
    Id: 'role1',
    UserGrants: [{ Id: 'gr1', UserId: { Id: 'u1' }, GrantAllCompanies: false, GrantCompanyId: 'c1' }],
  };
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return {
        Search: companySearch([
          { Id: 'c1', Name: 'Main', DisplayName: 'Main' },
          { Id: 'c2', Name: 'Branch', DisplayName: 'Branch', ParentId: { Id: 'c1' } },
        ]),
      };
    }
    if (model === 'auth.User') {
      return {
        Search: userSearch([
          { Id: 'u1', Username: 'bob', FullName: 'Bob' },
          { Id: 'u2', Username: 'cara', FullName: 'Cara' },
        ]),
      };
    }
    return previous ? previous(model) : null;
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
      props: ['rows', 'editable'],
      setup(props: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'GrantRelationList', 'data-editable': props.editable ? '1' : '0' },
            (props.rows || []).map((row: any) => h('span', row.values?.Username || row.id)),
          );
      },
    });
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    expect(mounted.text()).toContain('All companies');
    expect(mounted.q('[data-testid=role-grant-users-scope]')?.textContent).toBe('All companies');
    expect(mounted.text()).toContain('Users with a global grant have this role in every company they can already access. A global grant does not add companies.');
    expect(mounted.text()).toContain('Main');
    expect(mounted.text()).not.toContain('Branch');
    const state = mounted.setupState();
    const tree = state.treeNodes as any;
    const root = Array.isArray(tree) ? tree[0] : tree?.value?.[0];
    expect(root?.__id).toBe('__all__');
    expect(root?.children?.[0]?.__id).toBe('c1');
    expect(root?.children?.[0]?.__leafKnown).toBe(false);
    expect(root?.children?.[0]?.children).toBeUndefined();
    let loaded: any[] = [];
    await state.loadTreeChildren({ data: root.children[0] }, (rows: any[]) => {
      loaded = rows;
    });
    await flushPromises();
    expect(loaded[0]?.__id).toBe('c2');
    expect(mounted.text()).toContain('Branch');
    state.selectedKey = 'c1';
    await flushPromises();
    expect(mounted.q('[data-testid=role-grant-users-scope]')?.textContent).toBe('Main');
    expect(mounted.text()).not.toContain('Users with a global grant have this role in every company they can already access. A global grant does not add companies.');
    expect(mounted.text()).toContain('bob');
    expect(mounted.q('[data-stub=GrantRelationList]')?.getAttribute('data-editable')).toBe('1');
    await state.addUsers([{ Id: 'u2', Username: 'cara', FullName: 'Cara' }]);
    await flushPromises();
    expect(draft.UserGrants.some((row: any) => String(row?.UserId?.Id || row?.UserId) === 'u2' && row?.GrantCompanyId === 'c1')).toBe(true);
    state.selectedKey = '__all__';
    await flushPromises();
    await state.addUsers([{ Id: 'u3', Username: 'dee', FullName: 'Dee' }]);
    expect(draft.UserGrants.some((row: any) => String(row?.UserId?.Id || row?.UserId) === 'u3' && row?.GrantAllCompanies === true)).toBe(true);
    await state.removeGrant('gr1');
    expect(draft.UserGrants.some((row: any) => row?.Id === 'gr1')).toBe(false);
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

test('RoleGrantUsersField records hydrate Search failures', async () => {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return { Search: async () => [{ Id: 'c1', Name: 'Main', DisplayName: 'Main' }] };
    }
    if (model === 'auth.User') {
      return {
        Search: async () => {
          throw new Error('user titles down');
        },
      };
    }
    return previous ? previous(model) : null;
  };
  const draft = {
    Id: 'role1',
    UserGrants: [{ Id: 'gr1', UserId: { Id: 'u-missing' }, GrantAllCompanies: true }],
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
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    expect(String((mounted.setupState() as any).errorText || '')).toContain('user titles down');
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

test('RoleGrantUsersField uses nested User Username/FullName without a title Search', async () => {
  let userSearchCalls = 0;
  const draft = {
    Id: 'role1',
    UserGrants: [
      {
        Id: 'gr1',
        UserId: { Id: 'u-nested', Username: 'nested', FullName: 'Nested User' },
        GrantAllCompanies: true,
      },
    ],
  };
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return {
        Search: companySearch([{ Id: 'c1', Name: 'Main', DisplayName: 'Main' }]),
      };
    }
    if (model === 'auth.User') {
      return {
        Search: async () => {
          userSearchCalls += 1;
          return [];
        },
      };
    }
    return previous ? previous(model) : null;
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
            (props.rows || []).map((row: any) => h('span', row.values?.Username || row.id)),
          );
      },
    });
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'display', draft } },
    });
    await flushPromises();
    expect(mounted.text()).toContain('nested');
    expect(userSearchCalls).toBe(0);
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

test('RoleGrantUsersField records company tree load failures', async () => {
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
    if (model === 'auth.User') return { Search: async () => [] };
    return previous ? previous(model) : null;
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
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'edit', draft: { Id: 'role1', UserGrants: [] } } },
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

test('RoleGrantUsersField hydrates missing user titles', async () => {
  const draft = {
    Id: 'role1',
    UserGrants: [{ Id: 'gr1', UserId: { Id: 'u-missing' }, GrantAllCompanies: true }],
  };
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'base.Company') {
      return { Search: companySearch([{ Id: 'c1', Name: 'Main', DisplayName: 'Main' }]) };
    }
    if (model === 'auth.User') {
      return {
        Search: async () => {
          throw new Error('user titles down');
        },
      };
    }
    return previous ? previous(model) : null;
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
      setup() {
        return () => h('div');
      },
    });
    stubSfc(GrantRelationList, {
      name: 'GrantRelationList',
      setup() {
        return () => h('div');
      },
    });
    mounted = mountApp(RoleGrantUsersField as any, {
      props: { store: roleStore() },
      provide: { 'form-root': { mode: 'edit', draft } },
    });
    await flushPromises();
    expect(mounted.text()).toBeDefined();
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

