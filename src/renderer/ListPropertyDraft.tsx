import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { validVariantName, type VariantReview } from './variant-review';
import { LIST_PROPERTY_DRAFTS, listPropertyDraft, type ListPropertyAction } from './variant-list-property-drafts';
import { MARKER_KIND_LABELS } from './variant-draft-values';

const TEXT_LIMITS = { name: 200, color: 40, prompt: 10_000 } as const;
/** Free text: a name (1 to 200 characters, not only spaces), a color (up to 40) or a section prompt (up to 10,000, empty when unset). */
interface TextValue { kind: 'text'; rule: keyof typeof TEXT_LIMITS; label: string }
/** A number typed as text and parsed exactly. */
interface NumberValue {
  kind: 'number'; label: string; aria: string; inputMode: 'decimal' | 'numeric'; help: string;
  parse(text: string): number | undefined;
  display(value: number): string;
  /** The text a new draft starts from; by default the displayed compared value. */
  initial?(value: number | undefined): string;
}
interface ChoiceOption { key: string; label: string; value: string | boolean }
/** One choice from a fixed list. */
interface ChoiceValue {
  kind: 'choice'; label: string; help: string; options: readonly ChoiceOption[];
  /** How the scope shows the compared value; by default its option label. */
  show?(value: string | boolean): ReactNode;
}
type PairDraft = Record<string, string>;
/** A value spanning several request keys, typed into fields the entry lays out itself. */
interface PairValue {
  kind: 'pair';
  /** Whether Begin also selects the first field's text. */
  selects: boolean;
  initial(row: Row): PairDraft;
  /** The value to send when the fields are valid, before the unchanged check. */
  parse(draft: PairDraft): Record<string, unknown> | undefined;
  unchanged(value: Record<string, any>, row: Row): boolean;
  input(props: { field: RefObject<any>; draft: PairDraft; busy: boolean; set(next: PairDraft): void }): ReactNode;
}

/** One property of one compared variant track, clip, section or marker that a person can propose a new value for. */
export interface ListPropertyEditor {
  action: ListPropertyAction;
  /** Names the property in every heading, button and status, e.g. "clip gain". */
  noun: string;
  help: string;
  /** Label of the picker, and the picker's texts when it has nothing to offer. */
  choice: string;
  noChoices: string;
  incomplete: string;
  reloadHelp: string;
  /** By default Reload keeps the typed value; sections and markers start it again from the reloaded original. */
  reload?: 'replace';
  /** Label of the scope row showing the compared value of a track or clip. Names show it in the identity row instead. */
  compared?: string;
  value: TextValue | NumberValue | ChoiceValue | PairValue;
}

type Row = Record<string, any>;
interface Draft { capture: Row; value: any }

/** The value to send when the draft is savable: valid, and different from the compared value. */
function proposal(spec: ListPropertyEditor['value'], value: any, row: Row, valueKey: string | undefined): { value: unknown } | undefined {
  if (spec.kind === 'pair') {
    const parsed = spec.parse(value);
    return !parsed || spec.unchanged(parsed, row) ? undefined : { value: parsed };
  }
  const original = row[valueKey!];
  if (spec.kind === 'text') {
    const text = value as string;
    const blocked = spec.rule === 'name' ? !validVariantName(text) || text === original || text.trim() === original : text.length > TEXT_LIMITS[spec.rule] || text === original;
    return blocked ? undefined : { value: text };
  }
  if (spec.kind === 'number') {
    const parsed = spec.parse(value as string);
    return parsed === undefined || parsed === original ? undefined : { value: parsed };
  }
  return value === original ? undefined : { value };
}

function initialValue(spec: ListPropertyEditor['value'], row: Row, valueKey: string | undefined): unknown {
  if (spec.kind === 'pair') return spec.initial(row);
  const original = row[valueKey!];
  if (spec.kind === 'number') return spec.initial ? spec.initial(original) : spec.display(original);
  if (spec.kind === 'text' && spec.rule === 'prompt') return original ?? '';
  return original;
}

/** Shows the compared value of a track or clip in the scope, after its label. */
function comparedValue(spec: ListPropertyEditor['value'], original: any): ReactNode {
  if (spec.kind === 'number') return spec.display(original);
  if (spec.kind === 'choice') return spec.show ? spec.show(original) : spec.options.find(option => option.value === original)?.label;
  return original;
}

/** Edits one property of one compared variant track, clip, section or marker, as described by a ListPropertyEditor. */
export function ListPropertyDraft(props: Parameters<typeof Fields>[0]) {
  const noun = props.editor.noun;
  return <DraftPanel label={`Variant ${noun} proposal draft`} summary={`Edit variant ${noun}`}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: ListPropertyEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: HumanVariantRequest): Promise<void>;
}) {
  const model = useMemo(() => listPropertyDraft(editor.action), [editor.action]);
  const { entity, field: list } = LIST_PROPERTY_DRAFTS[editor.action], valueKey = (LIST_PROPERTY_DRAFTS[editor.action] as { valueKey?: string }).valueKey;
  const idKey = entity + 'Id', expectedKey = 'expected' + entity[0].toUpperCase() + entity.slice(1);
  const spec = editor.value, noun = editor.noun;
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture, selectsText = spec.kind === 'number' || (spec.kind === 'pair' && spec.selects);
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); if (selectsText) (field.current as HTMLInputElement | null)?.select(); } }, [focusCapture, selectsText]);
  const available = useMemo(() => {
    try { return { rows: model.options(review, project, variant) as Row[], supported: true }; }
    catch { return { rows: [] as Row[], supported: false }; }
  }, [model, review, project, variant]);
  const options: Row[] = draft?.capture.review.comparison[list] ?? available.rows;
  const choice: string = draft?.capture[expectedKey][idKey] ?? (available.rows.some(row => row[idKey] === selectedId) ? selectedId : available.rows[0]?.[idKey] ?? '');
  const fresh = useMemo(() => { try { return model.capture(review, project, variant, choice) as Row; } catch { return undefined; } }, [model, review, project, variant, choice]);
  const busy = disabled || saving;
  const proposed = draft ? proposal(spec, draft.value, draft.capture[entity], valueKey) : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    const initial = initialValue(spec, fresh[entity], valueKey);
    setSelectedId(fresh[expectedKey][idKey]); setDraft({ capture: fresh, value: editor.reload === 'replace' ? initial : draft?.value ?? initial }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !proposed) return;
    let request: HumanVariantRequest;
    try { request = model.request(draft.capture as never, project, variant, proposed.value as never); }
    catch { setMessage(`Compare this active variant again and reload the compared ${entity} before saving. Your draft is still here.`); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  const row = draft?.capture[entity], expected = draft?.capture[expectedKey];
  return <>
    <small>{editor.help}</small>
    <label>{editor.choice}<select aria-label={editor.choice} value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? editor.noChoices : editor.incomplete}</option>}
      {options.map((option, index) => entity === 'clip'
        ? <option key={option.clipId} value={option.clipId}>{index + 1}. {option.name} · {option.clipId} · {option.kind} · {option.trackId}</option>
        : <option key={option[idKey]} value={option[idKey]}>{index + 1}. {option.name} · {option[idKey]}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>{`Begin variant ${noun} draft`}</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>{`Reload compared variant ${noun}`}</button>}
      <small>{editor.reloadHelp}</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label={`Variant ${noun} draft scope`}>
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>{`Compared ${entity} name and identifier`}</dt><dd>{row.name}</dd><dd>{expected[idKey]}</dd></div>
        {(entity === 'clip' || entity === 'track') && <>
          {editor.compared !== undefined && <div><dt>{editor.compared}</dt><dd aria-label={`Compared variant ${entity} original ${editor.compared.replace(/^Compared /, '').replace(/ \([^)]*\)$/, '')}`}>{comparedValue(spec, row[valueKey!])}</dd>{spec.kind === 'text' && spec.rule === 'color' && row.color === '' && <dd><small>Empty color</small></dd>}</div>}
          {entity === 'clip' && <><div><dt>Clip kind</dt><dd>{row.kind}</dd></div><div><dt>Owning track identifier</dt><dd>{row.trackId}</dd></div></>}
          <div><dt>Creation</dt><dd>{expected.createdAt}</dd></div>
          <div><dt>Revision</dt><dd>{expected.revision}</dd></div>
        </>}
        {entity === 'section' && <>
          <div><dt>Color</dt><dd>{row.color === '' ? 'Empty' : row.color}</dd></div>
          <div><dt>Start</dt><dd>{Object.is(row.startTick, -0) ? '-0' : String(row.startTick)} ticks</dd></div>
          <div><dt>End</dt><dd>{String(row.endTick)} ticks</dd></div>
          <div><dt>Creation</dt><dd>{expected.createdAt}</dd></div>
          <div><dt>Revision</dt><dd>{expected.revision}</dd></div>
          <div><dt>Energy</dt><dd aria-label={`Variant ${noun} draft original energy`}>{row.energy === undefined ? 'Not set' : Object.is(row.energy, -0) ? '-0' : String(row.energy)}</dd></div>
          <div><dt>Prompt</dt><dd className="variants-section-prompt" tabIndex={0} aria-label={`Variant ${noun} draft original prompt`}>{row.prompt === undefined ? 'Not set' : row.prompt === '' ? 'Empty' : row.prompt}</dd></div>
        </>}
        {entity === 'marker' && <>
          <div><dt>Type</dt><dd>{MARKER_KIND_LABELS[row.kind as keyof typeof MARKER_KIND_LABELS]}</dd></div>
          <div><dt>Color</dt><dd>{row.color === '' ? 'Empty' : row.color}</dd></div>
          <div><dt>Start</dt><dd>{row.tick} ticks</dd></div>
          <div><dt>End</dt><dd>{row.endTick === undefined ? 'Not set' : String(row.endTick) + ' ticks'}</dd></div>
          <div><dt>Creation</dt><dd>{expected.createdAt}</dd></div>
          <div><dt>Revision</dt><dd>{expected.revision}</dd></div>
        </>}
      </dl>
      {spec.kind === 'text' && <>
        <label>{spec.label}<textarea ref={field as RefObject<HTMLTextAreaElement>} aria-label={`${spec.label} draft text`} maxLength={TEXT_LIMITS[spec.rule]} value={draft.value as string} disabled={busy} onChange={event => setDraft({ ...draft, value: event.target.value })} /></label>
        <small aria-label={`${spec.label} draft character count`}>{(draft.value as string).length}{` / ${TEXT_LIMITS[spec.rule]}`}</small>
      </>}
      {spec.kind === 'number' && <>
        <label>{spec.label}<input ref={field as RefObject<HTMLInputElement>} type="text" inputMode={spec.inputMode} aria-label={spec.aria} maxLength={100} value={draft.value as string} disabled={busy} onChange={event => setDraft({ ...draft, value: event.target.value })} /></label>
        <small>{spec.help}</small>
      </>}
      {spec.kind === 'choice' && <>
        <label>{spec.label}<select ref={field as RefObject<HTMLSelectElement>} aria-label={`${spec.label} draft value`} value={spec.options.find(option => option.value === draft.value)?.key} disabled={busy} onChange={event => { const option = spec.options.find(candidate => candidate.key === event.target.value); if (option) setDraft({ ...draft, value: option.value }); }}>
          {spec.options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
        </select></label>
        <small>{spec.help}</small>
      </>}
      {spec.kind === 'pair' && <spec.input field={field} draft={draft.value as PairDraft} busy={busy} set={next => setDraft({ ...draft, value: next })} />}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !proposed} onClick={() => { void save(); }}>{`Save variant ${noun} proposal`}</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>{`Cancel variant ${noun} draft`}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={`${noun[0].toUpperCase()}${noun.slice(1)} draft feedback`} aria-live="polite">{message}</p>}
  </>;
}
