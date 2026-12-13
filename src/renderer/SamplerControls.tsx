import type { AIMuseProject, Device, ProjectTransaction, SamplerInstrument } from '@aimuse/core';
import { useState } from 'react';
import { transaction, type UiEditOptions } from './editor-helpers';
import { CommitNumberInput } from './CommitControls';
import { SamplerWaveform } from './AudioWaveform';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { samplerCueSource } from './sampler-cue-source';
import { SourceCueEditor } from './SourceCueEditor';
import { SamplerKeyZones } from './SamplerKeyZones';
import type { useProjectEntityCommands } from './use-project-entity-commands';

export function SamplerControls({ project, device, onApply, onCueApply, cueCommands, disabled }: {
  project: AIMuseProject; device: Device;
  cueCommands: ReturnType<typeof useProjectEntityCommands>; disabled: boolean;
  onCueApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const [cueSelection, setCueSelection] = useState<{ assetId: string; id: string }>();
  const settings = device.sampler;
  const hasZones = Boolean(settings?.keyZones?.length);
  const asset = settings && project.assets[settings.assetId];
  const sourceFrames = asset?.durationSamples; const sampleLoop = asset?.sampleLoop;
  const sampleCues = asset?.sampleCues;
  const selectedCueId = cueSelection?.assetId === settings?.assetId ? cueSelection?.id ?? '' : '';
  const selectedCue = sampleCues?.find(point => String(point.id) === selectedCueId);
  const cueSource = samplerCueSource(settings, sourceFrames, sampleCues, selectedCueId);
  const subject = { ...device, sourceFrames, sampleLoop, sourceAssetRevision: asset?.revision, cueSource };
  const edits = useCapturedEntityEdits(project, subject, 'Sampler', onApply);
  const hasFrameCount = Number.isSafeInteger(sourceFrames) && sourceFrames! > 0;
  const sourceStart = settings?.sourceStartSample ?? 0;
  const sourceEnd = settings?.sourceDurationSamples === undefined ? sourceFrames ?? 0 : sourceStart + settings.sourceDurationSamples;
  const hasValidRegion = hasFrameCount && sourceStart >= 0 && sourceEnd > sourceStart && sourceEnd <= sourceFrames!;
  const crossfadeLimit = hasValidRegion ? Math.floor((sourceEnd - sourceStart) / 2) : 0;
  const assets = Object.values(project.assets).filter(asset => ['audio', 'audition'].includes(asset.kind) && ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase()));
  const choose = (field: string | undefined, build: (base: typeof subject) => SamplerInstrument) => void edits.submit(field, base => transaction(project, field === 'cueStart' ? `Use ${device.name} cue as source start` : `Set ${device.name} sample`, [{
    kind: 'device.update', deviceId: base.id, expectedRevision: base.revision,
    ...(['start', 'end', 'loopRegion', 'cueStart', 'crossfade'].includes(field ?? '') ? { expectedAssetRevision: base.sourceAssetRevision } : {}),
    changes: { sampler: build(base) },
  }]));
  return <div className="sampler-controls">
    {hasZones && <p aria-label={device.name + ' base source controls'}>Base source · WAV, root, range, reverse, loop, crossfade, cues and waveform below apply to uncovered keys only.</p>}
    <label>{hasZones ? 'Base WAV sample' : 'WAV sample'}<select aria-label={`${device.name} WAV sample`} value={settings?.assetId ?? ''} onChange={event => { if (event.target.value) choose(undefined, base => ({ assetId: event.target.value, rootNote: base.sampler?.rootNote ?? 60, ...(base.sampler?.keyZones === undefined ? {} : { keyZones: base.sampler.keyZones }) })); }}>
      <option value="" disabled>Choose imported WAV</option>
      {settings && !assets.some(asset => asset.id === settings.assetId) && <option value={settings.assetId} disabled>Unavailable sample</option>}
      {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
    </select></label>
    <label>{hasZones ? 'Base root note' : 'Root note'}<CommitNumberInput key={settings ? 'root' : 'no-source-root'} aria-label={`${device.name} root MIDI note`} integer min={0} max={127} value={settings?.rootNote ?? 60} disabled={!settings} resetKey={edits.resetKey} onFocus={() => edits.capture('root')} onCommit={value => { if (settings) choose('root', base => ({ ...base.sampler!, rootNote: value })); else edits.reset(); }} /></label>
    {settings && <SamplerWaveform project={project} settings={settings} name={device.name} />}
    <div className="sampler-region">
      <label>Start frame<CommitNumberInput key={settings && hasFrameCount ? 'start' : 'no-source-start'} aria-label={`${device.name} source start frame`} integer min={0} max={sourceEnd - 1} value={sourceStart} disabled={!settings || !hasFrameCount} resetKey={edits.resetKey} onFocus={() => edits.capture('start')} onCommit={value => { if (settings) choose('start', base => { const sample = base.sampler!; const start = sample.sourceStartSample ?? 0; const end = sample.sourceDurationSamples === undefined ? base.sourceFrames! : start + sample.sourceDurationSamples; return { ...sample, sourceStartSample: value, sourceDurationSamples: end - value }; }); else edits.reset(); }} /></label>
      <label>End frame<CommitNumberInput key={settings && hasFrameCount ? 'end' : 'no-source-end'} aria-label={`${device.name} source end frame`} integer min={sourceStart + 1} max={sourceFrames} value={sourceEnd} disabled={!settings || !hasFrameCount} resetKey={edits.resetKey} onFocus={() => edits.capture('end')} onCommit={value => { if (settings) choose('end', base => { const sample = base.sampler!; const start = sample.sourceStartSample ?? 0; return { ...sample, sourceStartSample: start, sourceDurationSamples: value - start }; }); else edits.reset(); }} /></label>
    </div>
    {sampleCues?.length ? <div className="sampler-cue-controls" role="group" aria-label={`${device.name} imported WAV cues`}>
      <label>Source cue<select aria-label={`${device.name} source cue`} value={selectedCueId} disabled={edits.busy} onChange={event => { edits.discard('cueStart'); setCueSelection({ assetId: settings!.assetId, id: event.target.value }); }}><option value="">Choose cue</option>{sampleCues.map(point => <option key={point.id} value={String(point.id)}>{point.label ?? 'Cue ' + point.id} · frame {point.frame} · ID {point.id}</option>)}</select></label>
      <button aria-label={`${device.name} use cue as start`} disabled={edits.busy || !cueSource} onPointerDown={() => { if (cueSource) edits.capture('cueStart'); }} onKeyDown={event => { if (!event.repeat && cueSource && (event.key === 'Enter' || event.key === ' ')) edits.capture('cueStart'); }} onClick={() => { if (cueSource) choose('cueStart', base => base.cueSource!); }}>Use cue as start</button>
      <p>{selectedCue ? `Cue ${selectedCue.id}: ${selectedCue.label ?? 'Unlabelled'} · source frame ${selectedCue.frame}. ` : `${sampleCues.length} imported source ${sampleCues.length === 1 ? 'cue' : 'cues'} in file order. `}End frame stays {sourceEnd}; choose a cue before it.{selectedCue?.frame === sourceStart ? ' This cue is already the source start.' : ''}</p>
      <SourceCueEditor key={project.id + ':' + settings!.assetId + ':' + (selectedCue?.id ?? 'empty')} project={project} assetId={settings!.assetId} cueId={selectedCue?.id} disabled={disabled || edits.busy} commands={cueCommands} onApply={onCueApply} />
    </div> : null}
    <div className="sampler-options">
      <label><input type="checkbox" aria-label={`${device.name} reverse sample`} checked={settings?.reverse ?? false} disabled={!settings} onChange={event => { if (settings) choose(undefined, base => ({ ...base.sampler!, reverse: event.target.checked })); }} />Reverse</label>
      <label><input type="checkbox" aria-label={`${device.name} loop sample`} checked={settings?.loopEnabled ?? false} disabled={!settings} onChange={event => { if (settings) choose(undefined, base => ({ ...base.sampler!, loopEnabled: event.target.checked })); }} />Loop sample</label>
      <button disabled={!settings || (settings.sourceStartSample === undefined && settings.sourceDurationSamples === undefined)} onClick={() => { if (settings) choose(undefined, base => { const next = { ...base.sampler! }; delete next.sourceStartSample; delete next.sourceDurationSamples; return next; }); }}>Reset range</button>
      {sampleLoop && <button aria-label={`${device.name} use embedded loop range`} disabled={!settings || !hasFrameCount || (sourceStart === sampleLoop.startFrame && sourceEnd === sampleLoop.endFrame)} onPointerDown={() => edits.capture('loopRegion')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture('loopRegion'); }} onClick={() => choose('loopRegion', base => ({ ...base.sampler!, sourceStartSample: base.sampleLoop!.startFrame, sourceDurationSamples: base.sampleLoop!.endFrame - base.sampleLoop!.startFrame }))}>Use embedded loop range</button>}
    </div>
    <label>Loop crossfade<CommitNumberInput key={settings && hasValidRegion ? 'crossfade' : 'no-source-crossfade'} aria-label={`${device.name} loop crossfade frames`} integer min={0} max={crossfadeLimit} value={settings?.loopCrossfadeSamples ?? 0} disabled={!settings || !hasValidRegion} resetKey={edits.resetKey} onFocus={() => edits.capture('crossfade')} onCommit={value => { if (settings) choose('crossfade', base => ({ ...base.sampler!, loopCrossfadeSamples: value })); else edits.reset(); }} /></label>
    <p>Crossfade uses source frames, up to half the region. With Loop sample, overlap shortens each repeat; 0 keeps the original join.</p>
    {sampleLoop && <p>Embedded loop: source frames {sampleLoop.startFrame}–{sampleLoop.endFrame} (end excluded). Loop sample repeats the selected region.</p>}
    <p>{hasFrameCount ? `Source frames; end excluded. ${sourceFrames!.toLocaleString()} total.` : 'Import WAV in Media; frame count required for trimming.'} Root 60 is C4.</p>
    <p>{hasZones ? 'Base voice: ' : ''}Up to 256 MiB{hasZones ? ' combined distinct WAV bytes' : ''}; notes within ±48 semitones of root. {settings?.loopEnabled ? (settings.loopCrossfadeSamples ?? 0) > 0 ? 'Loops through release; crossfade can soften the join. Listen to check the seam.' : 'Loops through release; match edges to avoid clicks.' : 'Stops at the selected end. Loop sample sustains notes.'}</p>
    {settings && <SamplerKeyZones key={project.id + ':' + device.id} project={project} device={device} onApply={onApply} />}
  </div>;
}
