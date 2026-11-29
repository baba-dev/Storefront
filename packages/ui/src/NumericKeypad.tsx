import { Delete } from 'lucide-react';

/** Applies a keypad key to a digit string. Pure so it is trivially testable. */
export function applyKey(current: string, key: string, maxLength = 9): string {
  if (key === 'back') return current.slice(0, -1);
  if (key === 'clear') return '';
  if (!/^\d+$/.test(key)) return current;
  const next = (current + key).replace(/^0+(?=\d)/, '');
  return next.length > maxLength ? current : next;
}

/** Touch keypad. The value is a string of digits (e.g. minor units, or a quantity). */
export function NumericKeypad({ value, onChange, maxLength = 9 }: {
  value: string; onChange: (next: string) => void; maxLength?: number;
}) {
  const press = (key: string) => onChange(applyKey(value, key, maxLength));
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="sf-keypad" role="group" aria-label="Numeric keypad">
      {keys.map((k) => <button key={k} type="button" className="sf-key" onClick={() => press(k)}>{k}</button>)}
      <button type="button" className="sf-key sf-key-util" onClick={() => press('clear')}>Clear</button>
      <button type="button" className="sf-key" onClick={() => press('0')}>0</button>
      <button type="button" className="sf-key sf-key-util" aria-label="Backspace" onClick={() => press('back')}><Delete size={20} aria-hidden /></button>
    </div>
  );
}
