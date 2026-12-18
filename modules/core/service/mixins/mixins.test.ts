// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError, GrpcCode } from '../error';
import { getServiceFactory, registerServiceFactory, unregisterServiceFactory } from '../rpc';
import AttachmentOwnerMixin, {
  ATTACHMENT_OWNER_SERVICE_FACTORY_NOT_FOUND,
} from './attachment_owner_model';
import MessageThreadModel from './message_thread_model';
import PolymorphicRecordModel from './polymorphic_record_model';

class AttachmentOwnerHarness extends AttachmentOwnerMixin {}
class MessageThreadHarness extends MessageThreadModel {}

function withServiceFactory<T>(modelName: string, factory: () => unknown, fn: () => Promise<T> | T): Promise<T> | T {
  const previous = getServiceFactory(modelName);
  registerServiceFactory(modelName, factory as any);
  const restore = () => {
    unregisterServiceFactory(modelName);
    if (previous) registerServiceFactory(modelName, previous);
  };
  try {
    const out = fn();
    if (out && typeof (out as Promise<T>).then === 'function') {
      return (out as Promise<T>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test('AttachmentOwnerMixin: harness exposes bind/unbind and dials document.AttachmentBinding', async () => {
  expect(typeof AttachmentOwnerHarness.AttachmentBind).toBe('function');
  expect(typeof AttachmentOwnerHarness.AttachmentUnbind).toBe('function');

  let bindReq: unknown;
  let unbindReq: unknown;
  await withServiceFactory(
    'document.AttachmentBinding',
    () => ({
      Bind: async (req: any) => {
        bindReq = req;
        return { attachmentBindingId: 'b1', status: 'active' };
      },
      Unbind: async (req: any) => {
        unbindReq = req;
        return { attachmentBindingId: req.attachmentBindingId, status: 'unbound' };
      },
    }),
    async () => {
      const bound = await AttachmentOwnerHarness.AttachmentBind({
        AttachmentContentId: 'c1',
        ownerModel: 'partner.Partner',
        ownerRecordId: 'p1',
        fieldName: 'Logo',
        mutationId: 'mut1',
      });
      expect(bound).toEqual({ attachmentBindingId: 'b1', status: 'active' });
      expect(bindReq).toMatchObject({ AttachmentContentId: 'c1', fieldName: 'Logo' });

      const unbound = await AttachmentOwnerHarness.AttachmentUnbind({
        attachmentBindingId: 'b1',
        mutationId: 'mut2',
        reason: 'other',
      });
      expect(unbound.status).toBe('unbound');
      expect(unbindReq).toMatchObject({ attachmentBindingId: 'b1', reason: 'other' });
    }
  );
});

test('AttachmentOwnerMixin: missing document factory yields SERVICE_FACTORY_NOT_FOUND', async () => {
  const saved = getServiceFactory('document.AttachmentBinding');
  unregisterServiceFactory('document.AttachmentBinding');
  expect(getServiceFactory('document.AttachmentBinding')).toBeUndefined();

  let caught: unknown;
  try {
    await AttachmentOwnerHarness.AttachmentBind({
      AttachmentContentId: 'c1',
      ownerModel: 'partner.Partner',
      ownerRecordId: 'p1',
      fieldName: 'Logo',
      mutationId: 'mut1',
    });
  } catch (err) {
    caught = err;
  } finally {
    if (saved) registerServiceFactory('document.AttachmentBinding', saved);
    else unregisterServiceFactory('document.AttachmentBinding');
  }
  expect(caught).toBeDefined();
  expect(caught instanceof ChoysumError).toBe(true);
  expect(String((caught as ChoysumError).code || '')).toBe('SERVICE_FACTORY_NOT_FOUND');
  expect((caught as ChoysumError).grpcCode).toBe(GrpcCode.FailedPrecondition);
  expect(String((caught as ChoysumError).domain || '')).toBe('core');
  expect(String((caught as ChoysumError).message || '')).toContain('document.AttachmentBinding');
});

test('AttachmentOwnerMixin: registered factory construction errors are not remapped', async () => {
  await withServiceFactory(
    'document.AttachmentBinding',
    () => {
      throw new Error('factory boom');
    },
    async () => {
      let caught: unknown;
      try {
        await AttachmentOwnerHarness.AttachmentBind({
          AttachmentContentId: 'c1',
          ownerModel: 'partner.Partner',
          ownerRecordId: 'p1',
          fieldName: 'Logo',
          mutationId: 'mut1',
        });
      } catch (err) {
        caught = err;
      }
      expect(caught instanceof Error).toBe(true);
      expect(String((caught as Error).message || '')).toBe('factory boom');
      expect((caught as any)?.code).not.toBe(ATTACHMENT_OWNER_SERVICE_FACTORY_NOT_FOUND);
    }
  );
});

test('MessageThreadModel: declares non-column Comments field', async () => {
  const { MetadataStorage } = await import('../orm/metadata/storage');
  const meta = MetadataStorage.instance.getModelMetadata(MessageThreadHarness as any);
  const comments = meta.fields?.get('Comments');
  expect(comments?.type).toBe('comments');
  expect(comments?.column).toBeUndefined();
  expect(comments?.copy).toBe(false);
  expect(comments?.readonly).toBe(true);
});

test('MessageThreadModel: MessagePost / Follow / Search dial message services', async () => {
  expect(MessageThreadHarness.prototype instanceof MessageThreadModel).toBe(true);

  let posted: unknown;
  let messageSearch: unknown;
  let followerSearch: unknown;
  await withServiceFactory(
    'message.Message',
    () => ({
      Post: async (req: any, fields?: any) => {
        posted = { req, fields };
        return { Id: 'm1' };
      },
      SearchByRecord: async (model: string, resId: string, fields?: any) => {
        messageSearch = { model, resId, fields };
        return [{ Id: 'm1', Model: model, ResId: resId }];
      },
    }),
    async () => {
      await withServiceFactory(
        'message.Follower',
        () => ({
          Follow: async (req: any) => ({ Id: 'f1', ...req }),
          Unfollow: async () => 1,
          SearchByRecord: async (model: string, resId: string, fields?: any) => {
            followerSearch = { model, resId, fields };
            return [{ Model: model, ResId: resId }];
          },
        }),
        async () => {
          const out = await MessageThreadHarness.MessagePost(
            { Model: 'partner.Partner', ResId: 'r1', Body: 'hi' },
            ['Id'] as any
          );
          expect(out).toEqual({ Id: 'm1' });
          expect(posted).toEqual({
            req: { Model: 'partner.Partner', ResId: 'r1', Body: 'hi' },
            fields: ['Id'],
          });

          const followed = await MessageThreadHarness.MessageFollow({
            Model: 'partner.Partner',
            ResId: 'r1',
          });
          expect((followed as any).Id).toBe('f1');
          expect(await MessageThreadHarness.MessageUnfollow({ Model: 'partner.Partner', ResId: 'r1' })).toBe(1);

          const messages = await MessageThreadHarness.MessageSearchByRecord(
            'partner.Partner',
            'r1',
            ['Id'] as any
          );
          expect(messages).toEqual([{ Id: 'm1', Model: 'partner.Partner', ResId: 'r1' }]);
          expect(messageSearch).toEqual({ model: 'partner.Partner', resId: 'r1', fields: ['Id'] });

          const followers = await MessageThreadHarness.MessageSearchFollowersByRecord(
            'partner.Partner',
            'r1',
            ['UserId'] as any
          );
          expect(followers).toEqual([{ Model: 'partner.Partner', ResId: 'r1' }]);
          expect(followerSearch).toEqual({
            model: 'partner.Partner',
            resId: 'r1',
            fields: ['UserId'],
          });
        }
      );
    }
  );
});

test('PolymorphicRecordModel: default hooks used when subclass does not override', async () => {
  const base = PolymorphicRecordModel as any;
  expect(base.polymorphicOrderByField()).toBe('CreatedAt');
  expect(base.polymorphicDeniedMessage()).toBe('Access is not allowed for this record');

  let raised: unknown;
  try {
    base.raisePolymorphicInvalidArgument('need override');
  } catch (e) {
    raised = e;
  }
  expect(raised instanceof Error).toBe(true);
  expect((raised as Error).message).toBe('raisePolymorphicInvalidArgument must be overridden');

  let probeErr: unknown;
  try {
    await base.assertPolymorphicTargetReadable('partner.Partner', 'r1');
  } catch (e) {
    probeErr = e;
  }
  expect(probeErr instanceof Error).toBe(true);
  expect((probeErr as Error).message).toBe('assertPolymorphicTargetReadable must be overridden');
});

test('PolymorphicRecordModel: SearchByRecord hits default hooks on bare subclass', async () => {
  const PolyBase = PolymorphicRecordModel as any;

  class BarePolymorphic extends PolyBase {
    static Search = async () => [{ Id: '1' }];
  }

  let err: unknown;
  try {
    await BarePolymorphic.SearchByRecord('', '');
  } catch (e) {
    err = e;
  }
  expect(err instanceof Error).toBe(true);
  expect((err as Error).message).toBe('raisePolymorphicInvalidArgument must be overridden');

  class ProbeOnly extends PolyBase {
    static Search = async () => [{ Id: '1' }];
    protected static raisePolymorphicInvalidArgument(message: string): never {
      throw new Error(`invalid:${message}`);
    }
  }
  let bareProbeErr: unknown;
  try {
    await ProbeOnly.SearchByRecord('partner.Partner', 'r1');
  } catch (e) {
    bareProbeErr = e;
  }
  expect(bareProbeErr instanceof Error).toBe(true);
  expect((bareProbeErr as Error).message).toBe('assertPolymorphicTargetReadable must be overridden');

  class FullBare extends PolyBase {
    static Search = async (_c: unknown, options?: any) => {
      expect(options?.orderBy?.field).toBe('CreatedAt');
      return [{ Id: 'ok' }];
    };
    protected static raisePolymorphicInvalidArgument(message: string): never {
      throw new Error(message);
    }
    protected static async assertPolymorphicTargetReadable(): Promise<void> {
      // allow
    }
  }
  const rows = await FullBare.SearchByRecord('partner.Partner', 'r1');
  expect(rows).toEqual([{ Id: 'ok' }]);
});

test('PolymorphicRecordModel: SearchByRecord limit + before keyset', async () => {
  const PolyBase = PolymorphicRecordModel as any;
  const calls: Array<{ condition: any; options: any }> = [];

  class Paged extends PolyBase {
    static Search = async (condition: unknown, options?: any) => {
      calls.push({ condition, options });
      // Newest-first page: id3, id2 (desc); SearchByRecord reverses to asc.
      return [
        { Id: 'id3', CreatedAt: '2024-01-03T00:00:00.000Z' },
        { Id: 'id2', CreatedAt: '2024-01-02T00:00:00.000Z' },
      ];
    };
    protected static raisePolymorphicInvalidArgument(message: string): never {
      throw new Error(message);
    }
    protected static async assertPolymorphicTargetReadable(): Promise<void> {
      // allow
    }
  }

  const limited = await Paged.SearchByRecord('partner.Partner', 'r1', ['Id', 'CreatedAt'], {
    limit: 2,
  });
  expect(limited.map((r: any) => r.Id)).toEqual(['id2', 'id3']);
  expect(calls[0]?.options?.limit).toBe(2);
  expect(calls[0]?.options?.orderBy).toEqual([
    { field: 'CreatedAt', order: 'desc' },
    { field: 'Id', order: 'desc' },
  ]);
  expect(calls[0]?.condition?.And?.slice(0, 2)).toEqual([
    ['Model', '=', 'partner.Partner'],
    ['ResId', '=', 'r1'],
  ]);

  calls.length = 0;
  await Paged.SearchByRecord('partner.Partner', 'r1', undefined, {
    limit: 2,
    fields: ['Id'],
    before: { CreatedAt: '2024-01-02T00:00:00.000Z', Id: 'id2' },
  });
  const beforeOr = calls[0]?.condition?.And?.[2]?.Or;
  expect(beforeOr?.[0]).toEqual(['CreatedAt', '<', '2024-01-02T00:00:00.000Z']);
  expect(beforeOr?.[1]?.And).toEqual([
    ['CreatedAt', '=', '2024-01-02T00:00:00.000Z'],
    ['Id', '<', 'id2'],
  ]);
  expect(calls[0]?.options?.fields).toEqual(['Id']);

  calls.length = 0;
  const epoch = Date.parse('2024-01-02T00:00:00.000Z');
  await Paged.SearchByRecord('partner.Partner', 'r1', ['Id'], {
    limit: 2,
    before: { CreatedAt: epoch, Id: 'id2' },
  });
  const epochOr = calls[0]?.condition?.And?.[2]?.Or;
  expect(epochOr?.[0]).toEqual(['CreatedAt', '<', '2024-01-02T00:00:00.000Z']);
  expect(epochOr?.[1]?.And?.[0]).toEqual(['CreatedAt', '=', '2024-01-02T00:00:00.000Z']);

  calls.length = 0;
  await Paged.SearchByRecord('partner.Partner', 'r1', ['Id'], { limit: 9999 });
  expect(calls[0]?.options?.limit).toBe(200);

  calls.length = 0;
  class Unbounded extends PolyBase {
    static Search = async (_c: unknown, options?: any) => {
      calls.push({ condition: _c, options });
      return [{ Id: 'all' }];
    };
    protected static raisePolymorphicInvalidArgument(message: string): never {
      throw new Error(message);
    }
    protected static async assertPolymorphicTargetReadable(): Promise<void> {
      // allow
    }
  }
  await Unbounded.SearchByRecord('partner.Partner', 'r1');
  expect(calls[0]?.options?.limit).toBeUndefined();
  expect(calls[0]?.options?.orderBy).toEqual({ field: 'CreatedAt', order: 'asc' });
});
