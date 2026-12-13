import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function ModalDialog({ labelledBy, describedBy, onDismiss, children }: {
  labelledBy: string; describedBy: string; onDismiss(): void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const outsidePointer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    element.querySelector<HTMLElement>('[data-modal-initial-focus]')?.focus();
    return () => {
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected && !element.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className="modal-backdrop" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-modal="true" tabIndex={-1}
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onKeyDown={event => {
      if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
      const element = event.currentTarget;
      const fields = [...element.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')]
        .filter(field => field.tabIndex >= 0 && !field.matches(':disabled') && !field.closest('[hidden], [inert]') && field.getClientRects().length > 0);
      const first = fields[0]; const last = fields[fields.length - 1]; const active = document.activeElement;
      if (!first) { event.preventDefault(); element.focus(); }
      else if (active === element || !element.contains(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    }}
    onPointerDown={event => {
      outsidePointer.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget ? event.pointerId : undefined;
    }}
    onPointerUp={event => {
      const dismiss = outsidePointer.current === event.pointerId && event.target === event.currentTarget;
      outsidePointer.current = undefined;
      if (dismiss) onDismiss();
    }}
    onPointerCancel={() => { outsidePointer.current = undefined; }}
  >{children}</dialog>;
}
