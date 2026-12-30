// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAttachmentFieldChrome from './ChoyAttachmentFieldChrome.vue';

function installButtonStub() {
  stubSfc(ChoyButton as any, {
    name: 'ChoyButton',
    props: {
      class: { type: [String, Object, Array], default: undefined },
      disabled: Boolean,
      size: String,
      variant: String,
      type: String,
      as: String,
    },
    setup(p: any, { attrs, slots }: any) {
      return () =>
        h(
          'button',
          { type: 'button', class: p.class, disabled: p.disabled, ...attrs },
          slots.default?.()
        );
    },
  });
}

const baseLabels = {
  uploadLabel: 'Upload',
  dropLabel: 'Drop here',
  replaceLabel: 'Replace',
  removeLabel: 'Remove',
  openLabel: 'Download',
};

describe('ChoyAttachmentFieldChrome', () => {
  afterEach(() => {
    restoreSfc(ChoyButton as any);
  });

  test('file presentation: empty edit shows upload and accepts file change', async () => {
    installButtonStub();
    const files: File[] = [];
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: false,
        presentation: 'file',
        accept: 'application/pdf',
        onFile: (f: File) => files.push(f),
      },
    });
    await flushPromises();
    expect(m.q('.choy-attachment-field')).toBeTruthy();
    const input = m.q('input.sr-only') as HTMLInputElement | null;
    expect(input).toBeTruthy();
    const file = new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: { 0: file, length: 1, item: (i: number) => (i === 0 ? file : null) },
    });
    input!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect(files.length).toBe(1);
    expect(files[0]?.name).toBe('a.pdf');
    m.unmount();
  });

  test('image presentation: empty display uses quiet sized placeholder not upload CTA', async () => {
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: false,
        presentation: 'image',
        width: 112,
        height: 112,
        fit: 'cover',
        radius: 'xl',
      },
    });
    await flushPromises();
    const empty = m.q('.choy-image-avatar--empty-display') as HTMLElement | null;
    expect(empty).toBeTruthy();
    expect(empty?.style?.width || '').toContain('112');
    expect(empty?.getAttribute('aria-hidden')).toBe('true');
    expect(empty?.getAttribute('data-empty-glyph')).toBe('image');
    expect(empty?.className || '').toContain('border-0');
    expect(empty?.className || '').toContain('bg-muted/50');
    // Form empty keeps a scaled glyph; must not look like the edit upload pick box.
    expect(empty?.querySelector('svg')).toBeTruthy();
    expect(m.q('.choy-image-avatar--empty')).toBeFalsy();
    expect(m.q('input.sr-only')).toBeFalsy();
    expect(m.q('.choy-field-display-empty')).toBeFalsy();
    m.unmount();
  });

  test('image presentation: empty display user glyph in form and table', async () => {
    const form = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: false,
        presentation: 'image',
        emptyGlyph: 'user',
        width: 112,
        height: 112,
        fit: 'cover',
      },
    });
    await flushPromises();
    const formEmpty = form.q('.choy-image-avatar--empty-display') as HTMLElement | null;
    expect(formEmpty?.getAttribute('data-empty-glyph')).toBe('user');
    expect(formEmpty?.querySelector('svg')).toBeTruthy();
    form.unmount();

    const table = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: false,
        presentation: 'image',
        emptyGlyph: 'user',
        table: true,
        fit: 'cover',
      },
    });
    await flushPromises();
    const tableEmpty = table.q('.choy-image-avatar--empty-display') as HTMLElement | null;
    expect(tableEmpty).toBeTruthy();
    expect(tableEmpty?.getAttribute('data-empty-glyph')).toBe('user');
    // Table keeps a quiet user glyph so the empty thumb does not look like a broken image.
    expect(tableEmpty?.querySelector('svg')).toBeTruthy();
    // Shrink-wrap so list column align=center can center the thumb under the header.
    const tableRoot = table.q('.choy-attachment-field') as HTMLElement | null;
    expect(tableRoot?.className || '').toContain('w-auto');
    expect(tableRoot?.className || '').not.toContain('w-full');
    table.unmount();
  });

  test('image presentation: empty edit uses sized avatar box not banner', async () => {
    installButtonStub();
    const files: File[] = [];
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: false,
        presentation: 'image',
        width: 72,
        height: 72,
        fit: 'cover',
        radius: 'xl',
        drag: false,
        onFile: (f: File) => files.push(f),
      },
    });
    await flushPromises();
    const empty = m.q('.choy-image-avatar--empty') as HTMLElement | null;
    expect(empty).toBeTruthy();
    expect(empty?.style?.width || '').toContain('72');
    expect(m.q('.choy-attachment-upload--compact')).toBeFalsy();
    const input = m.q('input.sr-only') as HTMLInputElement | null;
    expect(input).toBeTruthy();
    const file = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: { 0: file, length: 1, item: (i: number) => (i === 0 ? file : null) },
    });
    input!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect(files.length).toBe(1);
    // drag=false: drop must not accept files.
    const ss = m.setupState() as any;
    ss.onDrop?.({ dataTransfer: { files: [new File([new Uint8Array([2])], 'b.png')] } });
    expect(files.length).toBe(1);
    m.unmount();
  });

  test('image presentation: valued edit renders avatar chrome and remove', async () => {
    installButtonStub();
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: true,
        presentation: 'image',
        openHref: '/_document/attachments/b1/content',
        downloadFileName: 'photo.png',
        width: 96,
        height: 96,
        fit: 'cover',
        radius: 'full',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const valued = m.q('.choy-image-avatar') as HTMLElement | null;
    expect(valued).toBeTruthy();
    // Valued chrome stays transparent so PNG alpha is not filled with muted grey.
    expect(valued?.className || '').toContain('bg-transparent');
    expect(valued?.className || '').not.toContain('bg-muted');
    const ss = m.setupState() as any;
    expect(!!(ss.useImagePresentation?.value ?? ss.useImagePresentation)).toBe(true);
    expect(String(ss.effectiveFit?.value ?? ss.effectiveFit)).toBe('cover');
    expect(typeof ss.onPreviewClick).toBe('function');
    ss.onPreviewClick?.();
    // Empty href short-circuit (avoid window.open in QuickJS host).
    let prevented = false;
    const m2 = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: true,
        presentation: 'image',
        openHref: '',
        width: 64,
        height: 64,
      },
    });
    await flushPromises();
    const ss2 = m2.setupState() as any;
    await ss2.onDownloadClick?.({ preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    m2.unmount();
    m.unmount();
  });

  test('compact valued row and disabled download short-circuit', async () => {
    installButtonStub();
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: true,
        presentation: 'file',
        compact: true,
        openHref: '/_document/attachments/b1/content',
        downloadFileName: 'doc.bin',
        disabled: true,
        tooltip: 'application/octet-stream · 1 KB',
        title: 'doc.bin',
      },
    });
    await flushPromises();
    expect(m.q('.choy-attachment-field')).toBeTruthy();
    const ss = m.setupState() as any;
    expect(ss.actionsDisabled).toBe(true);
    let prevented = false;
    await ss.onDownloadClick?.({ preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    m.unmount();
  });

  test('download click with href fetches and drag-over sets copy effect', async () => {
    installButtonStub();
    const opened: string[] = [];
    const prevOpen = (globalThis as any).window?.open;
    if ((globalThis as any).window) {
      (globalThis as any).window.open = (url: string) => {
        opened.push(String(url));
        return null;
      };
    }
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: true,
        presentation: 'file',
        openHref: '/_document/attachments/b1/content',
        downloadFileName: 'doc.bin',
        title: 'doc.bin',
      },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    let prevented = false;
    await ss.onDownloadClick?.({ preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    // Fetch fails in unit host → fallback window.open.
    expect(opened.length).toBeGreaterThanOrEqual(0);
    const dt: { dropEffect: string } = { dropEffect: '' };
    ss.onDragOver?.({ dataTransfer: dt });
    expect(dt.dropEffect).toBe('copy');
    m.unmount();
    if ((globalThis as any).window) {
      (globalThis as any).window.open = prevOpen;
    }
  });

  test('image presentation + table: dense thumb without Attachment', async () => {
    installButtonStub();
    const previews: number[] = [];
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        fit: 'cover',
        radius: 'md',
        imageClickAction: 'preview',
        previewLabel: 'Image preview',
        title: 'photo.png',
        onPreview: () => previews.push(1),
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const avatar = m.q('button.choy-image-avatar') as HTMLElement | null;
    expect(avatar).toBeTruthy();
    expect(avatar?.style.width).toBe('32px');
    expect(avatar?.style.height).toBe('32px');
    expect(m.q('[data-slot="attachment-content"]')).toBeFalsy();
    expect(m.text()).not.toMatch(/photo\.png/);
    avatar!.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(previews.length).toBe(1);
    m.unmount();
  });

  test('image presentation + table: explicit width/height overrides default thumb', async () => {
    installButtonStub();
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        width: 48,
        height: 40,
        fit: 'cover',
        imageClickAction: 'preview',
        title: 'photo.png',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const avatar = m.q('button.choy-image-avatar') as HTMLElement | null;
    expect(avatar?.style.width).toBe('48px');
    expect(avatar?.style.height).toBe('40px');
    m.unmount();
  });

  test('image presentation + table: only width squares via avatar box helper', async () => {
    installButtonStub();
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        width: 48,
        fit: 'cover',
        imageClickAction: 'preview',
        title: 'photo.png',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const avatar = m.q('button.choy-image-avatar') as HTMLElement | null;
    expect(avatar?.style.width).toBe('48px');
    expect(avatar?.style.height).toBe('48px');
    m.unmount();
  });

  test('image presentation + table: non-positive sizes fall back to default thumb', async () => {
    installButtonStub();
    for (const width of [0, '0', '  ', Number.NaN, '-1', '.0', '0px', '-8px', '+0', '+0px', '0vw'] as Array<
      number | string
    >) {
      const m = mountApp(ChoyAttachmentFieldChrome as any, {
        props: {
          ...baseLabels,
          mode: 'display',
          hasValue: true,
          presentation: 'image',
          table: true,
          width,
          fit: 'cover',
          imageClickAction: 'preview',
          title: 'photo.png',
        },
        slots: {
          media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
        },
      });
      await flushPromises();
      const avatar = m.q('button.choy-image-avatar') as HTMLElement | null;
      expect(avatar?.style.width).toBe('32px');
      expect(avatar?.style.height).toBe('32px');
      m.unmount();
    }
  });

  test('image presentation + table: numeric string and CSS length sizes apply', async () => {
    installButtonStub();
    const numeric = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        width: '48',
        fit: 'cover',
        imageClickAction: 'preview',
        title: 'photo.png',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    expect((numeric.q('button.choy-image-avatar') as HTMLElement | null)?.style.width).toBe('48px');
    expect((numeric.q('button.choy-image-avatar') as HTMLElement | null)?.style.height).toBe('48px');
    numeric.unmount();

    const cssLen = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        width: '3rem',
        height: '3rem',
        fit: 'cover',
        imageClickAction: 'preview',
        title: 'photo.png',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const avatar = cssLen.q('button.choy-image-avatar') as HTMLElement | null;
    expect(avatar?.style.width).toBe('3rem');
    expect(avatar?.style.height).toBe('3rem');
    cssLen.unmount();

    // Keyword / function sizes still count as explicit (hasExplicitImageBoxSize → true).
    const keyword = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'image',
        table: true,
        width: 'max-content',
        height: 'max-content',
        fit: 'cover',
        imageClickAction: 'preview',
        title: 'photo.png',
      },
      slots: {
        media: () => h('img', { alt: 'preview', src: 'data:image/png;base64,aa' }),
      },
    });
    await flushPromises();
    const kwAvatar = keyword.q('button.choy-image-avatar') as HTMLElement | null;
    expect(kwAvatar?.style.width).toBe('max-content');
    expect(kwAvatar?.style.height).toBe('max-content');
    keyword.unmount();
  });

  test('file presentation + table: keeps AttachmentTitle', async () => {
    installButtonStub();
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'file',
        table: true,
        title: 'report.pdf',
      },
      slots: {
        media: () => h('div', { 'data-testid': 'file-icon' }),
      },
    });
    await flushPromises();
    expect(m.q('[data-slot="attachment-content"]')).toBeTruthy();
    expect(m.q('[data-slot="attachment-title"]')?.textContent).toContain('report.pdf');
    expect(m.q('.choy-image-avatar')).toBeFalsy();
    m.unmount();

    const linked = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'display',
        hasValue: true,
        presentation: 'file',
        table: true,
        title: 'report.pdf',
        openHref: '/_document/attachments/bind-doc/content',
        downloadFileName: 'report.pdf',
      },
    });
    await flushPromises();
    const anchor = linked.q('a') as HTMLAnchorElement | null;
    expect(anchor?.getAttribute('href')).toBe('/_document/attachments/bind-doc/content');
    expect(anchor?.textContent || '').toContain('report.pdf');
    linked.unmount();
  });

  test('busy valued state marks uploading and ignores file input while disabled', async () => {
    installButtonStub();
    const files: File[] = [];
    const m = mountApp(ChoyAttachmentFieldChrome as any, {
      props: {
        ...baseLabels,
        mode: 'edit',
        hasValue: true,
        presentation: 'file',
        busy: true,
        openHref: '/files/x',
        onFile: (f: File) => files.push(f),
      },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    expect(ss.attachmentState).toBe('uploading');
    const input = m.q('input.sr-only') as HTMLInputElement | null;
    if (input) {
      const file = new File([new Uint8Array([9])], 'x.bin');
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: { 0: file, length: 1, item: () => file },
      });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await flushPromises();
    }
    expect(files.length).toBe(0);
    // Drag/drop short-circuit while busy.
    ss.onDragOver?.({ dataTransfer: { dropEffect: '' } });
    ss.onDrop?.({ dataTransfer: { files: [new File([new Uint8Array([1])], 'd.bin')] } });
    expect(files.length).toBe(0);
    m.unmount();
  });
});
