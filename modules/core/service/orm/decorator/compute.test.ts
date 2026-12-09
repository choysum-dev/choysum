// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import BaseModel from '../model/model';
import { MetadataStorage } from '../metadata/storage';
import { Compute } from './compute';
import { SqlCompute } from './sqlcompute';

const ComputeAny = Compute as any;
import { Field } from './field';

function resetModelMetadata(ctor: any) {
  const storage = MetadataStorage.instance as any;
  if (storage.models?.delete) {
    storage.models.delete(ctor);
  }
  if (storage.mergedMetadataCache?.delete) {
    storage.mergedMetadataCache.delete(ctor);
  }
}

test('@Compute registers handler metadata with defaults', () => {
  class ComputeDecoratorModel extends BaseModel {
    @Field({ type: 'varchar', size: 64 } as any)
    Name?: string;

    @Compute<ComputeDecoratorModel>('Name', {
      deps: ['Id', 'Id'],
      store: false,
      searchable: true,
    })
    computeName() {
      return undefined;
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(ComputeDecoratorModel as any);
  const handler = meta.computeHandlers?.get('Name') as any;

  expect(handler).toEqual({
    field: 'Name',
    method: 'computeName',
    deps: ['Id'],
    store: false,
    searchable: true,
  });

  resetModelMetadata(ComputeDecoratorModel as any);
});

test('@Compute validates non-empty deps and parameterless method', () => {
  expect(() => {
    class ComputeDepsEmptyModel extends BaseModel {
      @(ComputeAny('Name', { deps: [] as any }))
      computeName() {
        return undefined;
      }
    }
    return ComputeDepsEmptyModel;
  }).toThrow('deps must be a non-empty array');

  expect(() => {
    class ComputeMethodArgsModel extends BaseModel {
      @(ComputeAny('Name', { deps: ['Name'] as any }))
      computeName(_v: unknown) {
        return undefined;
      }
    }
    return ComputeMethodArgsModel;
  }).toThrow('method must be parameterless');
});

test('@Compute with store=true and no searchable defaults correctly', () => {
  class ComputeDefaultStoreModel extends BaseModel {
    @Field({ type: 'varchar', size: 64 } as any)
    Name?: string;

    @Compute<ComputeDefaultStoreModel>('Name', { deps: ['Id'] })
    computeName() {
      return undefined;
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(ComputeDefaultStoreModel as any);
  const handler = meta.computeHandlers?.get('Name') as any;

  expect(handler?.store).toBe(true);
  expect(handler?.searchable).toBeUndefined();
  expect(handler?.runAs).toBeUndefined();

  resetModelMetadata(ComputeDefaultStoreModel as any);
});

test('@Compute deduplicates deps', () => {
  class ComputeDedupModel extends BaseModel {
    @Field({ type: 'varchar', size: 64 } as any)
    Name?: string;

    @Field({ type: 'varchar' } as any)
    FirstName?: string;

    @Field({ type: 'varchar' } as any)
    LastName?: string;

    @Compute<ComputeDedupModel>('Name', { deps: ['FirstName', 'LastName', 'FirstName', 'LastName'] })
    computeName() {
      return undefined;
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(ComputeDedupModel as any);
  const handler = meta.computeHandlers?.get('Name') as any;

  expect(handler.deps).toEqual(['FirstName', 'LastName']);

  resetModelMetadata(ComputeDedupModel as any);
});

test('@Compute rejects empty field name', () => {
  expect(() => {
    class ComputeEmptyFieldModel extends BaseModel {
      @(ComputeAny('' as any, { deps: ['Id'] }))
      computeName() {
        return undefined;
      }
    }
    return ComputeEmptyFieldModel;
  }).toThrow('@Compute requires a target field name');
});

test('@Compute rejects empty method name', () => {
  expect(() => {
    const decorator = ComputeAny('Name', { deps: ['Id'] });
    decorator({}, '', {
      value: function computeName() {
        return undefined;
      },
    } as any);
  }).toThrow('@Compute requires a method name');
});

test('@Compute rejects non-function descriptor value', () => {
  expect(() => {
    const decorator = ComputeAny('Name', { deps: ['Id'] });
    decorator({}, 'computeName', { value: 'not-a-function' } as any);
  }).toThrow('must decorate an instance method');
});

test('@Compute rejects author-facing runAs option', () => {
  expect(() => {
    class ComputeBadRunAsModel extends BaseModel {
      @(ComputeAny('Name', { deps: ['Id'], runAs: 'sudo' }))
      computeName() {
        return undefined;
      }
    }
    return ComputeBadRunAsModel;
  }).toThrow('runAs is removed');
});

test('@Compute with store=false handles missing field entry gracefully', () => {
  class ComputeStoreFalseNoFieldModel extends BaseModel {
    @(ComputeAny('VirtualField', { deps: ['Id'], store: false }))
    computeVirtual() {
      return undefined;
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(ComputeStoreFalseNoFieldModel as any);
  const handler = meta.computeHandlers?.get('VirtualField') as any;
  expect(handler?.store).toBe(false);
  expect(handler?.deps).toEqual(['Id']);

  resetModelMetadata(ComputeStoreFalseNoFieldModel as any);
});

test('@Compute rejects store:true (default) on OneToMany / ManyToMany targets', () => {
  expect(() => {
    class Child extends BaseModel {}
    class HostO2M extends BaseModel {
      @Field({
        type: 'OneToMany',
        relation: { targetModel: () => Child, inverseField: 'ParentId' },
      } as any)
      Lines!: Child[];

      @(ComputeAny('Lines', { deps: ['Id'] }))
      computeLines() {
        return [];
      }
    }
    return HostO2M;
  }).toThrow('OneToMany targets require store: false');

  expect(() => {
    class Tag extends BaseModel {}
    class Join extends BaseModel {}
    class HostM2M extends BaseModel {
      @Field({
        type: 'ManyToMany',
        relation: {
          targetModel: () => Tag,
          joinModel: () => Join,
          joinField: 'LeftId',
          inverseJoinField: 'RightId',
        },
      } as any)
      Tags!: Tag[];

      @(ComputeAny('Tags', { deps: ['Id'], store: true }))
      computeTags() {
        return [];
      }
    }
    return HostM2M;
  }).toThrow('ManyToMany targets require store: false');
});

test('@Compute allows store:false on OneToMany / ManyToMany targets', () => {
  class Child extends BaseModel {
    ParentId!: HostVirtualO2M;
  }
  class HostVirtualO2M extends BaseModel {
    @Field({
      type: 'OneToMany',
      relation: { targetModel: () => Child, inverseField: 'ParentId' },
    } as any)
    Lines!: Child[];

    @Compute<HostVirtualO2M>('Lines', { deps: ['Id'], store: false })
    computeLines() {
      return [];
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(HostVirtualO2M as any);
  expect(meta.computeHandlers?.get('Lines')).toMatchObject({
    field: 'Lines',
    store: false,
    deps: ['Id'],
  });
  resetModelMetadata(HostVirtualO2M as any);
});

test('@Compute typing: collection targets require store:false; scalars keep optional store', () => {
  class Child extends BaseModel {
    ParentId!: TypingHost;
  }
  class TypingHost extends BaseModel {
    Name!: string;
    Lines!: Child[];
  }

  const validScalar = {
    deps: ['Id'] as const,
  } satisfies import('./compute').ComputeOptions<TypingHost>;

  const validCollection = {
    deps: ['Id'] as const,
    store: false as const,
  } satisfies import('./compute').VirtualCollectionComputeOptions<TypingHost>;

  const invalidCollectionStore = {
    deps: ['Id'] as const,
    // @ts-expect-error collection Compute options must set store: false
    store: true as const,
  } satisfies import('./compute').VirtualCollectionComputeOptions<TypingHost>;

  expect(validScalar).toBeDefined();
  expect(validCollection).toBeDefined();
  expect(invalidCollectionStore).toBeDefined();

  // Overload: collection key rejects options without store:false.
  type CollectionField = import('./compute').CollectionRelationKeys<TypingHost>;
  type _LinesIsCollection = CollectionField extends 'Lines' ? true : false;
  const linesIsCollection: _LinesIsCollection = true;
  expect(linesIsCollection).toBe(true);

  type NonCollectionField = import('./compute').NonCollectionRelationKeys<TypingHost>;
  type _NameIsNonCollection = 'Name' extends NonCollectionField ? true : false;
  const nameIsNonCollection: _NameIsNonCollection = true;
  expect(nameIsNonCollection).toBe(true);
});

test('@Compute store:true on DisplayName restores column and drops inherited SqlCompute', () => {
  class StoredDisplayNameModel extends BaseModel {
    @Field({ type: 'varchar', size: 120 } as any)
    Model!: string;

    @Field({ type: 'varchar', size: 255 } as any)
    override DisplayName!: string;

    @Compute<StoredDisplayNameModel>('DisplayName', { deps: ['Model'] })
    computeDisplayName() {
      return String(this.Model || '').trim() || 'fallback';
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(StoredDisplayNameModel as any);
  const dn = meta.fields.get('DisplayName') as any;
  expect(dn?.column).toMatchObject({ size: 255 });
  expect(meta.computeHandlers?.get('DisplayName')).toMatchObject({
    field: 'DisplayName',
    store: true,
    deps: ['Model'],
  });
  expect(meta.sqlComputeHandlers?.has('DisplayName')).toBe(false);

  resetModelMetadata(StoredDisplayNameModel as any);
});

test('@Compute store:false on DisplayName clears column and drops inherited SqlCompute', () => {
  class VirtualDisplayNameModel extends BaseModel {
    @Field({ type: 'varchar', size: 120 } as any)
    Model!: string;

    @Field({ type: 'varchar', size: 255 } as any)
    override DisplayName!: string;

    @Compute<VirtualDisplayNameModel>('DisplayName', { deps: ['Model'], store: false })
    computeDisplayName() {
      return String(this.Model || '').trim() || 'fallback';
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(VirtualDisplayNameModel as any);
  const dn = meta.fields.get('DisplayName') as any;
  expect(dn?.column).toBeUndefined();
  expect(meta.computeHandlers?.get('DisplayName')).toMatchObject({
    field: 'DisplayName',
    store: false,
    deps: ['Model'],
  });
  expect(meta.sqlComputeHandlers?.has('DisplayName')).toBe(false);

  resetModelMetadata(VirtualDisplayNameModel as any);
});

test('@Compute store:true overrides same-field SqlCompute and restores declared column options', () => {
  class LocalSqlThenComputeModel extends BaseModel {
    @Field({ type: 'varchar', size: 64 } as any)
    Code!: string;

    @Field({ type: 'varchar', size: 255 } as any)
    Label!: string;

    @Field({ type: 'decimal', precision: 12, scale: 2 } as any)
    Amount!: number;

    @SqlCompute<LocalSqlThenComputeModel>('Label')
    sqlLabel() {
      return this.$sql.field('Code');
    }

    @Compute<LocalSqlThenComputeModel>('Label', { deps: ['Code'] })
    computeLabel() {
      return `computed:${String(this.Code || '')}`;
    }

    @SqlCompute<LocalSqlThenComputeModel>('Amount')
    sqlAmount() {
      return this.$sql.field('Amount');
    }

    @Compute<LocalSqlThenComputeModel>('Amount', { deps: ['Code'] })
    computeAmount() {
      return 1.239;
    }
  }

  const meta = MetadataStorage.instance.getModelMetadata(LocalSqlThenComputeModel as any);
  expect(meta.fields.get('Label')?.column).toMatchObject({ size: 255 });
  expect(meta.fields.get('Amount')?.column).toMatchObject({ precision: 12, scale: 2 });
  expect(meta.computeHandlers?.get('Label')?.store).toBe(true);
  expect(meta.computeHandlers?.get('Amount')?.store).toBe(true);
  expect(meta.sqlComputeHandlers?.has('Label')).toBe(false);
  expect(meta.sqlComputeHandlers?.has('Amount')).toBe(false);

  resetModelMetadata(LocalSqlThenComputeModel as any);
});
