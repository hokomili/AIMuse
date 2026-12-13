import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { optional } from './variant-draft-values';
import type { VariantReview } from './variant-review';
import { captureSfxDeliverableDraft, sfxDeliverableDraftContext, sfxDeliverableEditRequest, type SfxDeliverableDraftAction, type SfxDeliverableDraftCapture } from './variant-sfx-deliverable-drafts';

// One shared editor for the single-property edits of a recorded variant SFX deliverable. Each SfxDeliverableEditor in
// variant-sfx-deliverable-editors.tsx replaces one copied component; the markup, checks and messages are unchanged.

type Deliverable = HumanVariantSfxDeliverableOriginal;
/** The draft as each copied editor kept it: the capture, and the typed value under that editor's own field name. */
export interface SfxDraft { capture: SfxDeliverableDraftCapture; [field: string]: any }
type Parsed = { success: true; data: any } | { success: false };
/** What an editor's scope rows and input see. */
export interface SfxDraftView {
  draft: SfxDraft; proposed: Parsed | undefined; busy: boolean; validValue: boolean; unchanged: boolean;
  /** Editing is unavailable for this deliverable (a seamless loop's tail, loop frames without complete bounds). */
  blocked: boolean;
  /** The captured deliverable can be parsed against at all. */
  bounded: boolean;
  /** The limit shown to the person and applied to the schema, when the editor has one. */
  bound: number | undefined;
  field: RefObject<any>; setDraft: Dispatch<SetStateAction<SfxDraft | undefined>>; setMessage(message: string): void;
}
type Wording = 'summary' | 'choice' | 'unconfirmed' | 'changedMessage' | 'stale' | 'unavailableMessage';
export interface SfxDeliverableEditor {
  action: SfxDeliverableDraftAction;
  /** Names the property in the headings, buttons, labels and messages. */
  noun: string;
  /** Wording that does not follow from the noun. */
  wording?: Partial<Record<Wording, string>>;
  help: string;
  reloadHelp: string;
  /** The draft field holding the typed value. */
  field: string;
  /** What a new draft starts from; Reload keeps the typed value. */
  initial(deliverable: Deliverable): string | boolean;
  /** The value is typed as text and read with Number, a blank draft reading as NaN. */
  numeric?: boolean;
  schema(bound: number | undefined): { safeParse(value: unknown): Parsed };
  bound?(deliverable: Deliverable): number;
  parsable?(deliverable: Deliverable): boolean;
  /** The captured value a proposal must differ from, compared as JSON when json is set. */
  original(deliverable: Deliverable): unknown;
  json?: boolean;
  blocked?(deliverable: Deliverable): boolean;
  blockedStatus?: ReactNode;
  scope(view: SfxDraftView): ReactNode;
  input(view: SfxDraftView): ReactNode;
}
function wordingOf(editor: SfxDeliverableEditor) {
  const noun = editor.noun;
  return {
    title: `Variant SFX deliverable ${noun} edit proposal draft`, summary: `Change variant SFX deliverable ${noun}`, choice: `Compared variant SFX deliverable for ${noun} editing`,
    begin: `Begin variant SFX deliverable ${noun} edit draft`, reload: `Reload compared variant SFX deliverable ${noun} edit`, scope: `Variant SFX deliverable ${noun} edit draft scope`,
    frames: `Captured SFX deliverable ${noun} edit proposal frames`, content: `Captured variant SFX deliverable ${noun} edit content`, availability: `Captured SFX deliverable ${noun} edit availability`,
    save: `Save variant SFX deliverable ${noun} proposal`, cancel: `Cancel variant SFX deliverable ${noun} edit draft`, feedback: `SFX deliverable ${noun} edit draft feedback`,
    unconfirmed: `Variant SFX deliverable ${noun} edit was not confirmed. Compare again before drafting another proposal.`,
    changedMessage: `The compared SFX deliverable originals or comparison changed. Reload the originals before changing the ${noun} of this deliverable.`,
    stale: `Compare this active variant again and reload its complete SFX deliverable originals before changing its ${noun}.`,
    unavailableMessage: `This comparison cannot recapture the complete SFX deliverable originals. Compare again before changing the ${noun} of this deliverable.`,
    ...editor.wording,
  };
}
/** The tags of a recorded deliverable, or No tags. */
export function TagList({ tags, label }: { tags: string[]; label: string }) {
  return tags.length ? <ol aria-label={label} style={{ margin: 0, paddingLeft: '1.5em', whiteSpace: 'pre-wrap' }}>{tags.map((tag, index) => <li key={index}>{tag === '' ? 'Empty' : tag}</li>)}</ol> : <span aria-label={label}>No tags</span>;
}
function DeliverableOriginals({ row, position }: { row: HumanVariantSfxDeliverableOriginal; position: number }) {
  return <details className="variants-text-detail"><summary>Deliverable {position} · {row.name} · {row.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured SFX deliverable originals ' + position}>
      <div><dt>Name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{row.name}</dd></div><div><dt>ID</dt><dd>{row.id}</dd></div><div><dt>Revision</dt><dd>{row.revision}</dd></div>
      <div><dt>Created</dt><dd>{row.createdAt}</dd></div><div><dt>Creator</dt><dd>{row.createdBy}</dd></div><div><dt>Updated</dt><dd>{row.updatedAt}</dd></div><div><dt>Editor</dt><dd>{row.updatedBy}</dd></div>
      <div><dt>Start tick</dt><dd>{row.startTick}</dd></div><div><dt>End tick</dt><dd>{row.endTick}</dd></div><div><dt>Variation count</dt><dd>{row.variantCount}</dd></div>
      <div><dt>Seamless loop</dt><dd>{row.seamlessLoop ? 'On' : 'Off'}</dd></div><div><dt>Loop start sample</dt><dd>{optional(row.loopStartSample)}</dd></div><div><dt>Loop end sample</dt><dd>{optional(row.loopEndSample)}</dd></div>
      <div><dt>Tail milliseconds</dt><dd>{row.tailMilliseconds}</dd></div><div><dt>Target LUFS</dt><dd>{row.targetLufs}</dd></div>
      <div><dt>Variation seed</dt><dd>{row.variation.seed}</dd></div><div><dt>Pitch range semitones</dt><dd>{row.variation.pitchRangeSemitones}</dd></div><div><dt>Gain range dB</dt><dd>{row.variation.gainRangeDb}</dd></div><div><dt>Timing range milliseconds</dt><dd>{row.variation.timingRangeMilliseconds}</dd></div>
      <div><dt>Naming template</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{row.namingTemplate}</dd></div><div><dt>Export format</dt><dd>{row.exportFormat}</dd></div>
    </dl><dl className="variants-meter-scope" aria-label={'Captured SFX deliverable tags ' + position}>
      {row.tags.length ? row.tags.map((tag, index) => <div key={index}><dt>Tag {index + 1}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{tag === '' ? 'Empty' : tag}</dd></div>) : <div><dt>Tags</dt><dd>Empty</dd></div>}
    </dl>
  </details>;
}
/** Edits one property of one recorded variant SFX deliverable, as described by an SfxDeliverableEditor. */
export function SfxDeliverableDraft(props: Parameters<typeof Fields>[0]) {
  const text = wordingOf(props.editor);
  return <DraftPanel label={text.title} summary={text.summary}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: SfxDeliverableEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: HumanVariantRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<SfxDraft>(), [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLElement>(null);
  const text = wordingOf(editor);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: sfxDeliverableDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.deliverables ?? [];
  const choice = draft?.capture.deliverable.id ?? (options.some(row => row.id === selectedId) ? selectedId : '');
  const fresh = useDraftCapture(captureSfxDeliverableDraft, review, project, variant, choice);
  const captured = draft?.capture.deliverable, typed = draft?.[editor.field];
  const blocked = Boolean(editor.blocked && ((fresh && editor.blocked(fresh.deliverable)) || (captured && editor.blocked(captured))));
  const bounded = Boolean(captured && (!editor.parsable || editor.parsable(captured))), bound = captured && editor.bound ? editor.bound(captured) : undefined;
  const numeric = editor.numeric ? (draft && typed.trim() !== '' ? Number(typed) : NaN) : typed;
  const proposed = draft && bounded ? editor.schema(bound).safeParse(numeric) : undefined;
  const validValue = proposed?.success === true, unchanged = Boolean(draft && proposed?.success && (editor.json
    ? JSON.stringify(proposed.data) === JSON.stringify(editor.original(draft.capture.deliverable)) : proposed.data === editor.original(draft.capture.deliverable)));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missing = unavailable && available.supported && !available.context?.deliverables.some(row => row.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.deliverable.id); setDraft(previous => ({ capture: fresh, [editor.field]: previous ? previous[editor.field] : editor.initial(fresh.deliverable) })); setMessage('');
    field.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || blocked || unchanged || !validValue) return;
    if (changed) { setMessage(text.changedMessage); return; }
    let request: HumanVariantRequest;
    try { request = sfxDeliverableEditRequest(editor.action, draft.capture, project, variant, numeric); }
    catch { setMessage(text.stale); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      text.unconfirmed);
  };
  const view: SfxDraftView | undefined = draft && { draft, proposed, busy, validValue, unchanged, blocked, bounded, bound, field, setDraft, setMessage };
  return <>
    <small>{editor.help}</small>
    <label>{text.choice}<select aria-label={text.choice} value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded SFX deliverable.' : available.supported ? 'Compared variant has no recorded SFX deliverables.' : 'Compare to obtain complete recorded SFX deliverable originals.'}</option>
      {options.map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>{text.begin}</button> : <button type="button" disabled={busy || !fresh} onClick={load}>{text.reload}</button>}
      <small>{editor.reloadHelp}</small>
    </div>
    {blocked && editor.blockedStatus}
    {draft && <>
      <dl className="variants-meter-scope" aria-label={text.scope}>
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded deliverable</dt><dd>{draft.capture.deliverable.id}</dd><dd>Revision {draft.capture.deliverable.revision}</dd></div>
        {editor.scope(view!)}
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label={text.frames}>
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured SFX deliverable originals · {draft.capture.context.deliverables.length} deliverables</summary><div aria-label={text.content}>{draft.capture.context.deliverables.map((row, index) => <DeliverableOriginals key={row.id} row={row} position={index + 1} />)}</div></details>
      {editor.input(view!)}
      {unavailable && <small role="status" aria-label={text.availability}>{missing ? 'The captured recorded deliverable is absent from this comparison. Cancel to choose another deliverable.' : text.unavailableMessage}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || blocked || unchanged || !validValue} onClick={() => { void save(); }}>{text.save}</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>{text.cancel}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={text.feedback} aria-live="polite">{message}</p>}
  </>;
}
