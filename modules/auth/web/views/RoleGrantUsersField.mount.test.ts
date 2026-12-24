// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, flushPromises, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import RoleGrantUsersField from './RoleGrantUsersField.vue';
import GrantRelationList from './GrantRelationList.vue';

type FeStoreHook = (model: string) => unknown;

function flattenTree(nodes: any[] | undefined): any[] {
  const out: any[] = [];
  for (const node of nodes || []) {
    out.push(node);
    out.push(...flattenTree(node.children));
  }
  return out;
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
      return { Search: async () => [{ Id: 'c1', Name: 'Main', DisplayName: 'Main' }] };
    }
    if (model === 'auth.User') {
      return { Search: async () => [] };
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
        Search: async () => [
          { Id: 'c1', Name: 'Main', DisplayName: 'Main' },
          { Id: 'c2', Name: 'Branch', DisplayName: 'Branch', ParentId: { Id: 'c1' } },
        ],
      };
    }
    if (model === 'auth.User') {
      return {
        Search: async () => [
          { Id: 'u1', Username: 'bob', FullName: 'Bob' },
          { Id: 'u2', Username: 'cara', FullName: 'Cara' },
        ],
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
    expect(mounted.text()).toContain('Users with a global grant have this role in every company they can access.');
    expect(mounted.text()).toContain('Main');
    expect(mounted.text()).toContain('Branch');
    const state = mounted.setupState();
    const tree = state.treeNodes as any;
    const root = Array.isArray(tree) ? tree[0] : tree?.value?.[0];
    expect(root?.__id).toBe('__all__');
    expect(root?.children?.[0]?.__id).toBe('c1');
    expect(root?.children?.[0]?.children?.[0]?.__id).toBe('c2');
    state.selectedKey = 'c1';
    await flushPromises();
    expect(mounted.q('[data-testid=role-grant-users-scope]')?.textContent).toBe('Main');
    expect(mounted.text()).not.toContain('Users with a global grant have this role in every company they can access.');
    expect(mounted.text()).toContain('bob');
    expect(mounted.q('[data-stub=GrantRelationList]')?.getAttribute('data-editable')).toBe('1');
    await state.addUsers([{ Id: 'u2', Username: 'cara', FullName: 'Cara' }]);
    await flushPromises();
    expect(draft.UserGrants.some((row: any) => String(row?.UserId?.Id || row?.UserId) === 'u2' && row?.GrantCompanyId === 'c1')).toBe(true);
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
