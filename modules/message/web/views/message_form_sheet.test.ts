// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Message Forms: sheet identity header and audit chrome.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import ChannelFormView from './ChannelFormView.vue';
import ChannelMemberFormView from './ChannelMemberFormView.vue';
import MessageFormView from './MessageFormView.vue';
import NotificationFormView from './NotificationFormView.vue';
import FollowerFormView from './FollowerFormView.vue';
import MessageSubtypeFormView from './MessageSubtypeFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyIntField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySelectionField,
  ChoyTextField,
  ChoyTabs,
  ChoyTab,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', 'data-prop': attrs.prop, ...attrs },
          slots.default?.(),
        );
    },
  });
}

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
    setup(_: unknown, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyFormSheetHeader', 'data-testid': 'choy-form-sheet-header' }, [
          slots.title
            ? h('div', { 'data-testid': 'choy-form-sheet-title' }, slots.title())
            : null,
        ]);
    },
  });
}

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'hideLabel'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          ...attrs,
        });
    },
  });
}

const cases = [
  { Comp: ChannelFormView, identity: 'channel-form-identity', headerProp: 'Name', titleProp: 'DisplayName', auditTabTestId: 'channel-form-audit-tab' },
  { Comp: ChannelMemberFormView, identity: 'channel-member-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'channel-member-form-audit-tab' },
  { Comp: MessageFormView, identity: 'message-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'message-form-audit-tab' },
  { Comp: NotificationFormView, identity: 'notification-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'notification-form-audit-tab' },
  { Comp: FollowerFormView, identity: 'follower-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'follower-form-audit-tab' },
  { Comp: MessageSubtypeFormView, identity: 'message-subtype-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'message-subtype-form-audit-tab' },
] as const;

for (const item of cases) {
  test(`${(item.Comp as any).name || 'MessageForm'} uses sheet identity and audit chrome`, async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/message/records/r1', fullPath: '/message/records/r1', params: { id: 'r1' } },
    });
    const store = {
      modelName: 'message.Record',
      storeId: 'message-form-sheet',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
      Browse: async () => ({ Id: 'r1', InternalName: 'custom' }),
    };

    let mounted: MountAppResult | null = null;
    try {
      for (const Comp of stubTargets) stubPassthrough(Comp);
      stubField(ChoyVarcharField);
      stubFormSheetHeader();
      stubSfc(ChoyFormView as any, {
        name: 'ChoyFormView',
        props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
        setup(props: any, { slots }: any) {
          return () =>
            h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
        },
      });

      mounted = mountApp(item.Comp as any, {
        props: { store, recordId: 'r1' },
        plugins: [pinia, router as any],
      });
      await flushPromises();

      expect(mounted.q(`[data-testid=${item.identity}]`)).not.toBeNull();
      expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
      expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe(item.titleProp);
      expect(
        mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === item.headerProp),
      ).toBe(true);
      expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
      expect(mounted.q(`[data-testid=${item.auditTabTestId}]`)).not.toBeNull();

      mounted.unmount();
      mounted = null;
    } finally {
      mounted?.unmount();
      for (const Comp of stubTargets) restoreSfc(Comp);
      restoreSfc(ChoyVarcharField as any);
      restoreSfc(ChoyFormSheetHeader as any);
      restoreSfc(ChoyFormView as any);
    }
  });
}
