import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton } from './Button';
import { cn } from './cn';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Render as a right-hand sheet instead of a centered dialog. */
  sheet?: boolean;
  /** Disable Esc/backdrop dismissal while a financial request is in flight. */
  dismissible?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
};

let openCount = 0;

export function Dialog({ open, onClose, title, description, children, footer, wide, sheet, dismissible = true, initialFocusRef }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    openCount += 1;
    document.body.style.overflow = 'hidden';
    const node = ref.current;
    const target = initialFocusRef?.current ?? node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE) ?? node;
    target?.focus();
    return () => {
      openCount -= 1;
      if (openCount === 0) document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [open, initialFocusRef]);

  if (!open) return null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && dismissible) { event.stopPropagation(); onCloseRef.current(); return; }
    if (event.key !== 'Tab' || !ref.current) return;
    const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (items.length === 0) { event.preventDefault(); return; }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  return createPortal(
    <div className={cn('sf-backdrop', sheet && 'sf-sheet-backdrop')} onMouseDown={(e) => { if (e.target === e.currentTarget && dismissible) onClose(); }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn('sf-dialog', wide && 'sf-dialog-wide', sheet && 'sf-sheet')}
        onKeyDown={onKeyDown}
      >
        <div className="sf-dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descId}>{description}</p> : null}
          </div>
          {dismissible ? <IconButton label="Close dialog" onClick={onClose}><X size={20} /></IconButton> : null}
        </div>
        <div className="sf-dialog-body">{children}</div>
        {footer ? <div className="sf-dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmation dialog helper for destructive or irreversible actions. */
export function ConfirmDialog({ open, title, message, confirmLabel, tone = 'danger', busy, onConfirm, onCancel }: {
  open: boolean; title: string; message: ReactNode; confirmLabel: string; tone?: 'danger' | 'primary'; busy?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title} dismissible={!busy}
      footer={<>
        <button type="button" className="sf-btn sf-btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" data-autofocus className={cn('sf-btn', tone === 'danger' ? 'sf-btn-danger' : 'sf-btn-primary')} onClick={onConfirm} disabled={busy}>{confirmLabel}</button>
      </>}>
      <p>{message}</p>
    </Dialog>
  );
}
