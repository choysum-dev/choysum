// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { VariantProps } from '../../../../lib/cva';
import { cva } from '../../../../lib/cva';

export { default as Button } from './Button.vue';

/**
 * Shared Button class recipe for L2 composers (AlertDialog, Calendar, Pagination).
 * Heights bind to h-control* (Dense Admin density ruler).
 */
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium appearance-none border-0 outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-current",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        // Callers must wrap with cn(...) so border wins over base border-0.
        outline: 'border border-input bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground',
        // Neutral cage + brand hover (Form statusbar domain CTAs; keep outline for dialog Cancel).
        'outline-brand':
          'border border-input bg-background text-foreground shadow-xs hover:bg-primary/10 hover:text-primary',
        ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground',
        destructive: 'bg-destructive text-primary-foreground hover:bg-destructive/90',
        // Branded outline for primary CTAs that stay outline.
        'outline-primary':
          'border border-primary bg-background text-primary shadow-xs hover:bg-primary/10 hover:text-primary',
        'outline-destructive':
          'border border-destructive/40 bg-background text-destructive shadow-xs hover:bg-destructive/10 hover:text-destructive',
        // Action Bar accents: text-only at rest (match soft-primary / soft-destructive).
        'soft-primary': 'text-primary hover:bg-primary/10 hover:text-primary',
        'soft-destructive':
          'text-destructive hover:bg-destructive/10 hover:text-destructive',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-control px-4 py-2',
        sm: 'h-control-sm rounded-md px-3 text-xs',
        lg: 'h-control-lg rounded-md px-6',
        icon: 'size-control',
        xs: 'h-control-sm gap-1 rounded-md px-2 text-xs',
        'icon-xs': 'size-control rounded-md',
        'icon-sm': 'size-control',
        'icon-lg': 'size-control',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;
