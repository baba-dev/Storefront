import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

type FieldProps = {
  id: string; label: string; error?: string; hint?: ReactNode; optional?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'>;

/** Label, input, hint and inline error wired together: the error and hint are announced as the input's description. */
export function Field({ id, label, error, hint, optional, className = '', ...input }: FieldProps) {
  const hintId = useId();
  const errorId = id + '-error';
  const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`shop-field${error ? ' has-error' : ''} ${className}`}>
      <label htmlFor={id}>{label}{optional && <span className="shop-field-opt"> (optional)</span>}</label>
      <input id={id} className="shop-field-input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} aria-required={!optional || undefined} {...input} />
      {hint && <p id={hintId} className="shop-field-hint">{hint}</p>}
      {error && <p id={errorId} className="shop-field-error">{error}</p>}
    </div>
  );
}

type Choice<T extends string> = { value: T; title: string; detail: string };
/** A radio group drawn as large tappable cards. Arrow keys move between options natively. */
export function ChoiceGroup<T extends string>({ legend, name, value, choices, onChange, error, id }: {
  legend: string; name: string; value: T | ''; choices: Choice<T>[]; onChange: (v: T) => void; error?: string; id: string;
}) {
  const errorId = id + '-error';
  return (
    <fieldset className="shop-fieldset" id={id} aria-describedby={error ? errorId : undefined}>
      <legend>{legend}</legend>
      <div className="shop-choices">
        {choices.map((c) => (
          <label key={c.value} className={`shop-choice${c.value === value ? ' is-selected' : ''}`}>
            <input type="radio" name={name} value={c.value} checked={c.value === value} onChange={() => onChange(c.value)} />
            <span className="shop-choice-title">{c.title}</span>
            <span className="shop-choice-detail">{c.detail}</span>
          </label>
        ))}
      </div>
      {error && <p id={errorId} className="shop-field-error">{error}</p>}
    </fieldset>
  );
}
