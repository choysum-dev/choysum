// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import FolderNameDialog from './FolderNameDialog.vue';

test('FolderNameDialog submits a trimmed name', async () => {
  const submitted: string[] = [];
  const mounted = mountApp(FolderNameDialog as any, {
    props: {
      open: true,
      title: 'New folder',
      description: 'Create a folder in the selected location.',
      initialName: '  ',
    },
    on: {
      onSubmit: (name: string) => submitted.push(name),
    },
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.name = '  Legal  ';
  ss.submit();
  expect(submitted).toEqual(['Legal']);
  mounted.unmount();
});

test('FolderNameDialog ignores empty names', async () => {
  const submitted: string[] = [];
  const mounted = mountApp(FolderNameDialog as any, {
    props: {
      open: true,
      title: 'Rename folder',
      description: 'Update the folder name.',
      initialName: 'Inbox',
    },
    on: {
      onSubmit: (name: string) => submitted.push(name),
    },
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.name = '   ';
  ss.submit();
  expect(submitted).toEqual([]);
  mounted.unmount();
});

test('FolderNameDialog resets the name when reopened and emits close', async () => {
  const opens: boolean[] = [];
  const mounted = mountApp(FolderNameDialog as any, {
    reactiveProps: true,
    props: {
      open: false,
      title: 'Rename folder',
      description: 'Update the folder name.',
      initialName: 'Inbox',
    },
    on: {
      'onUpdate:open': (value: boolean) => opens.push(value),
    },
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.name = 'stale';
  mounted.props.open = true;
  mounted.props.initialName = 'Legal';
  await flushPromises();
  expect(ss.name).toBe('Legal');
  ss.onOpen(false);
  expect(opens).toEqual([false]);
  mounted.unmount();
});
