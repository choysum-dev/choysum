// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Auth list views: mount wiring for action-ids.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyImageField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyViewSwitcher,
  ChoyChartView,
  ChoyKanbanView,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { roleActions } from './role_actions';
import RoleListView from './RoleListView.vue';
import { sessionActions } from './session_actions';
import SessionListView from './SessionListView.vue';
import { tokenCollectionActionIds } from './token_actions';
import TokenChartView from './TokenChartView.vue';
import TokenKanbanView from './TokenKanbanView.vue';
import TokenListView from './TokenListView.vue';
import { userActions } from './user_actions';
import UserListView from './UserListView.vue';
import { userRoleActions } from './user_role_actions';
import UserRoleListView from './UserRoleListView.vue';
import { fieldRuleActions } from './role_field_rule_actions';
import RoleFieldRuleListView from './RoleFieldRuleListView.vue';
import { methodAccessActions } from './role_method_access_actions';
import RoleMethodAccessListView from './RoleMethodAccessListView.vue';
import { recordRuleActions } from './role_record_rule_actions';
import RoleRecordRuleListView from './RoleRecordRuleListView.vue';
import { uiResourceGrantActions } from './role_ui_resource_actions';
import RoleUiResourceListView from './RoleUiResourceListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

type Captured = {
  actionIds?: Record<string, unknown>;
  showHeader?: boolean;
};

function installListStubs(capture: Captured) {
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: {
      store: { type: Object, required: false },
      searchView: { type: [Object, Function], required: false },
      actionIds: { type: Object, required: false },
      showHeader: { type: Boolean, required: false },
    },
    setup(props: any, { slots }: any) {
      capture.actionIds = props.actionIds;
      capture.showHeader = props.showHeader;
      return () => h('div', { 'data-stub': 'ChoyListView' }, slots.default?.());
    },
  });
  stubSfc(ChoySearchView as any, { name: 'ChoySearchView', setup: () => () => null });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, { name: 'ChoyVarcharField', setup: () => () => null });
  stubSfc(ChoySelectionField as any, {
    name: 'ChoySelectionField',
    setup: () => () => h('div', { 'data-stub': 'ChoySelectionField' }),
  });
  stubSfc(ChoyBooleanField as any, { name: 'ChoyBooleanField', setup: () => () => null });
  stubSfc(ChoyDatetimeField as any, { name: 'ChoyDatetimeField', setup: () => () => null });
  stubSfc(ChoyImageField as any, { name: 'ChoyImageField', setup: () => () => null });
  stubSfc(ChoyManyToOneField as any, { name: 'ChoyManyToOneField', setup: () => () => null });
  stubSfc(ChoyManyToOneIdField as any, { name: 'ChoyManyToOneIdField', setup: () => () => null });
  stubSfc(ChoyViewSwitcher as any, { name: 'ChoyViewSwitcher', setup: () => () => null });
}

function restoreListStubs() {
  restoreSfc(ChoyListView as any);
  restoreSfc(ChoySearchView as any);
  restoreSfc(ChoyTableColumn as any);
  restoreSfc(ChoyVarcharField as any);
  restoreSfc(ChoySelectionField as any);
  restoreSfc(ChoyBooleanField as any);
  restoreSfc(ChoyDatetimeField as any);
  restoreSfc(ChoyImageField as any);
  restoreSfc(ChoyManyToOneField as any);
  restoreSfc(ChoyManyToOneIdField as any);
  restoreSfc(ChoyViewSwitcher as any);
  restoreSfc(ChoyChartView as any);
  restoreSfc(ChoyKanbanView as any);
}

function installChartKanbanStubs(capture: Captured) {
  stubSfc(ChoyChartView as any, {
    name: 'ChoyChartView',
    props: { store: { type: Object }, showHeader: { type: Boolean } },
    setup(props: any) {
      capture.showHeader = props.showHeader;
      return () => h('div', { 'data-stub': 'ChoyChartView' });
    },
  });
  stubSfc(ChoyKanbanView as any, {
    name: 'ChoyKanbanView',
    props: { store: { type: Object }, showHeader: { type: Boolean } },
    setup(props: any) {
      capture.showHeader = props.showHeader;
      return () => h('div', { 'data-stub': 'ChoyKanbanView' });
    },
  });
  stubSfc(ChoySearchView as any, { name: 'ChoySearchView', setup: () => () => null });
  stubSfc(ChoyViewSwitcher as any, { name: 'ChoyViewSwitcher', setup: () => () => null });
}

describe('auth list views action wiring', () => {
  afterEach(() => {
    restoreListStubs();
  });

  test('TokenChartView and TokenKanbanView default showHeader to true', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = {
      id: 'auth-token-collection-header',
      modelName: 'auth.Token',
      storeId: 'auth-token-collection-header',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    for (const [Comp, path] of [
      [TokenChartView, '/auth/tokens/chart'],
      [TokenKanbanView, '/auth/tokens/kanban'],
    ] as const) {
      const { router } = createFeStubRouter({
        route: {
          path,
          fullPath: path,
          meta: {
            model: 'auth.Token',
            pageKind: 'collection',
            viewKind: path.endsWith('chart') ? 'chart' : 'kanban',
            viewPaths: {
              list: '/auth/tokens',
              kanban: '/auth/tokens/kanban',
              chart: '/auth/tokens/chart',
            },
          },
        },
      });
      const capture: Captured = {};
      installChartKanbanStubs(capture);
      const mounted = mountApp(Comp as any, {
        props: { store },
        plugins: [pinia, router as any],
      });
      await flushPromises();
      expect(capture.showHeader).toBe(true);
      mounted.unmount();
      restoreSfc(ChoyChartView as any);
      restoreSfc(ChoyKanbanView as any);
      restoreSfc(ChoySearchView as any);
      restoreSfc(ChoyViewSwitcher as any);
    }
  });

  test('TokenListView defaults showHeader to true', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const path = '/auth/tokens';
    const { router } = createFeStubRouter({
      route: {
        path,
        fullPath: path,
        meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
      },
    });
    const capture: Captured = {};
    installListStubs(capture);
    const store = {
      id: 'auth-list-token-default-header',
      modelName: 'auth.Token',
      storeId: 'auth-list-token-default-header',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    const mounted = mountApp(TokenListView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    expect(capture.showHeader).toBe(true);
    mounted.unmount();
    restoreListStubs();
  });

  test('User/Role list views pass create/delete; Session/Token omit create', async () => {
    // TokenListView needs useChoyViewRouteSwitch; fresh router+pinia per case
    // so route mutations cannot leak across mounts.
    // Restore is platform-derived inside ChoyListView when delete + DeletedAt;
    // list views do not pass an explicit restore action id.
    const cases: Array<{
      Comp: unknown;
      actions: { create?: any; delete: any };
      model: string;
      path: string;
      props?: Record<string, unknown>;
      expectCreate: boolean;
    }> = [
      {
        Comp: UserListView,
        actions: userActions as any,
        model: 'auth.User',
        path: '/auth/users',
        expectCreate: true,
      },
      {
        Comp: RoleListView,
        actions: roleActions as any,
        model: 'auth.Role',
        path: '/auth/roles',
        expectCreate: true,
      },
      {
        Comp: UserRoleListView,
        actions: userRoleActions as any,
        model: 'auth.UserRole',
        path: '/auth/user-roles',
        expectCreate: true,
      },
      {
        Comp: SessionListView,
        actions: { delete: sessionActions.delete } as any,
        model: 'auth.Session',
        path: '/auth/sessions',
        expectCreate: false,
      },
      {
        Comp: TokenListView,
        actions: tokenCollectionActionIds as any,
        model: 'auth.Token',
        path: '/auth/tokens',
        props: { showHeader: false },
        expectCreate: false,
      },
      {
        Comp: RoleFieldRuleListView,
        actions: fieldRuleActions as any,
        model: 'auth.RoleFieldRule',
        path: '/auth/role-field-rules',
        expectCreate: true,
      },
      {
        Comp: RoleMethodAccessListView,
        actions: methodAccessActions as any,
        model: 'auth.RoleMethodAccess',
        path: '/auth/role-method-accesses',
        expectCreate: true,
      },
      {
        Comp: RoleRecordRuleListView,
        actions: recordRuleActions as any,
        model: 'auth.RoleRecordRule',
        path: '/auth/role-record-rules',
        expectCreate: true,
      },
      {
        Comp: RoleUiResourceListView,
        actions: uiResourceGrantActions as any,
        model: 'auth.RoleUiResource',
        path: '/auth/ui-resource-grants',
        expectCreate: true,
      },
    ];

    for (const { Comp, actions, model, path, props, expectCreate } of cases) {
      let mounted: { unmount: () => void } | null = null;
      try {
        const pinia = createPinia();
        setActivePinia(pinia);
        const { router } = createFeStubRouter({
          route: {
            path,
            fullPath: path,
            meta: { model, pageKind: 'collection', viewKind: 'list' },
          },
        });
        const capture: Captured = {};
        installListStubs(capture);
        const storeId = `auth-list-${(Comp as any).name || 'view'}`;
        const store = {
          id: storeId,
          modelName: model,
          storeId,
          state: { queryState: {}, result: { rows: [], total: 0 } },
          metadata: { fields: {} },
        };
        mounted = mountApp(Comp as any, {
          props: { store, ...(props || {}) },
          plugins: [pinia, router as any],
        });
        await flushPromises();
        expect(capture.actionIds).not.toBeUndefined();
        if (expectCreate) {
          expect(capture.actionIds?.create).toBe(actions.create);
        } else {
          expect(capture.actionIds?.create).toBeUndefined();
        }
        expect(capture.actionIds?.delete).toBe(actions.delete);
        expect(capture.actionIds?.restore).toBeUndefined();
        mounted.unmount();
        mounted = null;
      } finally {
        mounted?.unmount();
        restoreListStubs();
      }
    }
  });

  test('SessionListView renders Status as a selection field', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: {
        path: '/auth/sessions',
        fullPath: '/auth/sessions',
        meta: { model: 'auth.Session', pageKind: 'collection', viewKind: 'list' },
      },
    });
    const capture: Captured = {};
    installListStubs(capture);
    const store = {
      id: 'auth-session-status',
      modelName: 'auth.Session',
      storeId: 'auth-session-status',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    const mounted = mountApp(SessionListView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    expect(mounted.q('[data-stub=ChoySelectionField]')).not.toBeNull();
    mounted.unmount();
    restoreListStubs();
  });
});
