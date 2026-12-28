// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import BaseModel from './model';
import { DeleteOperations } from './model_delete';
import { RepositoryFactory } from '../repository/repository_factory';
import { ComputeCascadeEngine } from '../../runtime/compute/cascade';
import { Field, Model } from '../decorator';
import { __setFieldTrackingAppendForTest } from './field_tracking';
import { registerServiceFactory, unregisterServiceFactory } from '../../rpc/service_factory';

class DeleteOpsModel extends BaseModel {}

test('model delete snapshots upstream inverse fields and triggers upstream for each old row', async () => {
  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;

  const calls = {
    search: [] as any[],
    delete: [] as any[],
    upstream: [] as any[],
  };

  const repository = {
    async search(condition: any, options: any) {
      calls.search.push({ condition, options });
      return [
        { Id: 'r1', ParentId: 'p1' },
        { Id: 'r2', ParentId: 'p2' },
      ];
    },
    async delete(condition: any) {
      calls.delete.push(condition);
      return [{ Id: 'r1' }, { Id: 'r2' }];
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => ['ParentId', 'ParentId']) as any;
    ComputeCascadeEngine.triggerUpstream = (async (event: any) => {
      calls.upstream.push(event);
    }) as any;

    RepositoryFactory.setRepository(DeleteOpsModel as any, repository as any);

    const count = await DeleteOperations.Delete(DeleteOpsModel as any, ['Status', '=', 'draft'] as any);

    expect(count).toBe(2);
    expect(calls.search.length).toBe(1);
    expect(calls.search[0]?.options?.fields).toEqual(['Id', 'ParentId']);
    expect(calls.delete).toEqual([['Status', '=', 'draft']]);
    expect(calls.upstream.length).toBe(2);
    expect(calls.upstream[0]?.operation).toBe('delete');
    expect(calls.upstream[0]?.childCtor).toBe(DeleteOpsModel);
  } finally {
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete swallows upstream failures with warning and keeps delete result', async () => {
  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const originalWarn = console.warn;

  const warnCalls: any[] = [];
  const repository = {
    async search() {
      return [{ Id: 'r1' }];
    },
    async delete() {
      return [];
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => {
      throw new Error('upstream failed');
    }) as any;
    (console as any).warn = (...args: any[]) => warnCalls.push(args);

    RepositoryFactory.setRepository(DeleteOpsModel as any, repository as any);

    const count = await DeleteOperations.Delete(DeleteOpsModel as any, ['Id', '=', 'r1'] as any);
    expect(count).toBe(0);
    expect(warnCalls.length).toBe(1);
    expect(String(warnCalls[0]?.[0] || '')).toContain('upstream recompute failed');
  } finally {
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
    (console as any).warn = originalWarn;
  }
});

test('model delete supports onlyDeleted repository scope and oldRows fallback branch', async () => {
  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;

  const calls = {
    onlyDeleted: 0,
    search: 0,
    delete: 0,
    trigger: 0,
  };

  const scopedRepository = {
    async search() {
      calls.search += 1;
      return undefined;
    },
    async delete() {
      calls.delete += 1;
      return [{ Id: 'r1' }];
    },
  };

  const rootRepository = {
    onlyDeleted() {
      calls.onlyDeleted += 1;
      return scopedRepository;
    },
    withDeleted() {
      return scopedRepository;
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => {
      calls.trigger += 1;
    }) as any;

    RepositoryFactory.setRepository(DeleteOpsModel as any, rootRepository as any);

    const count = await DeleteOperations.Delete(
      DeleteOpsModel as any,
      ['Id', '=', 'r1'] as any,
      {
        onlyDeleted: true,
      } as any
    );

    expect(count).toBe(1);
    expect(calls.onlyDeleted).toBe(1);
    expect(calls.search).toBe(1);
    expect(calls.delete).toBe(1);
    expect(calls.trigger).toBe(0);
  } finally {
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete by id delegates with canonical id condition', async () => {
  const originalDelete = DeleteOperations.Delete;

  try {
    const calls: any[] = [];
    DeleteOperations.Delete = (async (_ctor: any, condition: any, options: any) => {
      calls.push({ condition, options });
      return 7;
    }) as any;

    const count = await DeleteOperations.DeleteById(DeleteOpsModel as any, 'row_99', {
      withDeleted: true,
    } as any);

    expect(count).toBe(7);
    expect(calls.length).toBe(1);
    expect(calls[0]?.condition).toEqual(['Id', '=', 'row_99']);
    expect(calls[0]?.options).toEqual({ withDeleted: true });
  } finally {
    DeleteOperations.Delete = originalDelete;
  }
});

test('model delete purges PropertyDefinitions and swallows purge failures', async () => {
  const { Model } = await import('../decorator/model');
  const { Field } = await import('../decorator/field');
  const {
    __clearLookupPropertyDefinitionModelForTest,
    __setLookupPropertyDefinitionModelForTest,
  } = await import('./properties_lookup');

  @Model('DeletePurgeParent', { application: 'delpurge' })
  class DeletePurgeParent extends BaseModel {
    @Field({ type: 'varchar', size: 32 })
    Name!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const originalWarn = console.warn;
  const warnCalls: any[] = [];

  const repository = {
    async search() {
      return [{ Id: 'parent-1' }, { Id: '  ' }, { Name: 'no-id' }];
    },
    async delete() {
      return [{ numDeletedRows: 1 }];
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    (console as any).warn = (...args: any[]) => warnCalls.push(args);
    RepositoryFactory.setRepository(DeletePurgeParent as any, repository as any);

    __setLookupPropertyDefinitionModelForTest('delpurge', {
      Search: async () => [{ Id: 'def-1' }],
      Delete: async () => {
        throw new Error('purge boom');
      },
    } as any);

    const count = await DeleteOperations.Delete(DeletePurgeParent as any, ['Id', '=', 'parent-1'] as any);
    expect(count).toBe(1);
    expect(warnCalls.some(args => String(args?.[0] || '').includes('PropertyDefinition container purge'))).toBe(
      true
    );

    warnCalls.length = 0;
    const emptyIdRepo = {
      async search() {
        return [{ Id: '' }, { Name: 'x' }];
      },
      async delete() {
        return [];
      },
    };
    RepositoryFactory.setRepository(DeletePurgeParent as any, emptyIdRepo as any);
    await DeleteOperations.Delete(DeletePurgeParent as any, ['Id', '=', 'x'] as any);
    expect(warnCalls.length).toBe(0);
  } finally {
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
    (console as any).warn = originalWarn;
    __clearLookupPropertyDefinitionModelForTest();
  }
});

test('model delete records field tracking after repository delete', async () => {
  @Model('DeleteTrackedAfter', { application: 'core', softDelete: false })
  class DeleteTrackedAfter extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const order: string[] = [];
  const appended: any[] = [];

  const repository = {
    async search() {
      order.push('search');
      return [{ Id: 'r1', Name: 'n' }];
    },
    async delete() {
      order.push('delete');
      return [{ Id: 'r1' }];
    },
  };

  __setFieldTrackingAppendForTest(async req => {
    order.push('append');
    appended.push(req);
    return req;
  });

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    RepositoryFactory.setRepository(DeleteTrackedAfter as any, repository as any);

    const count = await DeleteOperations.Delete(DeleteTrackedAfter as any, ['Id', '=', 'r1'] as any);
    expect(count).toBe(1);
    expect(order).toEqual(['search', 'delete', 'append']);
    expect(appended[0]?.Events?.[0]?.Type).toBe('unlink');
    expect(String(appended[0]?.ResId)).toBe('r1');
  } finally {
    __setFieldTrackingAppendForTest(undefined);
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete propagates field tracking Append failure after delete', async () => {
  @Model('DeleteTrackedFail', { application: 'core', softDelete: false })
  class DeleteTrackedFail extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  let deleted = false;
  let upstreamRan = false;

  const repository = {
    async search() {
      return [{ Id: 'r1', Name: 'n' }];
    },
    async delete() {
      deleted = true;
      return [{ Id: 'r1' }];
    },
  };

  __setFieldTrackingAppendForTest(async () => {
    throw new Error('append fail');
  });

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => {
      upstreamRan = true;
    }) as any;
    RepositoryFactory.setRepository(DeleteTrackedFail as any, repository as any);

    let err: unknown;
    try {
      await DeleteOperations.Delete(DeleteTrackedFail as any, ['Id', '=', 'r1'] as any);
    } catch (e) {
      err = e;
    }
    expect(String((err as Error)?.message || '')).toContain('append fail');
    // Unlink append runs after delete so a rejected delete cannot leave orphan events.
    expect(deleted).toBe(true);
    // Purge / upstream still run when tracking fails after delete.
    expect(upstreamRan).toBe(true);
  } finally {
    __setFieldTrackingAppendForTest(undefined);
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete continues unlink append for remaining rows after first tracking failure', async () => {
  @Model('DeleteTrackedMultiFail', { application: 'core', softDelete: false })
  class DeleteTrackedMultiFail extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const appendedResIds: string[] = [];
  let calls = 0;

  const repository = {
    async search() {
      return [
        { Id: 'r1', Name: 'a' },
        { Id: 'r2', Name: 'b' },
      ];
    },
    async delete() {
      return [{ Id: 'r1' }, { Id: 'r2' }];
    },
  };

  __setFieldTrackingAppendForTest(async req => {
    calls += 1;
    appendedResIds.push(String(req.ResId || ''));
    if (calls === 1) throw new Error('first append fail');
    return req;
  });

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    RepositoryFactory.setRepository(DeleteTrackedMultiFail as any, repository as any);

    let err: unknown;
    try {
      await DeleteOperations.Delete(DeleteTrackedMultiFail as any, ['Id', 'in', ['r1', 'r2']] as any);
    } catch (e) {
      err = e;
    }
    expect(String((err as Error)?.message || '')).toContain('first append fail');
    expect(calls).toBe(2);
    expect(appendedResIds).toEqual(['r1', 'r2']);
  } finally {
    __setFieldTrackingAppendForTest(undefined);
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete unbinds owner attachments on hard delete and skips when document is absent', async () => {
  @Model('DeleteAttachmentOwner', { application: 'core', softDelete: false })
  class DeleteAttachmentOwner extends BaseModel {
    @Field({ type: 'binary' })
    Avatar!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const unbindCalls: any[] = [];
  const repository = {
    async search() {
      return [{ Id: 'owner-1' }, { Id: '' }, { Name: 'no-id' }];
    },
    async delete() {
      return [{ Id: 'owner-1' }];
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    RepositoryFactory.setRepository(DeleteAttachmentOwner as any, repository as any);

    unregisterServiceFactory('document.Attachment');
    const skipped = await DeleteOperations.Delete(DeleteAttachmentOwner as any, ['Id', '=', 'owner-1'] as any);
    expect(skipped).toBe(1);

    registerServiceFactory('document.Attachment', () => ({
      UnbindAllForOwnerDelete: async (req: any) => {
        unbindCalls.push(req);
      },
    }));
    const deleted = await DeleteOperations.Delete(DeleteAttachmentOwner as any, ['Id', '=', 'owner-1'] as any);
    expect(deleted).toBe(1);
    expect(unbindCalls.length).toBe(1);
    expect(unbindCalls[0]?.OwnerRecordIds).toEqual(['owner-1']);
    expect(unbindCalls[0]?.FieldNames).toEqual(['Avatar']);

    registerServiceFactory('document.Attachment', () => {
      throw new Error('factory boom');
    });
    let factoryErr: unknown;
    try {
      await DeleteOperations.Delete(DeleteAttachmentOwner as any, ['Id', '=', 'owner-1'] as any);
    } catch (err) {
      factoryErr = err;
    }
    expect(String((factoryErr as Error)?.message || factoryErr)).toMatch(/factory boom/);

    registerServiceFactory('document.Attachment', () => ({}));
    let missingMethodErr: unknown;
    try {
      await DeleteOperations.Delete(DeleteAttachmentOwner as any, ['Id', '=', 'owner-1'] as any);
    } catch (err) {
      missingMethodErr = err;
    }
    expect(String((missingMethodErr as Error)?.message || missingMethodErr)).toMatch(/unavailable/);

    const deniedUnbindCalls: any[] = [];
    registerServiceFactory('document.Attachment', () => ({
      UnbindAllForOwnerDelete: async (req: any) => {
        deniedUnbindCalls.push(req);
      },
    }));
    (repository as any).assertRecordRuleTargetsAllowed = async () => {
      throw new Error('delete denied');
    };
    let denied: unknown;
    try {
      await DeleteOperations.Delete(DeleteAttachmentOwner as any, ['Id', '=', 'owner-1'] as any);
    } catch (err) {
      denied = err;
    }
    expect(String((denied as Error)?.message || denied)).toMatch(/delete denied/);
    expect(deniedUnbindCalls.length).toBe(0);
  } finally {
    unregisterServiceFactory('document.Attachment');
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete keeps attachments bound when onlyDeleted still soft-deletes the owner', async () => {
  @Model('DeleteSoftAttachmentOwner', { application: 'core' })
  class DeleteSoftAttachmentOwner extends BaseModel {
    @Field({ type: 'binary' })
    Avatar!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const unbindCalls: any[] = [];
  const scopedRepository = {
    async search() {
      return [{ Id: 'owner-1' }];
    },
    async delete() {
      return [{ Id: 'owner-1' }];
    },
  };
  const rootRepository = {
    onlyDeleted() {
      return scopedRepository;
    },
    withDeleted() {
      return scopedRepository;
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    RepositoryFactory.setRepository(DeleteSoftAttachmentOwner as any, rootRepository as any);
    registerServiceFactory('document.Attachment', () => ({
      UnbindAllForOwnerDelete: async (req: any) => {
        unbindCalls.push(req);
      },
    }));

    const deleted = await DeleteOperations.Delete(
      DeleteSoftAttachmentOwner as any,
      ['Id', '=', 'owner-1'] as any,
      { onlyDeleted: true } as any
    );
    expect(deleted).toBe(1);
    expect(unbindCalls.length).toBe(0);
  } finally {
    unregisterServiceFactory('document.Attachment');
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});

test('model delete authorizes the full delete target set before unbind', async () => {
  @Model('DeleteMixedAttachmentOwner', { application: 'core', softDelete: false })
  class DeleteMixedAttachmentOwner extends BaseModel {
    @Field({ type: 'binary' })
    Avatar!: string;
  }

  const originalCollect = ComputeCascadeEngine.collectUpstreamInverseFields;
  const originalTrigger = ComputeCascadeEngine.triggerUpstream;
  const unbindCalls: any[] = [];
  const authorizedIds: string[][] = [];
  const repository = {
    async search() {
      return [{ Id: 'visible-1' }];
    },
    async delete() {
      return [{ Id: 'visible-1' }, { Id: 'hidden-1' }];
    },
    async resolveDeleteTargetIds() {
      return ['visible-1', 'hidden-1'];
    },
    async assertCompanyWriteAccessForIds(targetIds: string[]) {
      authorizedIds.push(['company', ...targetIds]);
    },
    async assertRecordRuleTargetsAllowed(_op: string, targetIds: string[]) {
      authorizedIds.push(targetIds);
      if (targetIds.includes('hidden-1')) {
        throw new Error('delete denied for hidden owner');
      }
    },
  };

  try {
    ComputeCascadeEngine.collectUpstreamInverseFields = (() => []) as any;
    ComputeCascadeEngine.triggerUpstream = (async () => undefined) as any;
    RepositoryFactory.setRepository(DeleteMixedAttachmentOwner as any, repository as any);
    registerServiceFactory('document.Attachment', () => ({
      UnbindAllForOwnerDelete: async (req: any) => {
        unbindCalls.push(req);
      },
    }));

    let denied: unknown;
    try {
      await DeleteOperations.Delete(DeleteMixedAttachmentOwner as any, ['Status', '=', 'x'] as any);
    } catch (err) {
      denied = err;
    }
    expect(String((denied as Error)?.message || denied)).toMatch(/hidden owner/);
    expect(authorizedIds).toEqual([['company', 'visible-1', 'hidden-1'], ['visible-1', 'hidden-1']]);
    expect(unbindCalls.length).toBe(0);

    (repository as any).assertRecordRuleTargetsAllowed = async (_op: string, targetIds: string[]) => {
      authorizedIds.push(targetIds);
    };
    const deleted = await DeleteOperations.Delete(DeleteMixedAttachmentOwner as any, ['Status', '=', 'x'] as any);
    expect(deleted).toBe(2);
    expect(unbindCalls.length).toBe(1);
    expect(unbindCalls[0]?.OwnerRecordIds).toEqual(['visible-1', 'hidden-1']);

    (repository as any).resolveDeleteTargetIds = async () => null;
    const skipped = await DeleteOperations.Delete(DeleteMixedAttachmentOwner as any, ['Status', '=', 'x'] as any);
    expect(skipped).toBe(2);
    expect(unbindCalls.length).toBe(1);
  } finally {
    unregisterServiceFactory('document.Attachment');
    ComputeCascadeEngine.collectUpstreamInverseFields = originalCollect;
    ComputeCascadeEngine.triggerUpstream = originalTrigger;
  }
});
