import { useId, type ComponentProps } from 'react';
import { cx } from './cx.js';

export type TextFieldProps = ComponentProps<'input'> & {
  label: string;
  hint?: string;
  error?: string;
};

export function TextField({
  label,
  hint,
  error,
  id,
  className,
  ...props
}: TextFieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="flex flex-col gap-1.5 text-start">
      <label htmlFor={inputId} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={cx(
          'min-h-11 rounded-xl border bg-surface px-3.5 text-base placeholder:text-muted/70',
          'focus-visible:outline-2 focus-visible:outline-primary',
          error ? 'border-danger' : 'border-border hover:border-muted',
          className,
        )}
        {...props}
      />
      {message ? (
        <p
          id={messageId}
          className={cx('text-sm', error ? 'text-danger' : 'text-muted')}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
