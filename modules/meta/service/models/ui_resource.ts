// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model, SqlCompute } from '@/core/service';
import { sql } from 'kysely';
import MetaApplication from './application';
import MetaModule from './module';
import MetaUiResourceRouteAction from './ui_resource_route_action';
import { normalizeOptionalString, normalizeStringArray, readRefId } from '@/core/service/utils/normalization';
import { normalizePagination, paginateAndWrap } from '@/core/service/utils/pagination';
import { condition, type UntypedQueryCondition, type QueryCondition } from '@/core/service/api/query';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { type TermReference } from '@/core/service/i18n';
import { _t, _lt } from '../i18n';

export type UiResourceType = 'ROUTE' | 'MENU' | 'ACTION';

type EffectiveUiResourceDeclarationKind = 'route' | 'menu' | 'action';

type EffectiveUiResourceRequire = {
  kind: 'rpc';
  model: string;
  method?: string;
};

type EffectiveUiResourceDeclaration = {
  id: string;
  kind: EffectiveUiResourceDeclarationKind;
  title?: string;
  sequence?: number;
  path?: string;
  parentMenu?: string;
  actions?: string[];
  requires: EffectiveUiResourceRequire[];
  defaultRoles: string[];
  override: false;
  module?: string;
  application?: string;
};

type EffectiveUiResourceDeclarationOptions = {
  module?: string;
  application?: string;
  kind?: EffectiveUiResourceDeclarationKind;
  ids?: string[];
  limit?: number;
  offset?: number;
};

type MetaUiResourceComputeDeps = MetaUiResource & Record<'ParentId.ParentPath', unknown>;

@Model('MetaUiResource', {
  tableName: 'meta_ui_resource',
  parentField: 'ParentId',
  autoMigrate: false,
  readonly: true,
})
export default class MetaUiResource extends BaseModel {
  @Field({ type: 'varchar', size: 255, notNull: true, unique: true, index: true, string: _lt('Name', { scope: 'meta.model.MetaUiResource.fields' }) })
  Name!: string;

  /**
   * Chrome title: stored Title when present, otherwise the resource Name.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<MetaUiResource>('DisplayName')
  sqlDisplayName() {
    const titleRef = this.$sql.field('Title');
    const nameRef = this.$sql.field('Name');
    return sql<unknown>`coalesce(nullif(${titleRef}, ''), ${nameRef})`;
  }

  @Field({ type: 'varchar', size: 16, notNull: true, string: _lt('Type', { scope: 'meta.model.MetaUiResource.fields' }) })
  Type!: UiResourceType;

  @Field({ type: 'varchar', size: 255, string: _lt('Title', { scope: 'meta.model.MetaUiResource.fields' }) })
  Title?: string;

  @Field({ type: 'jsonobject', string: _lt('Title Text', { scope: 'meta.model.MetaUiResource.fields' }) })
  TitleText?: TermReference | null;

  @Field({ type: 'int', default: 0, string: _lt('Sequence', { scope: 'meta.model.MetaUiResource.fields' }) })
  Sequence?: number;

  @Field({ type: 'jsonobject', string: _lt('Requires', { scope: 'meta.model.MetaUiResource.fields' }) })
  Requires?: string[] | null;

  @Field({ type: 'varchar', size: 255, index: true, string: _lt('Module', { scope: 'meta.model.MetaUiResource.fields' }) })
  Module?: string;

  @Field({ type: 'varchar', size: 1024, index: true, string: _lt('Path', { scope: 'meta.model.MetaUiResource.fields' }) })
  Path?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => MetaUiResource },
    notNull: false,
    index: true,
    string: _lt('Parent', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  ParentId?: MetaUiResource;

  @Field({
    type: 'varchar',
    size: 1000,
    indexed: true,
    string: _lt('Parent Path', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  readonly ParentPath?: string | null;

  @Compute<MetaUiResourceComputeDeps>('ParentPath', {
    deps: ['Id', 'Type', 'ParentId', 'ParentId.ParentPath'],
  })
  computeParentPath() {
    const id = String(this.Id || '').trim();
    if (!id) return null;
    if (String(this.Type || '').trim() !== 'MENU') return null;

    const parentRef = this.ParentId;
    const parentPath = parentRef ? String(parentRef.ParentPath || '') : '';
    if (parentPath && parentPath.includes(`${id}/`)) {
      throw new Error(
        _t('Cycle detected: %s cannot be assigned under one of its descendants', { scope: 'service/models/ui_resource' }, id)
      );
    }

    return `${parentPath}${id}/`;
  }

  @Field({ type: 'varchar', size: 512, string: _lt('UI Path', { scope: 'meta.model.MetaUiResource.fields' }) })
  UiPath?: string;

  @Field({ type: 'jsonobject', string: _lt('Default Roles', { scope: 'meta.model.MetaUiResource.fields' }) })
  DefaultRoles?: string[] | null;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => MetaApplication },
    notNull: false,
    index: true,
    string: _lt('Application', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  MetaApplicationId?: MetaApplication;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => MetaModule },
    notNull: false,
    index: true,
    string: _lt('Module', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  ModuleId?: MetaModule;

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => MetaUiResource, inverseField: 'ParentId' },
    string: _lt('Children', { scope: 'meta.model.MetaUiResource.fields' }),
  })
  readonly Childs?: MetaUiResource[];

  @SqlCompute<MetaUiResource>('Childs')
  sqlChilds() {
    const selfTypeRef = this.$sql.col('meta_ui_resource', 'Type');
    const selfIdRef = this.$sql.col('meta_ui_resource', 'Id');

    const dialect = String(resolveChoysum()?.db?.dialectName || 'postgres').toLowerCase();

    if (dialect === 'sqlite') {
      return sql<unknown>`
        (
          select coalesce(
            json_group_array(json(child_row.payload)),
            json('[]')
          )
          from (
            select
              coalesce(c.sequence, 0) as seq,
              c.name as name,
              json_object(
                'Id', c.id,
                'Name', c.name,
                'Type', c.type,
                'Title', c.title,
                'TitleText', json(c.title_text),
                'Sequence', c.sequence,
                'Requires', json(c.requires),
                'Module', c.module,
                'Path', c.path,
                'ParentPath', c.parent_path,
                'UiPath', c.ui_path,
                'DefaultRoles', json(c.default_roles)
              ) as payload
            from meta_ui_resource c
            where ${selfTypeRef} = 'MENU'
              and c.parent_id = ${selfIdRef}
              and c.deleted_at is null

            union all

            select
              coalesce(r.sequence, 0) as seq,
              r.name as name,
              json_object(
                'Id', r.id,
                'Name', r.name,
                'Type', r.type,
                'Title', r.title,
                'TitleText', json(r.title_text),
                'Sequence', r.sequence,
                'Requires', json(r.requires),
                'Module', r.module,
                'Path', r.path,
                'ParentPath', r.parent_path,
                'UiPath', r.ui_path,
                'DefaultRoles', json(r.default_roles)
              ) as payload
            from meta_ui_resource_menu_route mr
            join meta_ui_resource r on r.id = mr.route_ui_resource_id
            where ${selfTypeRef} = 'MENU'
              and mr.menu_ui_resource_id = ${selfIdRef}
              and r.deleted_at is null

            union all

            select
              coalesce(a.sequence, 0) as seq,
              a.name as name,
              json_object(
                'Id', a.id,
                'Name', a.name,
                'Type', a.type,
                'Title', a.title,
                'TitleText', json(a.title_text),
                'Sequence', a.sequence,
                'Requires', json(a.requires),
                'Module', a.module,
                'Path', a.path,
                'ParentPath', a.parent_path,
                'UiPath', a.ui_path,
                'DefaultRoles', json(a.default_roles)
              ) as payload
            from meta_ui_resource_route_action ra
            join meta_ui_resource a on a.id = ra.action_ui_resource_id
            where ${selfTypeRef} = 'ROUTE'
              and ra.route_ui_resource_id = ${selfIdRef}
              and a.deleted_at is null

            order by seq asc, name asc
          ) as child_row
        )
      `;
    }

    return sql<unknown>`
      (
        select coalesce(
          json_agg(child_row.payload order by child_row.seq asc, child_row.name asc),
          '[]'::json
        )
        from (
          select
            coalesce(c.sequence, 0) as seq,
            c.name as name,
            json_build_object(
              'Id', c.id,
              'Name', c.name,
              'Type', c.type,
              'Title', c.title,
              'TitleText', c.title_text,
              'Sequence', c.sequence,
              'Requires', c.requires,
              'Module', c.module,
              'Path', c.path,
              'ParentPath', c.parent_path,
              'UiPath', c.ui_path,
              'DefaultRoles', c.default_roles
            ) as payload
          from meta_ui_resource c
          where ${selfTypeRef} = 'MENU'
            and c.parent_id = ${selfIdRef}
            and c.deleted_at is null

          union all

          select
            coalesce(r.sequence, 0) as seq,
            r.name as name,
            json_build_object(
              'Id', r.id,
              'Name', r.name,
              'Type', r.type,
              'Title', r.title,
              'TitleText', r.title_text,
              'Sequence', r.sequence,
              'Requires', r.requires,
              'Module', r.module,
              'Path', r.path,
              'ParentPath', r.parent_path,
              'UiPath', r.ui_path,
              'DefaultRoles', r.default_roles
            ) as payload
          from meta_ui_resource_menu_route mr
          join meta_ui_resource r on r.id = mr.route_ui_resource_id
          where ${selfTypeRef} = 'MENU'
            and mr.menu_ui_resource_id = ${selfIdRef}
            and r.deleted_at is null

          union all

          select
            coalesce(a.sequence, 0) as seq,
            a.name as name,
            json_build_object(
              'Id', a.id,
              'Name', a.name,
              'Type', a.type,
              'Title', a.title,
              'TitleText', a.title_text,
              'Sequence', a.sequence,
              'Requires', a.requires,
              'Module', a.module,
              'Path', a.path,
              'ParentPath', a.parent_path,
              'UiPath', a.ui_path,
              'DefaultRoles', a.default_roles
            ) as payload
          from meta_ui_resource_route_action ra
          join meta_ui_resource a on a.id = ra.action_ui_resource_id
          where ${selfTypeRef} = 'ROUTE'
            and ra.route_ui_resource_id = ${selfIdRef}
            and a.deleted_at is null
        ) as child_row
      )
    `;
  }

  private static normalizeRequireToken(token: string): EffectiveUiResourceRequire | null {
    const raw = String(token || '').trim();
    if (!raw.startsWith('rpc:/')) return null;

    const body = raw.slice('rpc:/'.length);
    const slashIndex = body.indexOf('/');
    if (slashIndex <= 0) return null;

    const model = String(body.slice(0, slashIndex) || '').trim();
    const method = String(body.slice(slashIndex + 1) || '').trim();
    if (!model) return null;
    if (!method || method === '*') {
      return { kind: 'rpc', model };
    }
    return { kind: 'rpc', model, method };
  }

  private static normalizeRequires(value: unknown): EffectiveUiResourceRequire[] {
    const seen = new Set<string>();
    const out: EffectiveUiResourceRequire[] = [];
    for (const token of normalizeStringArray(value)) {
      const normalized = this.normalizeRequireToken(token);
      if (!normalized) continue;
      const key = `${normalized.kind}:${normalized.model}:${normalized.method ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
    return out;
  }

  private static normalizeKind(value: unknown): EffectiveUiResourceDeclarationKind | undefined {
    const raw = String(value || '')
      .trim()
      .toUpperCase();
    switch (raw) {
      case 'ROUTE':
        return 'route';
      case 'MENU':
        return 'menu';
      case 'ACTION':
        return 'action';
      default:
        return undefined;
    }
  }

  private static normalizeKindFilter(value: unknown): UiResourceType | undefined {
    const raw = String(value || '')
      .trim()
      .toLowerCase();
    switch (raw) {
      case 'route':
        return 'ROUTE';
      case 'menu':
        return 'MENU';
      case 'action':
        return 'ACTION';
      default:
        return undefined;
    }
  }

  private static normalizeSequence(value: unknown): number | undefined {
    const normalized = Number(value);
    if (!Number.isFinite(normalized)) return undefined;
    return normalized === 0 ? undefined : normalized;
  }

  static async GetEffectiveDeclarations(options?: EffectiveUiResourceDeclarationOptions): Promise<{
    declarations: EffectiveUiResourceDeclaration[];
    total: number;
    filtered: number;
    offset: number;
    limit?: number;
    returned: number;
  }> {
    const moduleFilter = normalizeOptionalString(options?.module);
    const applicationFilter = normalizeOptionalString(options?.application);
    const kindFilter = this.normalizeKindFilter(options?.kind);
    const idsFilter = normalizeStringArray(options?.ids);
    const pagination = normalizePagination(options);

    const conditionParts: UntypedQueryCondition[] = [];
    if (moduleFilter) conditionParts.push(['Module', '=', moduleFilter]);
    if (applicationFilter) conditionParts.push(['MetaApplicationId', '=', applicationFilter]);
    if (kindFilter) conditionParts.push(['Type', '=', kindFilter]);
    if (idsFilter.length > 0) conditionParts.push(['Name', 'in', idsFilter]);
    const searchCondition: QueryCondition<MetaUiResource> | [] =
      conditionParts.length === 0
        ? []
        : conditionParts.length === 1
          ? condition<MetaUiResource>(conditionParts[0]!)
          : condition<MetaUiResource>({ And: conditionParts });

    const rows = await this.Search(searchCondition, {
      fields: [
        'Id',
        'Name',
        'Type',
        'Title',
        'Sequence',
        'Requires',
        'Module',
        'UiPath',
        'DefaultRoles',
        'MetaApplicationId',
        'ParentId',
      ],
      limit: 50000,
    });

    type DeclarationRow = (typeof rows)[number];
    const sortedRows = [...(rows || [])].sort((a, b) => {
      const kindA = String(a?.Type || '');
      const kindB = String(b?.Type || '');
      if (kindA !== kindB) return kindA.localeCompare(kindB);
      return String(a?.Name || '').localeCompare(String(b?.Name || ''));
    });

    const parentIdToName = new Map<string, string>();
    const missingParentIds = new Set<string>();
    for (const row of sortedRows) {
      const id = normalizeOptionalString(row?.Id);
      const name = normalizeOptionalString(row?.Name);
      if (id && name) parentIdToName.set(id, name);
    }
    for (const row of sortedRows) {
      const parentId = readRefId(row?.ParentId);
      if (parentId && !parentIdToName.has(parentId)) {
        missingParentIds.add(parentId);
      }
    }
    if (missingParentIds.size > 0) {
      const parentRows = await this.Search(['Id', 'in', Array.from(missingParentIds)], { fields: ['Id', 'Name'], limit: 5000 });
      for (const row of parentRows || []) {
        const id = normalizeOptionalString(row?.Id);
        const name = normalizeOptionalString(row?.Name);
        if (id && name) parentIdToName.set(id, name);
      }
    }

    const routeRows = sortedRows.filter((row: DeclarationRow) => String(row?.Type || '').trim() === 'ROUTE');
    const routeIds = routeRows.map(row => normalizeOptionalString(row?.Id)).filter((value): value is string => Boolean(value));
    const routeActionsByRouteId = new Map<string, string[]>();
    if (routeIds.length > 0) {
      const relationRows = await MetaUiResourceRouteAction.Search(['RouteUiResourceId', 'in', routeIds], {
        fields: ['RouteUiResourceId', 'ActionUiResourceId'],
        limit: 50000,
      });
      const actionIds = Array.from(
        new Set((relationRows || []).map(row => readRefId(row?.ActionUiResourceId)).filter((value): value is string => Boolean(value)))
      );
      const actionNameById = new Map<string, string>();
      if (actionIds.length > 0) {
        const actionRows = await this.Search(['Id', 'in', actionIds], { fields: ['Id', 'Name'], limit: 50000 });
        for (const row of actionRows || []) {
          const id = normalizeOptionalString(row?.Id);
          const name = normalizeOptionalString(row?.Name);
          if (id && name) actionNameById.set(id, name);
        }
      }
      for (const row of relationRows || []) {
        const routeId = readRefId(row?.RouteUiResourceId);
        const actionId = readRefId(row?.ActionUiResourceId);
        const actionName = actionId ? actionNameById.get(actionId) : undefined;
        if (!routeId || !actionName) continue;
        const existing = routeActionsByRouteId.get(routeId) ?? [];
        if (!existing.includes(actionName)) {
          existing.push(actionName);
          existing.sort();
          routeActionsByRouteId.set(routeId, existing);
        }
      }
    }

    const declarations = sortedRows.map(row => {
      const id = normalizeOptionalString(row?.Id);
      const name = normalizeOptionalString(row?.Name) || '';
      const kind = this.normalizeKind(row?.Type) || 'action';
      const declaration: EffectiveUiResourceDeclaration = {
        id: name,
        kind,
        title: normalizeOptionalString(row?.Title),
        sequence: this.normalizeSequence(row?.Sequence),
        path: normalizeOptionalString(row?.UiPath),
        requires: this.normalizeRequires(row?.Requires),
        defaultRoles: normalizeStringArray(row?.DefaultRoles),
        override: false,
        module: normalizeOptionalString(row?.Module),
        application: readRefId(row?.MetaApplicationId),
      };
      if (kind === 'menu') {
        const parentId = readRefId(row?.ParentId);
        declaration.parentMenu = parentId ? parentIdToName.get(parentId) : undefined;
      }
      if (kind === 'route' && id) {
        declaration.actions = [...(routeActionsByRouteId.get(id) ?? [])];
      }
      return declaration;
    });

    return paginateAndWrap(declarations, 'declarations', pagination);
  }
}
