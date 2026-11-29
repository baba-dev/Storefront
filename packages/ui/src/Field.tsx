import {
  cloneElement, forwardRef, isValidElement, useId,
  type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { cn } from './cn';

type ControlProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean; required?: boolean };

/** Wires label, hint and error text to a single control for screen readers. */
export function Field({ label, hint, error, required, children, className }: {
  label: string; hint?: ReactNode; error?: string | null; required?: boolean;
  children: ReactElement<ControlProps>; className?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('sf-field', className)}>
      <label className="sf-label" htmlFor={id}>{label}{required ? <span aria-hidden="true"> *</span> : null}</label>
      {isValidElement(children) ? cloneElement(children, { id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined, required }) : children}
      {hint ? <span id={hintId} className="sf-hint">{hint}</span> : null}
      {error ? <span id={errorId} className="sf-error-text" role="alert">{error}</span> : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn('sf-input', className)} {...rest} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn('sf-textarea', className)} {...rest} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...rest }, ref) {
  return <select ref={ref} className={cn('sf-select', className)} {...rest} />;
});

export function Checkbox({ label, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return <label className="sf-check"><input type="checkbox" {...rest} /><span>{label}</span></label>;
}
export function Switch({ label, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> & { label: ReactNode }) {
  return (
    <label className="sf-switch">
      <input type="checkbox" role="switch" {...rest} />
      <span className="sf-switch-track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

export const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { icon: ReactNode; shortcut?: string }>(function SearchInput({ icon, shortcut, className, ...rest }, ref) {
  return (
    <div className={cn('sf-input-wrap', className)}>
      {icon}
      <input ref={ref} type="search" className="sf-input" {...rest} />
      {shortcut ? <kbd aria-hidden="true">{shortcut}</kbd> : null}
    </div>
  );
});
