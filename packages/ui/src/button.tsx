import type { ComponentProps } from 'react';
import { cx } from './cx.js';

const variants = {
  // Teal with lime text: the main action.
  primary: 'bg-primary text-accent hover:bg-primary-hover',
  // Lime with teal text: for calls to action on dark or coloured backgrounds.
  accent: 'bg-accent text-primary hover:bg-accent-hover',
  secondary:
    'border border-border bg-surface text-text hover:border-primary hover:text-primary',
  ghost: 'text-text hover:bg-surface-muted',
  danger:
    'border border-danger/40 bg-danger-soft text-danger hover:border-danger',
} as const;

const sizes = {
  sm: 'min-h-9 px-3 text-sm',
  md: 'min-h-11 px-4 text-sm',
  lg: 'min-h-12 px-6 text-base',
} as const;

export type ButtonProps = ComponentProps<'button'> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
};

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        'disabled:cursor-not-allowed disabled:opacity-50',
        sizes[size],
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
