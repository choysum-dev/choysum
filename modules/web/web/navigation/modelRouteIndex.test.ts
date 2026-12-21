// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearModelRouteIndex,
  getModelRouteEntry,
  lookupModelCollection,
  lookupModelCreate,
  lookupModelDetail,
  modelRouteKeyFromStore,
  rebuildModelRouteIndex,
  resolveCreateTo,
  resolveDetailTo,
  resolveModelCollectionLocation,
  resolveModelCreateLocation,
  resolveModelDetailTarget,
  resolveViewSwitchTo,
  syncModelRouteIndexFromRouter,
} from './modelRouteIndex';
import type { RouteRecordNormalized, Router } from 'vue-router';

function route(
  path: string,
  meta: Record<string, unknown>,
  name?: string,
): RouteRecordNormalized {
  return { path, name, meta, children: [], components: {}, instances: {} } as any;
}

describe('modelRouteIndex', () => {
  test('modelRouteKeyFromStore prefers fullModelName over short modelName', () => {
    expect(modelRouteKeyFromStore({ modelName: 'Country', fullModelName: 'base.Country' })).toBe(
      'base.Country',
    );
    expect(modelRouteKeyFromStore({ modelName: 'base.Country' })).toBe('base.Country');
    expect(modelRouteKeyFromStore({})).toBe('');
  });

  afterEach(() => {
    clearModelRouteIndex();
  });

  test('indexes create/detail/collection and resolves paths', () => {
    rebuildModelRouteIndex([
      route('/partner/partners', { model: 'partner.Partner', pageKind: 'collection', viewKind: 'list' }, 'PartnerList'),
      route('/partner/partners/new', { model: 'partner.Partner', pageKind: 'create' }, 'PartnerCreate'),
      route('/partner/partners/:id', { model: 'partner.Partner', pageKind: 'record' }, 'PartnerDetail'),
    ]);
    expect(lookupModelCreate('partner.Partner')?.path).toBe('/partner/partners/new');
    expect(lookupModelDetail('partner.Partner')?.path).toBe('/partner/partners/:id');
    expect(resolveModelCreateLocation('partner.Partner')).toEqual({
      name: 'PartnerCreate',
      params: {},
    });
    expect(resolveModelDetailTarget('partner.Partner', { Id: 'p1' })).toBe('/partner/partners/p1');
  });

  test('AppSetting create/detail resolve by per-application model', () => {
    rebuildModelRouteIndex([
      route(
        '/web/app-settings/web',
        {
          model: 'web.AppSetting',
          pageKind: 'collection',
          viewKind: 'list',
          modelRouteScope: { application: 'web' },
          appSettingApplication: 'web',
        },
        'AppSettingList_web',
      ),
      route(
        '/web/app-settings/partner',
        {
          model: 'partner.AppSetting',
          pageKind: 'collection',
          viewKind: 'list',
          modelRouteScope: { application: 'partner' },
          appSettingApplication: 'partner',
        },
        'AppSettingList_partner',
      ),
      route(
        '/web/app-settings/partner/new',
        { model: 'partner.AppSetting', pageKind: 'create', modelRouteScope: { application: 'partner' } },
        'AppSettingCreate_partner',
      ),
      route(
        '/web/app-settings/web/:id',
        { model: 'web.AppSetting', pageKind: 'record', modelRouteScope: { application: 'web' } },
        'AppSettingDetail_web',
      ),
    ]);
    expect(resolveModelCreateLocation('web.AppSetting')).toBeNull();
    expect(resolveModelCreateLocation('partner.AppSetting')).toEqual({
      name: 'AppSettingCreate_partner',
      params: {},
    });
    expect(
      resolveModelDetailTarget('web.AppSetting', { Id: 'x' }),
    ).toBe('/web/app-settings/web/x');
  });

  test('resolveCreateTo / resolveDetailTo three-state', () => {
    rebuildModelRouteIndex([
      route('/auth/tokens/new', { model: 'auth.Token', pageKind: 'create' }, 'TokenCreate'),
      route('/auth/tokens/:id', { model: 'auth.Token', pageKind: 'record' }, 'TokenDetail'),
    ]);
    expect(resolveCreateTo({ prop: false, model: 'auth.Token' })).toBeUndefined();
    expect(resolveCreateTo({ prop: '/custom/new', model: 'auth.Token' })).toBe('/custom/new');
    expect(resolveCreateTo({ prop: undefined, model: 'auth.Token' })).toEqual({
      name: 'TokenCreate',
      params: {},
    });
    expect(resolveDetailTo({ prop: false, model: 'auth.Token', row: { Id: '1' } })).toBeNull();
    expect(
      resolveDetailTo({
        prop: '/auth/tokens/:id',
        model: 'auth.Token',
        row: { Id: '1' },
      }),
    ).toBe('/auth/tokens/1');
    expect(resolveDetailTo({ prop: undefined, model: 'auth.Token', row: { Id: '2' } })).toBe(
      '/auth/tokens/2',
    );
  });

  test('ambiguous scoped create without params returns null', () => {
    rebuildModelRouteIndex([
      route('/a/:application/new', { model: 'web.AppSetting', pageKind: 'create', modelRouteScope: { application: 'a' } }),
      route('/b/:application/new', { model: 'web.AppSetting', pageKind: 'create', modelRouteScope: { application: 'b' } }),
    ]);
    expect(lookupModelCreate('web.AppSetting')).toBeNull();
    expect(lookupModelCreate('web.AppSetting', { application: 'a' })?.path).toBe('/a/:application/new');
  });

  test('collection without viewKind defaults to list; unscoped prefers unscoped refs', () => {
    rebuildModelRouteIndex([
      route('/items', { model: 'demo.Item', pageKind: 'collection' }, 'ItemList'),
      route('/items/scoped', {
        model: 'demo.Item',
        pageKind: 'collection',
        viewKind: 'list',
        modelRouteScope: { application: 'a' },
      }),
      route('/items/board', { model: 'demo.Item', pageKind: 'collection', viewKind: 'kanban' }, 'ItemKanban'),
    ]);
    expect(getModelRouteEntry('demo.Item')?.collection.list?.some((r) => r.path === '/items')).toBe(true);
    expect(lookupModelCreate('demo.Item')).toBeNull();
    expect(lookupModelCollection('demo.Item')?.path).toBe('/items');
    expect(lookupModelCollection('demo.Item', 'kanban')?.path).toBe('/items/board');
    expect(lookupModelCollection('demo.Missing')).toBeNull();
    expect(lookupModelCollection('demo.Item', 'chart')).toBeNull();
  });

  test('create without route name returns filled path string', () => {
    rebuildModelRouteIndex([
      route('/items/new', { model: 'demo.Item', pageKind: 'create' }),
    ]);
    expect(resolveModelCreateLocation('demo.Item')).toBe('/items/new');
  });

  test('named create drops leaked route params not in the path template', () => {
    rebuildModelRouteIndex([
      route(
        '/web/app-settings/web/new',
        { model: 'web.AppSetting', pageKind: 'create' },
        'AppSettingCreate_web',
      ),
    ]);
    expect(
      resolveModelCreateLocation('web.AppSetting', {
        meta: { appSettingApplication: 'web' },
        routeParams: { id: 'leak', application: 'web' },
      }),
    ).toEqual({ name: 'AppSettingCreate_web', params: {} });
  });

  test('syncModelRouteIndexFromRouter rebuilds on signature change and guards bad routers', () => {
    const routesA = [
      route('/a/new', { model: 'demo.A', pageKind: 'create' }, 'ACreate'),
    ];
    syncModelRouteIndexFromRouter({ getRoutes: () => routesA } as unknown as Router);
    expect(lookupModelCreate('demo.A')?.path).toBe('/a/new');

    // Same count but different name/path → rebuild.
    syncModelRouteIndexFromRouter({
      getRoutes: () => [
        route('/b/new', { model: 'demo.B', pageKind: 'create' }, 'BCreate'),
      ],
    } as unknown as Router);
    expect(lookupModelCreate('demo.A')).toBeNull();
    expect(lookupModelCreate('demo.B')?.path).toBe('/b/new');

    // Identical signature → keep cache (no throw / no wipe).
    syncModelRouteIndexFromRouter({
      getRoutes: () => [
        route('/b/new', { model: 'demo.B', pageKind: 'create' }, 'BCreate'),
      ],
    } as unknown as Router);
    expect(lookupModelCreate('demo.B')?.path).toBe('/b/new');

    expect(() => syncModelRouteIndexFromRouter(null as unknown as Router)).not.toThrow();
    expect(() =>
      syncModelRouteIndexFromRouter({ getRoutes: () => null } as unknown as Router),
    ).not.toThrow();
    expect(() => syncModelRouteIndexFromRouter({} as unknown as Router)).not.toThrow();
  });

  test('collection location and view switch use model-route index only', () => {
    rebuildModelRouteIndex([
      route('/auth/tokens', { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' }, 'TokenList'),
      route('/auth/tokens/kanban', { model: 'auth.Token', pageKind: 'collection', viewKind: 'kanban' }, 'TokenKanban'),
      route('/auth/tokens/chart', { model: 'auth.Token', pageKind: 'collection', viewKind: 'chart' }, 'TokenChart'),
    ]);
    expect(lookupModelCollection('auth.Token', 'kanban')?.path).toBe('/auth/tokens/kanban');
    expect(resolveModelCollectionLocation('auth.Token', 'chart')).toEqual({
      name: 'TokenChart',
      params: {},
    });
    expect(
      resolveViewSwitchTo(
        { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
        'kanban',
      ),
    ).toEqual({ name: 'TokenKanban', params: {} });
    expect(resolveViewSwitchTo({ model: 'auth.Token' }, 'settings')).toBeUndefined();
    expect(resolveViewSwitchTo({}, 'kanban')).toBeUndefined();
  });

  test('scoped collection lists: need scope; ambiguous without', () => {
    rebuildModelRouteIndex([
      route(
        '/web/app-settings/web',
        {
          model: 'web.AppSetting',
          pageKind: 'collection',
          viewKind: 'list',
          modelRouteScope: { application: 'web' },
        },
        'AppSettingList_web',
      ),
      route(
        '/web/app-settings/partner',
        {
          model: 'web.AppSetting',
          pageKind: 'collection',
          viewKind: 'list',
          modelRouteScope: { application: 'partner' },
        },
        'AppSettingList_partner',
      ),
    ]);
    expect(resolveModelCollectionLocation('web.AppSetting', 'list')).toBeNull();
    expect(
      resolveModelCollectionLocation('web.AppSetting', 'list', {
        meta: { modelRouteScope: { application: 'partner' } },
      }),
    ).toEqual({ name: 'AppSettingList_partner', params: {} });
    expect(
      resolveViewSwitchTo(
        {
          model: 'web.AppSetting',
          pageKind: 'collection',
          viewKind: 'list',
          modelRouteScope: { application: 'web' },
          appSettingApplication: 'web',
        },
        'list',
      ),
    ).toEqual({ name: 'AppSettingList_web', params: {} });
  });
});
