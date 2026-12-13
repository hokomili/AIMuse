import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectSettings, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantSettingsDraft, variantSettingsDraftValues, variantSettingsEditRequest, type VariantSettingsDraftCapture, type VariantSettingsDraftFields, type VariantReview } from './variant-dialog-model';

type SettingsRequest = Extract<HumanVariantRequest, { action: 'edit-settings' }>;
interface Draft { capture: VariantSettingsDraftCapture; fields: VariantSettingsDraftFields }
function fieldsFor(settings: ProjectSettings): VariantSettingsDraftFields {
  return { sampleRate: String(settings.sampleRate), channelLayout: settings.channelLayout, recordBitDepth: String(settings.recordBitDepth), countInBars: String(settings.countInBars),
    metronomeEnabled: settings.metronomeEnabled, defaultCrossfadeTicks: String(settings.defaultCrossfadeTicks), masterLufsTarget: String(settings.masterLufsTarget) };
}

export function VariantSettingsDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant project settings proposal draft" summary="Edit variant project settings"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SettingsRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  let fresh: VariantSettingsDraftCapture | undefined;
  try { fresh = captureVariantSettingsDraft(review, project, variant); } catch { /* An unavailable or stale comparison cannot supply a draft. */ }
  const busy = disabled || saving;
  const values = draft ? variantSettingsDraftValues(draft.fields) : undefined;
  const changed = Boolean(draft && values && (Object.keys(values) as (keyof ProjectSettings)[]).some(key => values[key] !== draft.capture.settings[key]));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft({ capture: fresh, fields: fieldsFor(fresh.settings) }); setMessage('');
  };
  const update = <K extends keyof VariantSettingsDraftFields>(key: K, value: VariantSettingsDraftFields[K]) => {
    setDraft(current => current ? { ...current, fields: { ...current.fields, [key]: value } } : current);
  };
  const save = async () => {
    if (busy || pending.current || !draft || !values || !changed) return;
    let request: SettingsRequest;
    try { request = variantSettingsEditRequest(draft.capture, project, variant, values); }
    catch { setMessage('Compare this active variant again and reload the compared project settings before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Main settings stay. Saving retains a new variant proposal snapshot. Undo restores the prior proposal. Compare again after saving.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant settings draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant settings</button>}
      <small>Reload replaces all your draft fields with the freshly compared variant project settings.</small>
    </div>
    {draft && <>
      <dl className="variants-lyric-scope" aria-label="Variant settings draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Timing resolution</dt><dd>{draft.capture.settings.ppq} ticks per quarter (fixed)</dd></div>
      </dl>
      <div className="variants-settings-fields" aria-label="Variant project settings authored values">
        <label>Sample rate<select ref={field} aria-label="Variant settings sample rate" value={draft.fields.sampleRate} disabled={busy} onChange={event => update('sampleRate', event.target.value)}>
          <option value="44100">44100 Hz</option><option value="48000">48000 Hz</option><option value="96000">96000 Hz</option>
        </select><small>Compared: {draft.capture.settings.sampleRate} Hz</small></label>
        <label>Channel layout<select aria-label="Variant settings channel layout" value={draft.fields.channelLayout} disabled={busy} onChange={event => update('channelLayout', event.target.value)}>
          <option value="mono">Mono</option><option value="stereo">Stereo</option>
        </select><small>Compared: {draft.capture.settings.channelLayout}</small></label>
        <label>Record bit depth<select aria-label="Variant settings record bit depth" value={draft.fields.recordBitDepth} disabled={busy} onChange={event => update('recordBitDepth', event.target.value)}>
          <option value="24">24 bit</option><option value="32">32 bit</option>
        </select><small>Compared: {draft.capture.settings.recordBitDepth} bit</small></label>
        <label>Count-in bars (0–8)<input aria-label="Variant settings count-in bars" inputMode="numeric" value={draft.fields.countInBars} disabled={busy} onChange={event => update('countInBars', event.target.value)} />
          <small>Compared: {draft.capture.settings.countInBars} bars</small></label>
        <label>Default crossfade ticks (0–15360)<input aria-label="Variant settings default crossfade ticks" inputMode="numeric" value={draft.fields.defaultCrossfadeTicks} disabled={busy} onChange={event => update('defaultCrossfadeTicks', event.target.value)} />
          <small>Compared: {draft.capture.settings.defaultCrossfadeTicks} ticks</small></label>
        <label>Master target LUFS (−36 to −5)<input aria-label="Variant settings master loudness target" inputMode="decimal" value={draft.fields.masterLufsTarget} disabled={busy} onChange={event => update('masterLufsTarget', event.target.value)} />
          <small>Compared: {draft.capture.settings.masterLufsTarget} LUFS</small></label>
        <label className="variants-settings-check"><span><input type="checkbox" aria-label="Variant settings metronome enabled" checked={draft.fields.metronomeEnabled} disabled={busy} onChange={event => update('metronomeEnabled', event.target.checked)} />Metronome enabled</span>
          <small>Compared: {draft.capture.settings.metronomeEnabled ? 'enabled' : 'disabled'}</small></label>
      </div>
    </>}
    <div className="variants-lyric-actions">
      <button type="button" className="primary" disabled={busy || !draft || !values || !changed} onClick={() => { void save(); }}>Save variant settings proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant settings draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Project settings draft feedback" aria-live="polite">{message}</p>}
  </>;
}
