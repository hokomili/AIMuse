import { Layers3, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, SfxDeliverable } from '@aimuse/core';
import { CommitNumberInput, CommitTextInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { ticksToSamples } from '../../packages/core/src/time';
import type { SfxPreviewSelection } from '../common/contracts';
import type { useProjectMediaRender } from './use-project-media-render';

type NumericField = 'startTick' | 'endTick' | 'variantCount' | 'targetLufs' | 'tailMilliseconds';
type VariationField = keyof SfxDeliverable['variation'];
type LoopField = 'loopStartSample' | 'loopEndSample';
type Changes = Partial<Pick<SfxDeliverable, NumericField | LoopField | 'name' | 'tags' | 'namingTemplate' | 'variation' | 'exportFormat' | 'seamlessLoop'>>;

export function SfxDeliverableCard({ project, item, onApply, mediaRender }: { project: AIMuseProject; item: SfxDeliverable; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; mediaRender: ReturnType<typeof useProjectMediaRender> }) {
  const edit = useCapturedEntityEdits(project, item, 'SFX deliverable', onApply);
  const [previewVariant, setPreviewVariant] = useState(1);
  const variantIndex = Math.min(previewVariant, item.variantCount);
  const previewBase = useRef<SfxPreviewSelection | null>(null);
  const capturePreview = () => { previewBase.current = { deliverableId: item.id, expectedRevision: item.revision, variantIndex }; };
  const renderPreview = () => {
    const selection = previewBase.current ?? { deliverableId: item.id, expectedRevision: item.revision, variantIndex };
    previewBase.current = null; void mediaRender.submitSfx(selection);
  };
  const update = (field: string | undefined, changes: (base: SfxDeliverable) => Changes) => void edit.submit(field, base => transaction(project, `Edit ${base.name}`, [{ kind: 'sfx-deliverable.update', deliverableId: base.id, changes: changes(base), expectedRevision: base.revision }]));
  const numeric = (field: NumericField, value: number) => update(field, () => ({ [field]: value }));
  const customLoop = item.loopStartSample !== undefined && item.loopEndSample !== undefined;
  const rangeFrames = ticksToSamples(project, item.endTick) - ticksToSamples(project, item.startTick);
  const canInitializeLoop = Number.isSafeInteger(rangeFrames) && rangeFrames > 0;
  const loop = (field: LoopField, value: number) => update(field, base => ({
    loopStartSample: field === 'loopStartSample' ? value : base.loopStartSample,
    loopEndSample: field === 'loopEndSample' ? value : base.loopEndSample,
  }));
  const variation = (field: VariationField, value: number) => update('variation:' + field, base => ({ variation: { ...base.variation, [field]: value } }));
  const text = (field: 'name' | 'namingTemplate', value: string) => {
    const normalized = value.trim();
    if (!normalized || normalized === item[field]) { edit.reset(normalized ? '' : `${field === 'name' ? 'Deliverable name' : 'Naming template'} cannot be empty.`); return; }
    update(field, () => ({ [field]: normalized }));
  };
  const tags = (value: string) => {
    const next = value.split(',').map(tag => tag.trim()).filter(Boolean);
    if (next.length > 100 || next.some(tag => tag.length > 100)) { edit.reset('Use at most 100 tags, each at most 100 characters.'); return; }
    if (next.length === item.tags.length && next.every((tag, index) => tag === item.tags[index])) { edit.reset(); return; }
    update('tags', () => ({ tags: next }));
  };
  return <div className="deliverable-card" role="group" aria-label={`${item.name} deliverable`} aria-busy={edit.busy}>
    <header><span><Layers3 size={15} /></span><CommitTextInput aria-label={`${item.name} name`} value={item.name} maxLength={100} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('name')} onCommit={value => text('name', value)} /><button aria-label={`Delete ${item.name} deliverable`} title="Delete deliverable" disabled={edit.busy} onClick={() => void edit.submit(undefined, base => transaction(project, `Delete ${base.name}`, [{ kind: 'sfx-deliverable.delete', deliverableId: base.id, expectedRevision: base.revision }]))}><X size={12} /></button></header>
    <div className="deliverable-grid">
      <label>Start tick<CommitNumberInput integer min={0} max={Math.min(Number.MAX_SAFE_INTEGER - 1, item.endTick - 1)} value={item.startTick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('startTick')} onCommit={value => numeric('startTick', value)} /></label>
      <label>End tick<CommitNumberInput integer min={item.startTick + 1} max={Number.MAX_SAFE_INTEGER} value={item.endTick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('endTick')} onCommit={value => numeric('endTick', value)} /></label>
      <label>Variants<CommitNumberInput integer min={1} max={1000} value={item.variantCount} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('variantCount')} onCommit={value => numeric('variantCount', value)} /></label>
      <label>Target<CommitNumberInput min={-36} max={-5} step="0.5" value={item.targetLufs} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('targetLufs')} onCommit={value => numeric('targetLufs', value)} /><em>LUFS</em></label>
      <label>Pitch ±<CommitNumberInput min={0} max={24} step="0.1" value={item.variation.pitchRangeSemitones} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('variation:pitchRangeSemitones')} onCommit={value => variation('pitchRangeSemitones', value)} /><em>st</em></label>
      <label>Gain ±<CommitNumberInput aria-label="Gain variation dB" min={0} max={24} step="0.1" value={item.variation.gainRangeDb} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('variation:gainRangeDb')} onCommit={value => variation('gainRangeDb', value)} /><em>dB</em></label>
      <label>Timing ±<CommitNumberInput min={0} max={5000} step="1" value={item.variation.timingRangeMilliseconds} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('variation:timingRangeMilliseconds')} onCommit={value => variation('timingRangeMilliseconds', value)} /><em>ms</em></label>
      <label>Seed<CommitNumberInput integer min={Number.MIN_SAFE_INTEGER} max={Number.MAX_SAFE_INTEGER} value={item.variation.seed} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('variation:seed')} onCommit={value => variation('seed', value)} /></label>
      <label>Tail<CommitNumberInput aria-label="Tail milliseconds" integer min={0} max={60000} step="10" value={item.tailMilliseconds} resetKey={edit.resetKey} disabled={edit.busy || item.seamlessLoop} onFocus={() => edit.capture('tailMilliseconds')} onCommit={value => numeric('tailMilliseconds', value)} /><em>ms</em></label>
      <label>Format<select value={item.exportFormat} disabled={edit.busy} onChange={event => update(undefined, () => ({ exportFormat: event.target.value as SfxDeliverable['exportFormat'] }))}><option value="wav">WAV</option><option value="flac" disabled>FLAC (unavailable)</option><option value="mp3" disabled>MP3 (unavailable)</option></select></label>
    </div>
    <p className="deliverable-hint">Variant 1 has no random variation. The seed controls later variants.</p>
    <p className="deliverable-hint">Gain variation is applied before loudness normalization.</p>
    {item.exportFormat !== 'wav' && <p className="deliverable-hint">Choose WAV before exporting. {item.exportFormat.toUpperCase()} encoding is unavailable.</p>}
    <label className="deliverable-text">Tags<CommitTextInput value={item.tags.join(', ')} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('tags')} onCommit={tags} /></label>
    <label className="deliverable-text">Naming<CommitTextInput value={item.namingTemplate} maxLength={500} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('namingTemplate')} onCommit={value => text('namingTemplate', value)} /></label>
    <label className="deliverable-toggle"><input type="checkbox" checked={item.seamlessLoop} disabled={edit.busy} onChange={event => update(undefined, () => ({ seamlessLoop: event.target.checked }))} /> Seamless loop</label>
    {customLoop && <p className="deliverable-hint">Custom loop: samples {item.loopStartSample}–{item.loopEndSample}. Range edits keep these points.</p>}
    <label className="deliverable-toggle"><input type="checkbox" checked={customLoop} disabled={edit.busy || (!customLoop && !canInitializeLoop)} onChange={event => update(undefined, () => event.target.checked ? { loopStartSample: 0, loopEndSample: rangeFrames } : { loopStartSample: undefined, loopEndSample: undefined })} /> Custom loop range</label>
    {customLoop && <div className="deliverable-grid" role="group" aria-label="Custom loop frame bounds">
      <label>Loop start frame<CommitNumberInput aria-label="Loop start frame" integer min={0} max={item.loopEndSample! - 1} value={item.loopStartSample!} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('loopStartSample')} onCommit={value => loop('loopStartSample', value)} /></label>
      <label>Loop end frame<CommitNumberInput aria-label="Loop end frame" integer min={item.loopStartSample! + 1} max={Number.MAX_SAFE_INTEGER} value={item.loopEndSample!} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('loopEndSample')} onCommit={value => loop('loopEndSample', value)} /></label>
    </div>}
    <p className="deliverable-hint">{customLoop ? 'Bounds apply when Seamless loop is enabled. Frames are relative to the rendered range; end excluded. Every variant must cover them.' : 'Seamless loops use the entire rendered range. Custom bounds start at the current musical range and stay fixed across later range edits.'}</p>
    {!customLoop && !canInitializeLoop && <p className="deliverable-hint">A positive rendered frame range is required to initialize custom loop bounds.</p>}
    <div className="deliverable-grid deliverable-preview" role="group" aria-label={`${item.name} preview`} aria-busy={mediaRender.busy}>
      <label>Preview variant<CommitNumberInput aria-label={`${item.name} preview variant`} integer min={1} max={item.variantCount} value={variantIndex} disabled={edit.busy || mediaRender.busy || item.exportFormat !== 'wav'} onCommit={setPreviewVariant} /></label>
      <button aria-label={`Render ${item.name} preview`} disabled={edit.busy || mediaRender.busy || item.exportFormat !== 'wav'} onPointerDown={capturePreview} onPointerCancel={() => { previewBase.current = null; }} onBlur={() => { previewBase.current = null; }} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) capturePreview(); }} onClick={renderPreview}>Render preview</button>
    </div>
    <p className="deliverable-hint">Processed WAV appears in Media for playback, using the same variation, loop, tail and normalization as export.</p>
    <p className={edit.status ? 'deliverable-hint' : 'visually-hidden'} role="status" aria-label="SFX deliverable edit status" aria-live="polite" aria-atomic="true">{edit.status}</p>
  </div>;
}
