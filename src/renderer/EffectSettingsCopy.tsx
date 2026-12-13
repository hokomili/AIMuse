import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIMuseProject, Device, ProjectTransaction } from '@aimuse/core';
import { buildEffectSettingsCopy, effectSettingsCopyIssue } from '../common/effect-settings-copy';
import { entity, transaction, type UiEditOptions } from './editor-helpers';
import { ModalDialog } from './ModalDialog';

type View = { project: AIMuseProject; device: Device; disabled: boolean; isPending(): boolean };
type Review = { owner: string; source: Device; chain: string[]; copy: Device; edit: ProjectTransaction; position: number; trackName: string };
type State = { pending: boolean; attempted: boolean; message: string };
const initial: State = { pending: false, attempted: false, message: '' };
const shape = (value: unknown) => JSON.stringify(value, (_key, child) => child === undefined ? { unset: true } : child);
const identity = ({ project, device }: Pick<View, 'project' | 'device'>) => JSON.stringify([project.id, project.createdAt, device.id, device.createdAt, device.trackId, project.tracks[device.trackId]?.createdAt]);
function current(review: Review, value: View): boolean {
  const source = value.project.devices[review.source.id], track = source && value.project.tracks[source.trackId];
  return identity(value) === review.owner && Boolean(source && track)
    && shape(value.device) === shape(source)
    && shape(source) === shape(review.source)
    && shape(track.deviceIds) === shape(review.chain)
    && effectSettingsCopyIssue(value.project, review.source.id) === undefined;
}
function activation(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.stopPropagation();
    if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
  }
}

export function EffectSettingsCopy({ project, device, disabled, isPending, onApply }: View & {
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const [review, setReview] = useState<Review | undefined>(), [state, setState] = useState<State>(initial);
  const latest = useRef<View>({ project, device, disabled, isPending });
  const mounted = useRef(false), attachment = useRef<object>({}), pending = useRef<object | undefined>(undefined), attempted = useRef(false);
  const capturedReview = useRef<Review | undefined>(undefined);
  const key = identity({ project, device }), label = useId(), titleId = 'effect-copy-title-' + label, descriptionId = 'effect-copy-description-' + label;
  useLayoutEffect(() => { latest.current = { project, device, disabled, isPending }; }, [project, device, disabled, isPending]);
  useLayoutEffect(() => {
    const owner = {}; attachment.current = owner; mounted.current = true; pending.current = undefined; attempted.current = false; capturedReview.current = undefined;
    setReview(undefined); setState(initial);
    return () => { mounted.current = false; if (attachment.current === owner) { pending.current = undefined; attachment.current = {}; } };
  }, [key]);
  const open = () => {
    const value = latest.current;
    if (!mounted.current) return;
    if (pending.current) { const captured = capturedReview.current; if (captured && captured.owner === identity(value)) setReview(captured); return; }
    if (value.disabled || value.isPending()) return;
    const issue = effectSettingsCopyIssue(value.project, value.device.id);
    if (issue) { setState({ pending: false, attempted: false, message: issue }); return; }
    try {
      const operation = buildEffectSettingsCopy(value.project, value.device.id, entity('device'));
      const source = value.project.devices[value.device.id], track = value.project.tracks[source.trackId];
      const captured: Review = { owner: identity(value), source: structuredClone(source), chain: [...operation.expectedDestinationOrder!], copy: structuredClone(operation.device),
        edit: structuredClone(transaction(value.project, 'Copy effect settings', [operation])), position: operation.index! + 1, trackName: track.name };
      capturedReview.current = captured; attempted.current = false; setReview(captured); setState({ pending: false, attempted: false, message: 'Review captured. No copy request has been sent.' });
    } catch { setState({ pending: false, attempted: false, message: 'Settings review is unavailable. No copy request was sent. Observe the current effect before a new review.' }); }
  };
  const add = async () => {
    const value = latest.current;
    if (!mounted.current || pending.current || attempted.current || !review || value.disabled || value.isPending() || !current(review, value)) return;
    const owner = attachment.current, request = {}; pending.current = request; attempted.current = true;
    setState({ pending: true, attempted: true, message: 'Adding the reviewed effect settings copy. Closing this review does not cancel the request.' });
    const owns = () => mounted.current && attachment.current === owner && pending.current === request && identity(latest.current) === review.owner;
    try {
      const accepted = await onApply(structuredClone(review.edit), { preserveRevisions: true });
      if (!owns()) return;
      if (accepted) { setReview(undefined); setState({ pending: false, attempted: true, message: 'Copy edit acknowledged. Check the current device chain for the new effect.' }); }
      else setState({ pending: false, attempted: true, message: 'Copy edit was not confirmed. It may already have applied. Check the current chain before a new deliberate review.' });
    } catch {
      if (owns()) setState({ pending: false, attempted: true, message: 'Copy edit was not confirmed. It may already have applied. Check the current chain before a new deliberate review.' });
    } finally { if (pending.current === request) pending.current = undefined; }
  };
  const issue = effectSettingsCopyIssue(project, device.id), busy = disabled || isPending() || state.pending;
  const stillCurrent = Boolean(review && current(review, { project, device, disabled, isPending }));
  if (issue && !review && !state.message && !state.pending) return null;
  const status = <p className="effect-copy-status" role="status" aria-label="Effect settings copy request" aria-live="polite">{state.message}</p>;
  return <div className="effect-settings-copy" aria-busy={state.pending}>
    <button type="button" disabled={!state.pending && (disabled || isPending() || Boolean(issue))} aria-label={state.pending ? 'Review pending ' + (capturedReview.current?.source.name ?? device.name) + ' settings copy' : 'Copy ' + device.name + ' settings'} aria-haspopup="dialog" aria-expanded={Boolean(review)}
      title={state.pending ? 'Inspect the same pending copy request. This does not cancel or retry it.' : issue ?? 'Review a new copy of static effect settings. Automation and sidechain routing stay with the original.'}
      onKeyDown={activation} onClick={event => { if (event.detail <= 1) open(); }}>{state.pending ? 'Review pending copy' : 'Copy settings'}</button>
    {!review && state.message && status}
    {review && <ModalDialog labelledBy={titleId} describedBy={descriptionId} onDismiss={() => setReview(undefined)}>
      <section className="effect-copy-dialog" onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
        <h2 id={titleId}>Copy effect settings</h2>
        <div className="effect-copy-body" tabIndex={0} aria-label="Effect settings review">
          <p id={descriptionId}>Creates a separate effect immediately after the reviewed source in the same track. The original stays unchanged.</p>
          <dl className="effect-copy-summary">
            <dt>Source</dt><dd>{review.source.name}</dd><dt>Track</dt><dd>{review.trackName}</dd>
            <dt>New effect</dt><dd>{review.copy.name}</dd><dt>Type</dt><dd>{review.copy.builtinKind}</dd>
            <dt>Insertion position</dt><dd>{review.position}</dd><dt>Bypass</dt><dd>{review.copy.bypassed ? 'On' : 'Off'}</dd>
            {review.copy.presetName !== undefined && <><dt>Stored preset name</dt><dd>{review.copy.presetName}</dd></>}
          </dl>
          <p>Copies static stored settings. Automation lanes and sidechain routing stay with the original and are not copied. Static values can differ from what automation currently plays.</p>
          <details className="effect-copy-parameters"><summary>Copied parameter settings ({Object.keys(review.copy.parameters).length})</summary>
            <dl>{Object.entries(review.copy.parameters).map(([id, parameter]) => <div key={id}>
              <dt>{parameter.name} <code>{id}</code></dt>
              <dd>Value {parameter.value}{parameter.unit ? ' ' + parameter.unit : ''} · Default {parameter.defaultValue} · Range {parameter.min} to {parameter.max} · Automation available: {parameter.automatable ? 'Yes' : 'No'}</dd>
            </div>)}</dl>
          </details>
          <p>One Undo removes this new effect. Redo restores the same copied settings. Later changes to the original do not update the copy.</p>
          {!state.attempted && !stillCurrent && <p role="note">The source or chain changed. Close this review and review the current settings before adding a copy.</p>}
          {status}
        </div>
        <div className="modal-actions">
          <button type="button" data-modal-initial-focus onKeyDown={activation} onClick={() => setReview(undefined)}>Close</button>
          <button type="button" className="primary" disabled={busy || state.attempted || !stillCurrent} onKeyDown={activation}
            onClick={event => { if (event.detail <= 1) void add(); }}>Add settings copy</button>
        </div>
      </section>
    </ModalDialog>}
  </div>;
}
