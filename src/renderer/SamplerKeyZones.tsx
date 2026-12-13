import { useEffect, useRef, useState } from 'react';
import { MAX_SAMPLER_KEY_ZONES, SamplerInstrumentSchema, SamplerZoneAutomationSchema, samplerSourceIds, type AIMuseProject, type ClipAssetReference, type Device, type MediaAsset, type ProjectTransaction, type SamplerKeyZone } from '@aimuse/core';
import { CommitNumberInput, CommitTextInput } from './CommitControls';
import { id, transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { samplerCueSource } from './sampler-cue-source';
import { SamplerZoneWaveform } from './AudioWaveform';

export function SamplerKeyZones({ project, device, onApply }: {
  project: AIMuseProject; device: Device;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const [cueSelections, setCueSelections] = useState<Record<number, { assetId: string; id: string }>>({});
  const assets = Object.values(project.assets).filter(asset => ['audio', 'audition'].includes(asset.kind) && ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase()));
  const sourceAssets = Object.fromEntries([...new Set([...(device.sampler ? samplerSourceIds(device.sampler) : []), ...assets.map(asset => asset.id)])].flatMap(id => project.assets[id] ? [[id, project.assets[id]]] : [])) as Record<string, MediaAsset>;
  const cueSources = (device.sampler?.keyZones ?? []).map((zone, index) => { const asset = sourceAssets[zone.assetId], choice = cueSelections[index]; return samplerCueSource(zone, asset?.durationSamples, asset?.sampleCues, choice?.assetId === zone.assetId ? choice.id : ''); });
  const subject = { ...device, sourceAssets, cueSources };
  const edits = useCapturedEntityEdits(project, subject, 'Sampler key zone', onApply);
  const [adding, setAdding] = useState(false), [newAsset, setNewAsset] = useState(''), [newRoot, setNewRoot] = useState('60'), [newLower, setNewLower] = useState('60'), [newUpper, setNewUpper] = useState('60');
  const [newLowerVelocity, setNewLowerVelocity] = useState('0'), [newUpperVelocity, setNewUpperVelocity] = useState('1');
  const [newName, setNewName] = useState('');
  const [localError, setLocalError] = useState(''), [localReset, setLocalReset] = useState(0);
  const mounted = useRef(true); useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const settings = device.sampler, zones = settings?.keyZones ?? [];
  const waveformKey = JSON.stringify([project.id, device.id, device.createdAt, zones.map(zone => [zone.assetId, zone.rootNote, zone.lowerKey, zone.upperKey, zone.lowerVelocity, zone.upperVelocity, project.assets[zone.assetId]])]);
  const [waveformSelection, setWaveformSelection] = useState<{ key: string; index?: number }>({ key: waveformKey });
  if (waveformSelection.key !== waveformKey) setWaveformSelection({ key: waveformKey });
  const waveformIndex = waveformSelection.key === waveformKey ? waveformSelection.index : undefined;
  const invalidDraft = () => { if (mounted.current) { setLocalError('Key bounds and root must be integer MIDI notes from 0 to 127. The zone was not changed.'); setLocalReset(value => value + 1); } };
  const change = async (field: string | undefined, build: (zones: readonly SamplerKeyZone[], base: typeof subject) => SamplerKeyZone[]): Promise<boolean | undefined> => {
    if (edits.busy) return;
    setLocalError('');
    try {
      return await edits.submit(field, base => {
        if (!base.sampler) throw new Error('The base sample is no longer assigned. Retry from the current mapping.');
        const sampler = { ...base.sampler, keyZones: build(base.sampler.keyZones ?? [], base) };
        const validation = SamplerInstrumentSchema.safeParse(sampler);
        if (!validation.success) throw new Error(validation.error.issues[0].message);
        const sourceEdit = /^zone:(\d+):(source|sourceStartSample|sourceEndSample|reverse|loopEnabled|loopCrossfadeSamples|embeddedLoopRange|cueStart)$/.exec(field ?? '');
        let expectedSamplerSource;
        if (sourceEdit || field === 'add') {
          const binding = field === 'add' || sourceEdit?.[2] === 'source';
          const zone = field === 'add' ? sampler.keyZones?.at(-1) : (binding ? sampler : base.sampler).keyZones?.[Number(sourceEdit![1])];
          const asset = zone && base.sourceAssets[zone.assetId];
          if (binding && (!asset || !['audio', 'audition'].includes(asset.kind) || !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase()))) throw new Error('The chosen WAV was not available in the starting source list. Reopen the new zone or choose the WAV again after refocusing its selector.');
          if (!asset) throw new Error('The captured zone source is unavailable. Retry from the current mapping.');
          const { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
          const reference: ClipAssetReference = { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples };
          expectedSamplerSource = { assetId: asset.id, reference };
        }
        const label = `Set ${device.name} key zones`;
        return transaction(project, label.length <= 500 ? label : 'Set Sampler key zones', [{ kind: 'device.update', deviceId: base.id, expectedRevision: base.revision, expectedDeviceCreatedAt: base.createdAt, ...(expectedSamplerSource ? { expectedSamplerSource } : {}), changes: { sampler } }]);
      });
    } catch (error) {
      if (mounted.current) { setLocalError(error instanceof Error ? error.message : 'Key zone was not changed. Retry from the current values.'); setLocalReset(value => value + 1); }
      return;
    }
  };
  const options = (value: string) => <>{!assets.some(asset => asset.id === value) && <option value={value} disabled>Unavailable sample</option>}{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</>;
  const open = () => { if (!settings || edits.busy || zones.length >= MAX_SAMPLER_KEY_ZONES) return; edits.capture('add'); setNewAsset(settings.assetId); setNewRoot(String(settings.rootNote)); setNewLower(String(settings.rootNote)); setNewUpper(String(settings.rootNote)); setNewLowerVelocity('0'); setNewUpperVelocity('1'); setNewName(''); setLocalError(''); setAdding(true); };
  const save = async () => {
    const parse = (draft: string) => draft.trim() ? Number(draft) : NaN;
    const lowerVelocity = parse(newLowerVelocity), upperVelocity = parse(newUpperVelocity);
    const result = await change('add', zones => [...zones, { assetId: newAsset, rootNote: parse(newRoot), lowerKey: parse(newLower), upperKey: parse(newUpper), ...(lowerVelocity === 0 ? {} : { lowerVelocity }), ...(upperVelocity === 1 ? {} : { upperVelocity }), ...(newName === '' ? {} : { name: newName }) }]);
    if (result !== undefined && mounted.current) setAdding(false);
  };
  if (!settings) return null;
  return <section className="sampler-key-zones" role="group" aria-label={device.name + ' key zones'}>
    <strong>Key zones · {zones.length}/{MAX_SAMPLER_KEY_ZONES}</strong>
    <p>Zones must be disjoint in key and velocity. Keys are inclusive integers 0–127 within ±48 of the zone root. Velocity uses authored fractions 0–1: lower inclusive, upper exclusive except 1 included. Gaps use the base WAV within ±48 of its root. Selection occurs before bend, controllers and gain; later changes keep that source.</p>
    <p>Zones play independent forward or reversed WAV regions, defaulting to shared gain/attack/release. Omitted bounds play the complete zone WAV. Zone Level adds -48..+12 dB; Tune repitches by ±48 st without independent time stretch. Every tuned key must stay within ±48 of its root before bend. Tuning changes source EOF unless the zone loops through its note envelope. Show source waveform displays one zone before processing. Base range, reverse, loop, crossfade, cues and waveform below the base WAV apply only to the base.</p>
    {zones.map((zone, index) => {
      const key = 'zone:' + index, name = device.name + ' zone ' + (index + 1);
      const hasAutomation = zone.automation !== undefined, validAutomation = !hasAutomation || SamplerZoneAutomationSchema.safeParse(zone.automation).success;
      const automationReferenced = hasAutomation && Object.values(project.automationLanes).some(lane => lane.target.kind === 'device' && lane.target.deviceId === device.id && lane.target.samplerZoneId === zone.automation!.id);
      const automationHint = 'sampler-zone-automation-' + device.id + '-' + index;
      const frames = project.assets[zone.assetId]?.durationSamples, hasFrames = Number.isSafeInteger(frames) && frames! > 0;
      const sampleLoop = project.assets[zone.assetId]?.sampleLoop;
      const sampleCues = project.assets[zone.assetId]?.sampleCues, selectedCueId = cueSelections[index]?.assetId === zone.assetId ? cueSelections[index].id : '', selectedCue = sampleCues?.find(cue => String(cue.id) === selectedCueId), cueSource = cueSources[index];
      const canUseLoopRange = hasFrames && sampleLoop && Number.isSafeInteger(sampleLoop.startFrame) && Number.isSafeInteger(sampleLoop.endFrame) && sampleLoop.startFrame >= 0 && sampleLoop.endFrame > sampleLoop.startFrame && sampleLoop.endFrame <= frames!;
      const sourceStart = zone.sourceStartSample ?? 0, sourceEnd = zone.sourceDurationSamples === undefined ? frames ?? 0 : sourceStart + zone.sourceDurationSamples;
      const region = (field: 'sourceStartSample' | 'sourceEndSample', label: string, value: number, min: number, max: number) => <label>{label}<CommitNumberInput aria-label={name + (field === 'sourceStartSample' ? ' source start frame' : ' source end frame')} integer min={min} max={max} value={value} disabled={!hasFrames} rejectInvalidDraft resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onInvalidDraft={() => { if (mounted.current) { setLocalError('Source frames must form a nonempty forward integer range within the zone WAV. The zone was not changed.'); setLocalReset(value => value + 1); } }} onCommit={value => void change(key + ':' + field, (zones, base) => zones.map((zone, slot) => {
        if (slot !== index) return zone;
        const frames = base.sourceAssets[zone.assetId]?.durationSamples, start = zone.sourceStartSample ?? 0;
        const end = zone.sourceDurationSamples === undefined ? frames : start + zone.sourceDurationSamples;
        const nextStart = field === 'sourceStartSample' ? value : start, nextEnd = field === 'sourceEndSample' ? value : end;
        if (!Number.isSafeInteger(frames) || frames! <= 0 || !Number.isSafeInteger(nextStart) || !Number.isSafeInteger(nextEnd) || nextStart < 0 || nextEnd! <= nextStart || nextEnd! > frames!) throw new Error('Source frames must form a nonempty forward range within the captured zone WAV. The zone was not changed.');
        return { ...zone, sourceStartSample: nextStart, sourceDurationSamples: nextEnd! - nextStart };
      }))} /></label>;
      const duration = sourceEnd - sourceStart, hasRange = hasFrames && Number.isSafeInteger(duration) && duration > 0 && sourceStart >= 0 && sourceEnd <= frames!;
      const crossfade = <label>Crossfade frames<CommitNumberInput aria-label={name + ' loop crossfade source frames'} integer min={0} max={Math.max(0, Math.floor(duration / 2))} value={zone.loopCrossfadeSamples ?? 0} disabled={!hasRange} rejectInvalidDraft resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':loopCrossfadeSamples')} onInvalidDraft={() => { if (mounted.current) { setLocalError('Crossfade must be an integer from zero to half the selected source frames. The zone was not changed.'); setLocalReset(value => value + 1); } }} onCommit={value => void change(key + ':loopCrossfadeSamples', (zones, base) => zones.map((zone, slot) => {
        if (slot !== index) return zone;
        const frames = base.sourceAssets[zone.assetId]?.durationSamples, start = zone.sourceStartSample ?? 0, duration = zone.sourceDurationSamples ?? frames! - start;
        if (!Number.isSafeInteger(frames) || frames! <= 0 || !Number.isSafeInteger(duration) || duration <= 0 || start < 0 || start + duration > frames! || !Number.isSafeInteger(value) || value < 0 || value > Math.floor(duration / 2)) throw new Error('Crossfade must be an integer from zero to half the captured selected source frames. The zone was not changed.');
        return { ...zone, loopCrossfadeSamples: value };
      }))} /></label>;
      const number = (field: 'rootNote' | 'lowerKey' | 'upperKey', label: string) => <label>{label}<CommitNumberInput aria-label={name + ' ' + (field === 'rootNote' ? 'root MIDI note' : field === 'lowerKey' ? 'lower key' : 'upper key')} integer min={0} max={127} rejectInvalidDraft onInvalidDraft={invalidDraft} value={zone[field]} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, zones => zones.map((zone, slot) => slot === index ? { ...zone, [field]: value } : zone))} /></label>;
      const velocity = (field: 'lowerVelocity' | 'upperVelocity', label: string) => <label>{label}<CommitNumberInput aria-label={name + (field === 'lowerVelocity' ? ' lower velocity' : ' upper velocity')} min={0} max={1} step={0.01} rejectInvalidDraft onInvalidDraft={() => { if (mounted.current) { setLocalError('Velocity bounds must be finite fractions from zero to one. The zone was not changed.'); setLocalReset(value => value + 1); } }} value={zone[field] ?? (field === 'lowerVelocity' ? 0 : 1)} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, zones => zones.map((zone, slot) => slot === index ? { ...zone, [field]: value } : zone))} /></label>;
      const adjustment = (field: 'gainDb' | 'tuneSemitones', label: string, min: number, max: number, step: number) => <label>{label}<CommitNumberInput aria-label={name + (field === 'gainDb' ? ' level dB' : ' tune semitones')} min={min} max={max} step={step} rejectInvalidDraft onInvalidDraft={() => { if (mounted.current) { setLocalError(`${label} must be a finite number from ${min} to ${max}. The zone was not changed.`); setLocalReset(value => value + 1); } }} value={zone[field] ?? 0} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, zones => zones.map((zone, slot) => slot === index ? { ...zone, [field]: value } : zone))} /></label>;
      const envelopeTime = (field: 'attackSeconds' | 'releaseSeconds', label: string, max: number, fallback: number) => <label>{label}<CommitNumberInput aria-label={name + (field === 'attackSeconds' ? ' attack seconds' : ' release seconds')} min={0} max={max} step={0.001} disabled={!zone.envelope} rejectInvalidDraft onInvalidDraft={() => { if (mounted.current) { setLocalError(`${label} must be finite from zero to ${max} seconds. The zone was not changed.`); setLocalReset(value => value + 1); } }} value={zone.envelope?.[field] ?? fallback} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, zones => zones.map((zone, slot) => { if (slot !== index) return zone; if (!zone.envelope) throw new Error('Choose Zone envelope before changing its times.'); return { ...zone, envelope: { ...zone.envelope, [field]: value } }; }))} /></label>;
      const envelopeShape = (field: 'decaySeconds' | 'sustainLevel', label: string, max: number, fallback: number, step: number) => <label>{label}<CommitNumberInput aria-label={name + (field === 'decaySeconds' ? ' decay seconds' : ' sustain level')} min={0} max={max} step={step} disabled={!zone.envelope} rejectInvalidDraft onInvalidDraft={() => { if (mounted.current) { setLocalError(`${label} must be finite from zero to ${max}. The zone was not changed.`); setLocalReset(value => value + 1); } }} value={zone.envelope?.[field] ?? fallback} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, zones => zones.map((zone, slot) => { if (slot !== index) return zone; if (!zone.envelope) throw new Error('Choose Zone envelope before changing its shape.'); return { ...zone, envelope: { ...zone.envelope, [field]: value } }; }))} /></label>;
      const move = (direction: -1 | 1) => void change(key + ':order', zones => {
        const target = index + direction, next = [...zones], moved = next[index];
        if (!moved || target < 0 || target >= next.length) throw new Error('This zone cannot move beyond the mapping list. Retry from the current rows.');
        next.splice(index, 1); next.splice(target, 0, moved); return next;
      });
      return <fieldset className="sampler-key-zone" key={index} disabled={edits.busy} aria-label={name}>
        <legend>Zone {index + 1}{zone.name === undefined ? '' : ' · ' + zone.name} · keys {zone.lowerKey}–{zone.upperKey} inclusive</legend>
        <details className="sampler-key-zone-settings" open>
          <summary aria-label={name + ' settings disclosure'}>Settings · velocity {zone.lowerVelocity ?? 0}–{zone.upperVelocity ?? 1}</summary>
          <div className="sampler-key-zone-body">
            <label>Name<CommitTextInput aria-label={name + ' name'} value={zone.name ?? ''} maxLength={80} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':name')} onCommit={value => void change(key + ':name', zones => zones.map((zone, slot) => { if (slot !== index) return zone; const next = { ...zone }; if (value === '') delete next.name; else next.name = value; return next; }))} /></label>
            <label>WAV<select aria-label={name + ' WAV sample'} value={zone.assetId} onFocus={() => edits.capture(key + ':source')} onChange={event => { const assetId = event.target.value; void change(key + ':source', zones => zones.map((zone, slot) => slot === index ? { ...zone, assetId } : zone)); }}>{options(zone.assetId)}</select></label>
            <button aria-label={name + ' source waveform view'} aria-expanded={waveformIndex === index} disabled={!project.assets[zone.assetId]} onClick={() => setWaveformSelection({ key: waveformKey, ...(waveformIndex === index ? {} : { index }) })}>{waveformIndex === index ? 'Hide source waveform' : 'Show source waveform'}</button>
            {waveformIndex === index && <SamplerZoneWaveform project={project} zone={zone} name={name} />}
            {number('rootNote', 'Root note')}{number('lowerKey', 'Lower key')}{number('upperKey', 'Upper key')}
            {velocity('lowerVelocity', 'Velocity from')}{velocity('upperVelocity', 'Velocity to')}
            <button aria-label={'Reset ' + name + ' velocity range'} disabled={zone.lowerVelocity === undefined && zone.upperVelocity === undefined} onPointerDown={() => edits.capture(key + ':velocityRangeReset')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':velocityRangeReset'); }} onClick={() => void change(key + ':velocityRangeReset', zones => zones.map((zone, slot) => { if (slot !== index) return zone; const next = { ...zone }; delete next.lowerVelocity; delete next.upperVelocity; return next; }))}>Reset velocity range</button>
            {adjustment('gainDb', 'Level dB', -48, 12, 0.1)}{adjustment('tuneSemitones', 'Tune st', -48, 48, 0.01)}
            <div className="sampler-zone-envelope" role="group" aria-label={name + ' level automation'}>
              <button aria-label={(hasAutomation ? 'Disable ' : 'Enable ') + name + ' level automation'} aria-pressed={hasAutomation} aria-describedby={automationHint} disabled={!validAutomation || automationReferenced} onPointerDown={event => { if (event.button === 0) edits.capture(key + ':automation'); }} onKeyDown={event => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.stopPropagation();
                if (event.repeat || event.nativeEvent.isComposing) { event.preventDefault(); return; }
                edits.capture(key + ':automation');
              }} onKeyUp={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }} onClick={event => {
                if (event.detail > 1) return;
                void change(key + ':automation', zones => zones.map((zone, slot) => {
                  if (slot !== index) return zone;
                  if (zone.automation !== undefined && !SamplerZoneAutomationSchema.safeParse(zone.automation).success) throw new Error('This zone automation setting is unavailable. Check the current mapping before retrying.');
                  const next = { ...zone };
                  if (zone.automation !== undefined) delete next.automation;
                  else next.automation = { id: id('sampler-zone'), gain: true };
                  return next;
                }));
              }}>{hasAutomation ? 'Disable level automation' : 'Enable level automation'}</button>
              <p id={automationHint}>{!validAutomation ? 'This zone automation setting is unavailable. Check the current mapping.' : automationReferenced ? 'Remove this zone’s automation lanes in the Automation dock before disabling, including empty or bypassed lanes.' : hasAutomation ? 'Enabled. Add this zone’s Level lane in the Automation dock. It follows the zone when moved. Before the first point, playback uses Level dB above; shared gain still adds.' : 'Enable to make this zone’s Level available in the Automation dock. Enabling alone keeps its sound. Tune and envelope remain static.'}</p>
            </div>
            <div className="sampler-zone-envelope" role="group" aria-label={name + ' envelope'}>
              <label>Envelope<select aria-label={name + ' envelope mode'} value={zone.envelope ? 'zone' : 'shared'} onFocus={() => edits.capture(key + ':envelopeMode')} onChange={event => { const mode = event.target.value; void change(key + ':envelopeMode', (zones, base) => zones.map((zone, slot) => { if (slot !== index) return zone; const next = { ...zone }; if (mode === 'shared') delete next.envelope; else if (mode === 'zone') next.envelope = { attackSeconds: base.parameters.attack?.value ?? 0.005, releaseSeconds: base.parameters.release?.value ?? 0.2 }; else throw new Error('Choose Shared or Zone envelope.'); return next; })); }}><option value="shared">Shared</option><option value="zone">Zone</option></select></label>
              {envelopeTime('attackSeconds', 'Attack (s)', 5, device.parameters.attack?.value ?? 0.005)}{envelopeTime('releaseSeconds', 'Release (s)', 10, device.parameters.release?.value ?? 0.2)}
              <p>Zone uses static times and ignores shared Attack/Release automation. Shared gain adds to zone level, including explicit zone level automation.</p>
              <div className="sampler-zone-envelope" role="group" aria-label={name + ' decay and sustain'}>
                {envelopeShape('decaySeconds', 'Decay (s)', 10, 0, 0.001)}{envelopeShape('sustainLevel', 'Sustain (0–1)', 1, 1, 0.01)}
                <button aria-label={'Reset ' + name + ' decay and sustain'} disabled={zone.envelope?.decaySeconds === undefined && zone.envelope?.sustainLevel === undefined} onPointerDown={() => edits.capture(key + ':envelopeShapeReset')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':envelopeShapeReset'); }} onClick={() => void change(key + ':envelopeShapeReset', zones => zones.map((zone, slot) => { if (slot !== index) return zone; if (!zone.envelope) throw new Error('Choose Zone envelope before resetting its shape.'); const next = { ...zone, envelope: { ...zone.envelope } }; delete next.envelope.decaySeconds; delete next.envelope.sustainLevel; return next; }))}>Reset decay/sustain</button>
                <p>Linear decay holds the sustain amplitude until note-off. Reset keeps Attack/Release.</p>
              </div>
            </div>
            {region('sourceStartSample', 'Start frame', sourceStart, 0, Math.min(sourceEnd - 1, (frames ?? 0) - 1))}{region('sourceEndSample', 'End frame', sourceEnd, sourceStart + 1, frames ?? 0)}
            {sampleCues?.length ? <div className="sampler-cue-controls" role="group" aria-label={name + ' imported WAV cues'}>
              <label>Source cue<select aria-label={name + ' source cue'} value={selectedCueId} onChange={event => { const id = event.target.value; edits.discard(key + ':cueStart'); setCueSelections(choices => ({ ...choices, [index]: { assetId: zone.assetId, id } })); }}><option value="">Choose cue</option>{sampleCues.map((cue, slot) => <option key={slot} value={String(cue.id)}>{cue.label ?? 'Cue ' + cue.id} · frame {cue.frame} · ID {cue.id}</option>)}</select></label>
              <button aria-label={name + ' use cue as start'} disabled={!cueSource} onPointerDown={() => { if (cueSource) edits.capture(key + ':cueStart'); }} onKeyDown={event => { if (!event.repeat && cueSource && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':cueStart'); }} onClick={() => { if (cueSource) void change(key + ':cueStart', (zones, base) => { const source = base.cueSources[index]; if (!source) throw new Error('The captured cue must be a whole source frame before the zone end and different from its start. The zone was not changed.'); return zones.map((zone, slot) => slot === index ? { ...zone, sourceStartSample: source.sourceStartSample, sourceDurationSamples: source.sourceDurationSamples } : zone); }); }}>Use cue as start</button>
              <p>{selectedCue ? `Cue ${selectedCue.id}: ${selectedCue.label ?? 'Unlabelled'} · source frame ${selectedCue.frame}. ` : `${sampleCues.length} source cues in file order. `}End frame stays {sourceEnd}; choose a cue before it.{selectedCue?.frame === sourceStart ? ' This cue is already the source start.' : ''}</p>
            </div> : null}
            <div className="sampler-key-zone-playback" role="group" aria-label={name + ' source playback'}>
              <button aria-label={name + ' reverse source region'} aria-pressed={zone.reverse ?? false} disabled={!project.assets[zone.assetId]} onPointerDown={() => edits.capture(key + ':reverse')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':reverse'); }} onClick={() => void change(key + ':reverse', zones => zones.map((zone, slot) => slot === index ? { ...zone, reverse: !(zone.reverse ?? false) } : zone))}>{zone.reverse ? 'Reversed · Play forward' : 'Forward · Reverse zone'}</button>
              <button aria-label={name + ' loop source region'} aria-pressed={zone.loopEnabled ?? false} disabled={!project.assets[zone.assetId]} onPointerDown={() => edits.capture(key + ':loopEnabled')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':loopEnabled'); }} onClick={() => void change(key + ':loopEnabled', zones => zones.map((zone, slot) => slot === index ? { ...zone, loopEnabled: !(zone.loopEnabled ?? false) } : zone))}>{zone.loopEnabled ? 'Loop on · Stop looping' : 'Loop off · Loop region'}</button>
            </div>
            {crossfade}
            <div className="sampler-key-zone-playback" style={{ gridTemplateColumns: sampleLoop ? undefined : '1fr' }} role="group" aria-label={name + ' source range actions'}>
              <button aria-label={'Reset ' + name + ' source range'} disabled={zone.sourceStartSample === undefined && zone.sourceDurationSamples === undefined} onPointerDown={() => edits.capture(key + ':sourceRangeReset')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':sourceRangeReset'); }} onClick={() => void change(key + ':sourceRangeReset', zones => zones.map((zone, slot) => { if (slot !== index) return zone; const next = { ...zone }; delete next.sourceStartSample; delete next.sourceDurationSamples; return next; }))}>Reset zone range</button>
              {sampleLoop && <button aria-label={name + ' use embedded loop range'} title={`Imported WAV source frames ${sampleLoop.startFrame}–${sampleLoop.endFrame}; end excluded.`} disabled={!canUseLoopRange || (sourceStart === sampleLoop.startFrame && sourceEnd === sampleLoop.endFrame)} onPointerDown={() => edits.capture(key + ':embeddedLoopRange')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':embeddedLoopRange'); }} onClick={() => void change(key + ':embeddedLoopRange', (zones, base) => zones.map((zone, slot) => {
                if (slot !== index) return zone;
                const asset = base.sourceAssets[zone.assetId], frames = asset?.durationSamples, sampleLoop = asset?.sampleLoop;
                if (!Number.isSafeInteger(frames) || frames! <= 0 || !sampleLoop || !Number.isSafeInteger(sampleLoop.startFrame) || !Number.isSafeInteger(sampleLoop.endFrame) || sampleLoop.startFrame < 0 || sampleLoop.endFrame <= sampleLoop.startFrame || sampleLoop.endFrame > frames!) throw new Error('The captured WAV loop must be a nonempty original-frame range within the source. The zone was not changed.');
                return { ...zone, sourceStartSample: sampleLoop.startFrame, sourceDurationSamples: sampleLoop.endFrame - sampleLoop.startFrame };
              }))}>Use WAV loop range</button>}
            </div>
            <p>{hasFrames ? `Original source frames; end excluded. ${frames} total. Start preserves end; end preserves start.` : 'Source frame count is required for trimming this zone.'}</p>
            <p>{zone.loopEnabled ? 'Source looping repeats through the shared note envelope. Crossfade shortens each repeat.' : 'Crossfade is inactive while source looping is off; its source-frame bounds still apply.'}</p>
            <div className="sampler-key-zone-playback" role="group" aria-label={name + ' mapping order'}>
              <button aria-label={name + ' move up'} disabled={index === 0} onPointerDown={() => edits.capture(key + ':order')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':order'); }} onClick={() => move(-1)}>Move zone up</button>
              <button aria-label={name + ' move down'} disabled={index === zones.length - 1} onPointerDown={() => edits.capture(key + ':order')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':order'); }} onClick={() => move(1)}>Move zone down</button>
            </div>
            <button aria-label={'Remove ' + device.name + ' key zone ' + (index + 1)} onPointerDown={() => edits.capture(key + ':remove')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':remove'); }} onClick={() => void change(key + ':remove', zones => zones.filter((_, slot) => slot !== index))}>Remove zone {index + 1}</button>
          </div>
        </details>
      </fieldset>;
    })}
    {!adding && <button disabled={edits.busy || zones.length >= MAX_SAMPLER_KEY_ZONES} aria-label={'Add ' + device.name + ' key zone'} onClick={open}>Add key zone</button>}
    {adding && <fieldset className="sampler-key-zone" role="group" aria-label={'New ' + device.name + ' key zone'} disabled={edits.busy}>
      <legend>New key zone</legend>
      <label>Name<input aria-label={device.name + ' new zone name'} value={newName} maxLength={80} onChange={event => setNewName(event.target.value)} /></label>
      <label>WAV<select aria-label={device.name + ' new zone WAV sample'} value={newAsset} onChange={event => setNewAsset(event.target.value)}>{options(newAsset)}</select></label>
      <label>Root note<input aria-label={device.name + ' new zone root MIDI note'} type="number" min={0} max={127} step={1} value={newRoot} onChange={event => setNewRoot(event.target.value)} /></label>
      <label>Lower key<input aria-label={device.name + ' new zone lower key'} type="number" min={0} max={127} step={1} value={newLower} onChange={event => setNewLower(event.target.value)} /></label>
      <label>Upper key<input aria-label={device.name + ' new zone upper key'} type="number" min={0} max={127} step={1} value={newUpper} onChange={event => setNewUpper(event.target.value)} /></label>
      <label>Velocity from<input aria-label={device.name + ' new zone lower velocity'} type="number" min={0} max={1} step={0.01} value={newLowerVelocity} onChange={event => setNewLowerVelocity(event.target.value)} /></label>
      <label>Velocity to<input aria-label={device.name + ' new zone upper velocity'} type="number" min={0} max={1} step={0.01} value={newUpperVelocity} onChange={event => setNewUpperVelocity(event.target.value)} /></label>
      <button aria-label={'Save ' + device.name + ' new key zone'} onClick={() => void save()}>Save zone</button>
      <button onClick={() => { edits.discard('add'); setAdding(false); setLocalError(''); }}>Cancel new key zone</button>
    </fieldset>}
    {(localError || edits.status) && <p role="status" aria-label={device.name + ' key zone edit'}>{localError || edits.status}</p>}
  </section>;
}
