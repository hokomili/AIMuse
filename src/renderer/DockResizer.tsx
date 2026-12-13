import { useCallback, useEffect, useRef } from 'react';

const minimum = 180; const maximum = 520;
const clamp = (height: number) => Math.max(minimum, Math.min(maximum, height));

export function DockResizer({ height, onHeight, controls }: { height: number; onHeight(height: number): void; controls: string }) {
  const gesture = useRef<{ pointerId: number; startY: number; height: number; target: HTMLDivElement } | undefined>(undefined);
  const finish = useCallback((cancelled = false) => {
    const start = gesture.current;
    if (!start) return;
    gesture.current = undefined;
    if (start.target.hasPointerCapture(start.pointerId)) start.target.releasePointerCapture(start.pointerId);
    if (cancelled) onHeight(start.height);
  }, [onHeight]);
  useEffect(() => {
    const blur = () => finish(true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('blur', blur); finish(); };
  }, [finish]);
  return <><div className="dock-resizer" role="separator" aria-orientation="horizontal" aria-label="Resize editor dock" aria-controls={controls}
    aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={height} aria-valuetext={height + ' pixels'}
    aria-describedby={controls + '-resize-help'} tabIndex={0} title="Drag or use Up/Down arrows to resize the editor"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || gesture.current) return;
      event.preventDefault(); event.stopPropagation(); event.currentTarget.focus();
      gesture.current = { pointerId: event.pointerId, startY: event.clientY, height, target: event.currentTarget };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const start = gesture.current;
      if (start?.pointerId === event.pointerId) onHeight(clamp(start.height + start.startY - event.clientY));
    }}
    onPointerUp={event => { if (gesture.current?.pointerId === event.pointerId) finish(); }}
    onPointerCancel={event => { if (gesture.current?.pointerId === event.pointerId) finish(true); }}
    onLostPointerCapture={event => { if (gesture.current?.pointerId === event.pointerId) finish(true); }}
    onBlur={() => finish(true)}
    onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
      if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); finish(true); return; }
      if (gesture.current || !['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const step = event.shiftKey ? 4 : 20;
      const next = event.key === 'Home' ? minimum : event.key === 'End' ? maximum
        : height + (event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : event.key === 'PageUp' ? 80 : -80);
      onHeight(clamp(next));
    }} /><span className="visually-hidden" id={controls + '-resize-help'}>Up and Down arrows resize the editor. Shift makes a smaller adjustment. Home and End select the minimum and maximum. Escape cancels a drag.</span></>;
}
