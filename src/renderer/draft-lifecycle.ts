import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { VariantReview } from './variant-review';

interface ReviewedDraft {
  review: VariantReview;
  projectName: string;
  variantName: string;
}

export function reviewChanged(before: ReviewedDraft, after: ReviewedDraft) {
  return JSON.stringify(before.review.expectedProject) !== JSON.stringify(after.review.expectedProject)
    || JSON.stringify(before.review.expectedVariant) !== JSON.stringify(after.review.expectedVariant)
    || JSON.stringify(before.review.comparison.comparisonCapture) !== JSON.stringify(after.review.comparison.comparisonCapture)
    || before.projectName !== after.projectName || before.variantName !== after.variantName;
}

type WithContext = ReviewedDraft & { context: unknown };
export function originalsChanged(before: WithContext | undefined, after: WithContext | undefined) {
  return Boolean(before && after && (JSON.stringify(before.context) !== JSON.stringify(after.context) || reviewChanged(before, after)));
}

// Summary focus and field focus belong to the same disclosure. Register the
// current cancel action only for editors that own Escape while drafting.
type Cancel = (() => void) | undefined;
export const DraftCancel = createContext<RefObject<Cancel> | null>(null);
export function useDraftCancel(cancel: Cancel) {
  const slotRef = useContext(DraftCancel);
  useLayoutEffect(() => {
    if (!slotRef) return;
    slotRef.current = cancel;
    return () => { slotRef.current = undefined; };
  }, [slotRef, cancel]);
}

// A draft is consumed before dispatch. An unconfirmed write cannot be
// replayed, and settlement belongs only to the original keyed editor.
export function useDraftSubmission() {
  const pending = useRef(false), mounted = useRef(true);
  const [message, setMessage] = useState(''), [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function submit(send: () => Promise<void>, consume: () => void, unconfirmed: string) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    consume();
    setMessage('');
    try { await send(); }
    catch { if (mounted.current) setMessage(unconfirmed); }
    finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return { pending, mounted, saving, message, setMessage, submit };
}

// Capture functions take the observed owner followed by one to three
// selection keys. A missing or incompatible selection cannot start an edit.
// Keep keys as individual dependencies so typing does not reparse a project.
type CaptureArgs = [unknown, unknown, unknown, unknown, unknown?, unknown?];

export function useDraftCapture<T, A extends CaptureArgs>(capture: (...args: A) => T, ...args: A) {
  const [review, project, variant, first, second, third] = args;
  const arity = args.length;
  return useMemo(() => {
    const input: CaptureArgs = [review, project, variant, first];
    if (arity >= 5) input.push(second);
    if (arity === 6) input.push(third);
    try { return capture(...input as A); }
    catch { return undefined; }
  }, [capture, arity, review, project, variant, first, second, third]);
}
