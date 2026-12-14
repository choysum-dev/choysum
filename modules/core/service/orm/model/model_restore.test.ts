// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { RestoreOperations } from './model_restore';
import { RepositoryFactory } from '../repository/repository_factory';
import { MetadataStorage } from '../metadata';
import { Field, Model } from '../decorator';
import BaseModel from './model';
import { ChoysumError, GrpcCode } from '@/core/service/error';

@Model('RestoreOpsSoft', { application: 'core' })
class RestoreOpsSoft extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  Name!: string;
}

@Model('RestoreOpsHard', { application: 'core', softDelete: false })
class RestoreOpsHard extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  Name!: string;
}

test('Restore updates DeletedAt null under onlyDeleted repository', async () => {
  const calls: { update: any[] } = { update: [] };
  const onlyDeletedRepo = {
    async update(vals: any, condition: any) {
      calls.update.push({ vals, condition });
      return [{ Id: 'r1' }, { Id: 'r2' }];
    },
  };
  const rootRepo = {
    onlyDeleted() {
      return onlyDeletedRepo;
    },
    withDeleted() {
      throw new Error('should not withDeleted');
    },
  };

  RepositoryFactory.setRepository(RestoreOpsSoft as any, rootRepo as any);
  try {
    const count = await RestoreOperations.Restore(
      RestoreOpsSoft as any,
      ['Id', 'in', ['r1', 'r2']] as any
    );
    expect(count).toBe(2);
    expect(calls.update).toEqual([
      {
        vals: { DeletedAt: null, DeletedUid: null },
        condition: ['Id', 'in', ['r1', 'r2']],
      },
    ]);
  } finally {
    RepositoryFactory.setRepository(RestoreOpsSoft as any, null as any);
  }
});

test('RestoreById delegates to Restore with Id condition', async () => {
  const calls: any[] = [];
  const onlyDeletedRepo = {
    async update(vals: any, condition: any) {
      calls.push({ vals, condition });
      return [{ Id: 'x1' }];
    },
  };
  RepositoryFactory.setRepository(RestoreOpsSoft as any, {
    onlyDeleted: () => onlyDeletedRepo,
  } as any);
  try {
    const n = await RestoreOperations.RestoreById(RestoreOpsSoft as any, 'x1');
    expect(n).toBe(1);
    expect(calls[0]?.condition).toEqual(['Id', '=', 'x1']);
  } finally {
    RepositoryFactory.setRepository(RestoreOpsSoft as any, null as any);
  }
});

test('Restore rejects softDelete:false models', async () => {
  expect(MetadataStorage.instance.getModelMetadata(RestoreOpsHard as any)?.softDelete).toBe(false);
  let error: unknown;
  try {
    await RestoreOperations.Restore(RestoreOpsHard as any, ['Id', '=', '1'] as any);
  } catch (e) {
    error = e;
  }
  expect(error instanceof ChoysumError).toBe(true);
  expect((error as ChoysumError).code).toBe('InvalidArgument');
  expect((error as ChoysumError).grpcCode).toBe(GrpcCode.InvalidArgument);
});
