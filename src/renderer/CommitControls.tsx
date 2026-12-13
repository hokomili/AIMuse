import { useEffect, useRef, useState, type ComponentProps } from 'react';

type TextProps = Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown' | 'type'> & {
  value: string;
  resetKey?: number;
  onCommit(value: string): void;
};

export function CommitTextInput({ value, onCommit, resetKey, ...props }: TextProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) {
      draftRef.current = value;
      // A committed engine snapshot is an external value for this draft field.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft(value);
    }
  }, [value, resetKey]);

  const reset = () => {
    draftRef.current = value;
    setDraft(value);
  };
  const commit = () => {
    const next = draftRef.current;
    if (next !== value) onCommit(next);
  };

  return <input {...props} value={draft} onFocus={(event) => { editing.current = true; props.onFocus?.(event); }} onChange={(event) => { draftRef.current = event.target.value; setDraft(event.target.value); }} onBlur={() => { editing.current = false; commit(); }} onKeyDown={(event) => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') { reset(); event.currentTarget.blur(); }
  }} />;
}

type NumberProps = Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown' | 'type'> & {
  value: number;
  integer?: boolean;
  resetKey?: number;
  commitUnchanged?: boolean;
  rejectInvalidDraft?: boolean;
  onInvalidDraft?(): void;
  onCommit(value: number): void;
};

export function CommitNumberInput({ value, onCommit, min, max, integer = false, resetKey, commitUnchanged = false, rejectInvalidDraft = false, onInvalidDraft, ...props }: NumberProps) {
  const [draft, setDraft] = useState(String(value));
  const draftRef = useRef(String(value));
  const editing = useRef(false);
  const edited = useRef(false);
  useEffect(() => {
    if (!editing.current) {
      draftRef.current = String(value);
      // A committed engine snapshot is an external value for this draft field.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft(String(value));
    }
  }, [value, resetKey]);

  const reset = () => {
    edited.current = false;
    draftRef.current = String(value);
    setDraft(String(value));
  };
  const commit = () => {
    const wasEdited = edited.current; edited.current = false;
    const parsed = Number(draftRef.current);
    const minimum = typeof min === 'number' ? min : -Infinity;
    const maximum = typeof max === 'number' ? max : Infinity;
    if (rejectInvalidDraft && (!draftRef.current.trim() || !Number.isFinite(parsed) || (integer && !Number.isInteger(parsed)) || parsed < minimum || parsed > maximum)) { reset(); onInvalidDraft?.(); return; }
    if (!Number.isFinite(parsed)) { reset(); return; }
    const next = Math.max(minimum, Math.min(maximum, integer ? Math.round(parsed) : parsed));
    draftRef.current = String(next);
    setDraft(String(next));
    if (next !== value || (commitUnchanged && wasEdited)) onCommit(next);
  };

  return <input {...props} type="number" min={min} max={max} value={draft} onFocus={(event) => { editing.current = true; edited.current = false; props.onFocus?.(event); }} onChange={(event) => { edited.current = true; draftRef.current = event.target.value; setDraft(event.target.value); }} onBlur={() => { editing.current = false; commit(); }} onKeyDown={(event) => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') { reset(); event.currentTarget.blur(); }
  }} />;
}

type RangeProps = Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyUp' | 'onPointerDown' | 'onPointerUp' | 'type'> & {
  value: number;
  resetKey?: number;
  formatValue?(value: number): string;
  onCommit(value: number): void;
  onPointerDown?: ComponentProps<'input'>['onPointerDown'];
};

export function CommitRange({ value, onCommit, resetKey, formatValue, ...props }: RangeProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const dragging = useRef(false);
  const pointer = useRef<number | undefined>(undefined);
  const keyboard = useRef(false);
  const cancelled = useRef(false);
  useEffect(() => {
    if (!dragging.current && !keyboard.current) {
      draftRef.current = value;
      // A committed engine snapshot is an external value for this draft field.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft(value);
    }
  }, [value, resetKey]);

  useEffect(() => {
    const blur = () => {
      if (!dragging.current && !keyboard.current) return;
      dragging.current = false; keyboard.current = false; pointer.current = undefined; cancelled.current = true;
      draftRef.current = value; setDraft(value);
    };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [value]);

  const commit = () => {
    if (draftRef.current !== value) onCommit(draftRef.current);
  };
  const cancel = () => {
    dragging.current = false; keyboard.current = false; pointer.current = undefined; cancelled.current = true;
    draftRef.current = value; setDraft(value);
  };
  const adjustment = (key: string) => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);

  return <input {...props} type="range" value={draft} aria-valuetext={formatValue?.(draft) ?? props['aria-valuetext']}
    onChange={event => { if (cancelled.current) return; const next = Number(event.target.value); draftRef.current = next; setDraft(next); }}
    onPointerDown={event => { if (event.button !== 0) return; if (keyboard.current) { event.preventDefault(); return; } cancelled.current = false; dragging.current = true; pointer.current = event.pointerId; props.onPointerDown?.(event); }}
    onPointerUp={event => { if (pointer.current !== event.pointerId) { if (cancelled.current) { draftRef.current = value; setDraft(value); } return; } dragging.current = false; pointer.current = undefined; commit(); }}
    onPointerCancel={event => { if (pointer.current === event.pointerId) cancel(); props.onPointerCancel?.(event); }}
    onLostPointerCapture={event => { if (pointer.current === event.pointerId) cancel(); props.onLostPointerCapture?.(event); }}
    onKeyDown={event => { if (event.key === 'Escape' && (dragging.current || keyboard.current)) { event.preventDefault(); event.stopPropagation(); cancel(); return; } if (adjustment(event.key) && dragging.current) { event.preventDefault(); return; } if (adjustment(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) { cancelled.current = false; keyboard.current = true; } props.onKeyDown?.(event); }}
    onKeyUp={event => { if (!keyboard.current || !adjustment(event.key) || cancelled.current) return; keyboard.current = false; commit(); }}
    onBlur={() => { dragging.current = false; keyboard.current = false; pointer.current = undefined; if (!cancelled.current) commit(); }} />;
}
