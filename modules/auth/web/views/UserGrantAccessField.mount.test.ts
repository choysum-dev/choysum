// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, flushPromises, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import UserGrantAccessField from './UserGrantAccessField.vue';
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
      return {
        Search: async () => [
          { Id: 'r-global', Name: 'Global Role', Code: 'g' },
          { Id: 'r-local', Name: 'Local Role', Code: 'l' },
        ],
      };
    }
    if (model === 'base.Company') {
      return {
        Search: async () => [
          { Id: 'c1', Name: 'Main', DisplayName: 'Main' },
          { Id: 'c2', Name: 'Branch', DisplayName: 'Branch' },
        ],
      };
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
    expect(mounted.text()).toContain('Global grants apply in every company this user can access.');
    const state = mounted.setupState();
    const nodes = flattenTree(state.treeNodes);
    expect(nodes.find((node: any) => node.__id === '__all__')?.count).toBe(1);
    expect(nodes.find((node: any) => node.__id === 'c1')?.count).toBe(1);
    expect(nodes.find((node: any) => node.__id === 'c2')?.count).toBeUndefined();
    state.selectedKey = 'c1';
    await flushPromises();
    expect(mounted.q('[data-testid=user-grant-access-scope]')?.textContent).toBe('Main');
    expect(mounted.q('[data-role=global]')).toBeNull();
    expect(mounted.text()).toContain('Local Role');
    expect(mounted.text()).not.toContain('Global Role');
    expect(mounted.text()).not.toContain('Roles granted in the selected company.');
    expect(mounted.text()).not.toContain('Global grants apply in every company this user can access.');
    await state.addRoles([{ Id: 'r-global' }]);
    await flushPromises();
    expect(draft.Grants.some((row: any) => row?.GrantCompanyId === 'c1' && row?.GrantAllCompanies === false && String(row?.RoleId?.Id || row?.RoleId) === 'r-global')).toBe(true);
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
