// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Settings list views: empty application / missing Id detailTo failure paths.
 */

import { h } from 'vue';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyTextField,
  ChoyVarcharField,
  ChoyViewSwitcher,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import TerminologyExportMenu from '../components/terminology/TerminologyExportMenu.vue';
import AppSettingListView from './AppSettingListView.vue';
import FieldDefaultListView from './FieldDefaultListView.vue';
import PropertyDefinitionListView from './PropertyDefinitionListView.vue';
import TranslationTermListView from './TranslationTermListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

type Captured = {
  detailTo?: ((row: Record<string, unknown>) => unknown) | string;
  createTo?: unknown;
  keywordFields?: unknown;
};

function installListStubs(capture: Captured) {
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: {
      store: { type: Object, required: false },
      searchView: { type: [Object, Function], required: false },
      keywordFields: { type: Array, required: false },
      actionIds: { type: Object, required: false },
      detailTo: { type: [Function, String], required: false },
      createTo: { type: [String, Boolean, Object], required: false },
    },
    setup(props: any, { slots }: any) {
      capture.detailTo = props.detailTo;
      capture.createTo = props.createTo;
      capture.keywordFields = props.keywordFields;
      return () => h('div', { 'data-stub': 'ChoyListView' }, slots.default?.());
    },
  });
  stubSfc(ChoySearchView as any, { name: 'ChoySearchView', setup: () => () => null });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyTextField as any, { name: 'ChoyTextField', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, { name: 'ChoyVarcharField', setup: () => () => null });
  stubSfc(ChoyBooleanField as any, { name: 'ChoyBooleanField', setup: () => () => null });
  stubSfc(ChoyViewSwitcher as any, { name: 'ChoyViewSwitcher', setup: () => () => null });
  stubSfc(TerminologyExportMenu as any, {
    name: 'TerminologyExportMenu',
    setup: () => () => null,
  });
}

function restoreListStubs() {
  restoreSfc(ChoyListView as any);
  restoreSfc(ChoySearchView as any);
  restoreSfc(ChoyTableColumn as any);
  restoreSfc(ChoyTextField as any);
  restoreSfc(ChoyVarcharField as any);
  restoreSfc(ChoyBooleanField as any);
  restoreSfc(ChoyViewSwitcher as any);
  restoreSfc(TerminologyExportMenu as any);
}

describe('settings list views detailTo empty paths', () => {
  afterEach(() => {
    restoreListStubs();
  });

  test('TranslationTermListView detailTo requires Id and application', async () => {
    let mounted: { unmount: () => void } | null = null;
    let emptyMount: { unmount: () => void } | null = null;
    try {
      const capture: Captured = {};
      installListStubs(capture);
      mounted = mountApp(TranslationTermListView as any, {
        props: { store: { id: 'tt' }, application: 'base' },
      });
      await flushPromises();
      const detailTo = capture.detailTo as (row: Record<string, unknown>) => unknown;
      expect(typeof detailTo).toBe('function');
      expect(detailTo({ Id: 'term-1' })).toBe('/web/terminology/base/term-1');
      expect(detailTo({ Id: '  ' })).toBeNull();
      expect(detailTo({})).toBeNull();
      mounted.unmount();
      mounted = null;
      restoreListStubs();

      const emptyApp: Captured = {};
      installListStubs(emptyApp);
      emptyMount = mountApp(TranslationTermListView as any, {
        props: { store: { id: 'tt' }, application: '   ' },
      });
      await flushPromises();
      const emptyDetail = emptyApp.detailTo as (row: Record<string, unknown>) => unknown;
      expect(emptyDetail({ Id: 'term-1' })).toBeNull();
      emptyMount.unmount();
      emptyMount = null;
    } finally {
      mounted?.unmount();
      emptyMount?.unmount();
      restoreListStubs();
    }
  });

  test('AppSettingListView createTo/detailTo reject empty application', async () => {
    const { router } = createFeStubRouter({
      route: {
        path: '/web/app-settings/web',
        fullPath: '/web/app-settings/web',
        params: { application: 'web' },
        meta: { model: 'web.AppSetting', pageKind: 'collection', viewKind: 'list' },
      },
    });
    let mounted: { unmount: () => void } | null = null;
    let emptyMount: { unmount: () => void } | null = null;
    try {
      const capture: Captured = {};
      installListStubs(capture);
      mounted = mountApp(AppSettingListView as any, {
        props: { store: { id: 'as' }, application: 'web' },
        plugins: [router],
      });
      await flushPromises();
      expect(capture.createTo).toBe('/web/app-settings/web/new');
      const detailTo = capture.detailTo as (row: Record<string, unknown>) => unknown;
      expect(detailTo({ Id: 's1' })).toBe('/web/app-settings/web/s1');
      expect(detailTo({ Id: '' })).toBeNull();
      expect(detailTo({ Id: '   ' })).toBeNull();
      expect(detailTo({})).toBeNull();
      mounted.unmount();
      mounted = null;
      restoreListStubs();

      const emptyApp: Captured = {};
      installListStubs(emptyApp);
      emptyMount = mountApp(AppSettingListView as any, {
        props: { store: { id: 'as' }, application: '' },
        plugins: [router],
      });
      await flushPromises();
      expect(emptyApp.createTo).toBe(false);
      expect((emptyApp.detailTo as (row: Record<string, unknown>) => unknown)({ Id: 's1' })).toBeNull();
      emptyMount.unmount();
      emptyMount = null;
    } finally {
      mounted?.unmount();
      emptyMount?.unmount();
      restoreListStubs();
    }
  });

  test('FieldDefaultListView and PropertyDefinitionListView share empty-app guards', async () => {
    for (const [Comp, prefix] of [
      [FieldDefaultListView, '/web/field-defaults'],
      [PropertyDefinitionListView, '/web/property-definitions'],
    ] as const) {
      let mounted: { unmount: () => void } | null = null;
      let emptyMount: { unmount: () => void } | null = null;
      try {
        const capture: Captured = {};
        installListStubs(capture);
        mounted = mountApp(Comp as any, {
          props: { store: { id: 'x' }, application: 'partner' },
        });
        await flushPromises();
        expect(capture.createTo).toBe(`${prefix}/partner/new`);
        const detailTo = capture.detailTo as (row: Record<string, unknown>) => unknown;
        expect(detailTo({ Id: 'row-1' })).toBe(`${prefix}/partner/row-1`);
        expect(detailTo({ Id: null as any })).toBeNull();
        expect(detailTo({ Id: '   ' })).toBeNull();
        expect(detailTo({})).toBeNull();
        mounted.unmount();
        mounted = null;
        restoreListStubs();

        const emptyApp: Captured = {};
        installListStubs(emptyApp);
        emptyMount = mountApp(Comp as any, {
          props: { store: { id: 'x' }, application: '  ' },
        });
        await flushPromises();
        expect(emptyApp.createTo).toBe(false);
        expect((emptyApp.detailTo as (row: Record<string, unknown>) => unknown)({ Id: 'row-1' })).toBeNull();
        emptyMount.unmount();
        emptyMount = null;
      } finally {
        mounted?.unmount();
        emptyMount?.unmount();
        restoreListStubs();
      }
    }
  });
});
