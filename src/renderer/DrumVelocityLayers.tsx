import { useEffect, useRef, useState } from 'react';
import { captureDrumSourceReference, DrumRackPadSchema, MAX_DRUM_VELOCITY_LAYERS, type AIMuseProject, type Device, type DrumRackVelocityLayer, type ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput, CommitTextInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { DrumLayerWaveform } from './AudioWaveform';
import { DrumVelocityMap } from './DrumVelocityMap';

export function DrumVelocityLayers({ project, device, note, onApply }: {
  project: AIMuseProject; device: Device; note: number;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const subject = { ...device, sourceAssets: project.assets };
  const edits = useCapturedEntityEdits(project, subject, 'Drum Rack velocity layer', onApply);
  const [adding, setAdding] = useState(false), [newAsset, setNewAsset] = useState(''), [newLower, setNewLower] = useState('0'), [newUpper, setNewUpper] = useState('1');
  const [newName, setNewName] = useState('');
  const [newGain, setNewGain] = useState(''), [newTune, setNewTune] = useState(''), [copiedLayer, setCopiedLayer] = useState<number>();
  const [localError, setLocalError] = useState(''), [localReset, setLocalReset] = useState(0);
  const mounted = useRef(true); useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pad = device.drumRack?.pads.find(pad => pad.note === note), layers = pad?.velocityLayers ?? [];
  const waveformKey = JSON.stringify([project.id, project.createdAt, device.id, device.createdAt, note, layers.map(layer => [layer.assetId, layer.lower, layer.upper, project.assets[layer.assetId]])]);
  const [waveformSelection, setWaveformSelection] = useState<{ key: string; index?: number }>({ key: waveformKey });
  if (waveformSelection.key !== waveformKey) setWaveformSelection({ key: waveformKey });
  const waveformIndex = waveformSelection.key === waveformKey ? waveformSelection.index : undefined;
  const assets = Object.values(project.assets).filter(asset => ['audio', 'audition'].includes(asset.kind) && ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase()));
  const label = device.name + ' pad ' + note;
  const invalidDraft = () => { if (mounted.current) { setLocalError('Velocity bounds must be finite values from 0 to 1. The layer was not changed.'); setLocalReset(value => value + 1); } };
  const change = async (field: string | undefined, build: (layers: readonly DrumRackVelocityLayer[]) => DrumRackVelocityLayer[]): Promise<boolean | undefined> => {
    if (edits.busy) return;
    setLocalError('');
    try {
      return await edits.submit(field, base => {
        const pad = base.drumRack?.pads.find(pad => pad.note === note);
        if (!pad) throw new Error('This pad is no longer assigned. Retry from the current mapping.');
        const updated = { ...pad, velocityLayers: build(pad.velocityLayers ?? []) };
        const validation = DrumRackPadSchema.safeParse(updated);
        if (!validation.success) throw new Error(validation.error.issues[0].message);
        const sourceEdit = /^layer:\d+:(\d+):source$/.exec(field ?? '');
        let expectedDrumSource;
        if (sourceEdit || field === 'add') {
          const layer = field === 'add' ? updated.velocityLayers?.at(-1) : updated.velocityLayers?.[Number(sourceEdit![1])], asset = layer && base.sourceAssets[layer.assetId];
          if (!asset) throw new Error('The chosen WAV was not available in the starting source list. Reopen the new layer or refocus its WAV selector and choose again.');
          expectedDrumSource = captureDrumSourceReference(asset);
        }
        return transaction(project, `Set ${device.name} pad ${note} velocity layers`, [{ kind: 'device.update', deviceId: base.id, expectedRevision: base.revision, expectedDeviceCreatedAt: base.createdAt, ...(expectedDrumSource ? { expectedDrumSource } : {}), changes: { drumRack: { pads: base.drumRack!.pads.map(pad => pad.note === note ? updated : pad) } } }]);
      });
    } catch (error) {
      if (mounted.current) { setLocalError(error instanceof Error ? error.message : 'Velocity layer was not changed. Retry from the current values.'); setLocalReset(value => value + 1); }
      return;
    }
  };
  const options = (value: string) => <>{!assets.some(asset => asset.id === value) && <option value={value} disabled>Unavailable sample</option>}{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</>;
  const open = (index?: number) => {
    if (!pad || edits.busy || adding || layers.length >= MAX_DRUM_VELOCITY_LAYERS) return;
    const layer = index === undefined ? undefined : layers[index]; if (index !== undefined && !layer) return;
    edits.capture('add'); setNewAsset(layer?.assetId ?? pad.assetId); setNewLower(layer ? '' : '0'); setNewUpper(layer ? '' : '1'); setNewName(layer?.name ?? ''); setNewGain(layer?.gainDb === undefined ? '' : String(layer.gainDb)); setNewTune(layer?.tuneSemitones === undefined ? '' : String(layer.tuneSemitones)); setCopiedLayer(index); setLocalError(''); setAdding(true);
  };
  const save = async () => {
    const lower = newLower.trim() ? Number(newLower) : NaN, upper = newUpper.trim() ? Number(newUpper) : NaN;
    const adjustment = (value: string) => value === '' ? undefined : value.trim() ? Number(value) : NaN;
    const gainDb = adjustment(newGain), tuneSemitones = adjustment(newTune);
    const result = await change('add', layers => [...layers, { assetId: newAsset, lower, upper, ...(newName === '' ? {} : { name: newName }), ...(gainDb === undefined ? {} : { gainDb }), ...(tuneSemitones === undefined ? {} : { tuneSemitones }) }]);
    if (result !== undefined && mounted.current) setAdding(false);
  };
  if (!pad) return null;
  return <section className="drum-velocity-layers" role="group" aria-label={label + ' velocity layers'}>
    <strong>Velocity layers · {layers.length}/{MAX_DRUM_VELOCITY_LAYERS}</strong>
    <p aria-label={device.name + ' velocity band behavior'}>Use finite velocities from 0 to 1. Bands include their lower value and exclude their upper value; an upper value of 1 includes 1. Gaps use the base WAV above. Selection uses the note velocity before gain/controllers; later controller changes keep the selected sample.</p>
    <DrumVelocityMap project={project} pad={pad} label={label} />
    {layers.map((layer, index) => {
      const key = 'layer:' + note + ':' + index, name = label + ' layer ' + (index + 1);
      const adjustment = (field: 'gainDb' | 'tuneSemitones', text: string, min: number, max: number, step: number) => <label>{text}<CommitNumberInput aria-label={name + (field === 'gainDb' ? ' level dB' : ' tune semitones')} min={min} max={max} step={step} rejectInvalidDraft onInvalidDraft={() => { if (mounted.current) { setLocalError(`${text} must be finite from ${min} to ${max}. The layer was not changed.`); setLocalReset(value => value + 1); } }} value={layer[field] ?? 0} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':' + field)} onCommit={value => void change(key + ':' + field, layers => layers.map((layer, slot) => slot === index ? { ...layer, [field]: value } : layer))} /></label>;
      return <fieldset className="drum-velocity-layer" key={index} disabled={edits.busy} aria-label={name}>
        <legend>Layer {index + 1}{layer.name === undefined ? '' : ' · ' + layer.name} · [{layer.lower}, {layer.upper}{layer.upper === 1 ? ']' : ')'}</legend>
        <label>Name<CommitTextInput aria-label={name + ' name'} maxLength={80} value={layer.name ?? ''} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':name')} onCommit={value => void change(key + ':name', layers => layers.map((layer, slot) => { if (slot !== index) return layer; const next = { ...layer }; if (value === '') delete next.name; else next.name = value; return next; }))} /></label>
        <label>WAV<select aria-label={name + ' WAV sample'} value={layer.assetId} onFocus={() => edits.capture(key + ':source')} onChange={event => { const assetId = event.target.value; void change(key + ':source', layers => layers.map((layer, slot) => slot === index ? { ...layer, assetId } : layer)); }}>{options(layer.assetId)}</select></label>
        <label>Lower velocity<CommitNumberInput aria-label={name + ' lower velocity'} min={0} max={1} step={0.01} rejectInvalidDraft onInvalidDraft={invalidDraft} value={layer.lower} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':lower')} onCommit={lower => void change(key + ':lower', layers => layers.map((layer, slot) => slot === index ? { ...layer, lower } : layer))} /></label>
        <label>Upper velocity<CommitNumberInput aria-label={name + ' upper velocity'} min={0} max={1} step={0.01} rejectInvalidDraft onInvalidDraft={invalidDraft} value={layer.upper} resetKey={edits.resetKey + localReset} onFocus={() => edits.capture(key + ':upper')} onCommit={upper => void change(key + ':upper', layers => layers.map((layer, slot) => slot === index ? { ...layer, upper } : layer))} /></label>
        <div className="drum-velocity-adjustments" role="group" aria-label={name + ' level and tuning'}>
          {adjustment('gainDb', 'Level dB', -48, 12, 0.1)}{adjustment('tuneSemitones', 'Tune st', -48, 48, 0.01)}
          <button aria-label={'Reset ' + name + ' level and tuning'} disabled={layer.gainDb === undefined && layer.tuneSemitones === undefined} onPointerDown={() => edits.capture(key + ':adjustmentsReset')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture(key + ':adjustmentsReset'); }} onClick={() => void change(key + ':adjustmentsReset', layers => layers.map((layer, slot) => { if (slot !== index) return layer; const next = { ...layer }; delete next.gainDb; delete next.tuneSemitones; return next; }))}>Reset Level/Tune</button>
          <p>Level adds to pad/rack gain. Tune repitches the WAV and changes EOF. Pad + layer Tune must stay within ±48. Reset keeps WAV and velocity bounds.</p>
        </div>
        <button aria-label={name + ' source waveform view'} aria-expanded={waveformIndex === index} disabled={!project.assets[layer.assetId]} onClick={() => setWaveformSelection({ key: waveformKey, ...(waveformIndex === index ? {} : { index }) })}>{waveformIndex === index ? 'Hide source waveform' : 'Show source waveform'}</button>
        {waveformIndex === index && <DrumLayerWaveform project={project} layer={layer} name={name} />}
        <button aria-label={'Copy ' + label + ' velocity layer ' + (index + 1)} disabled={adding || layers.length >= MAX_DRUM_VELOCITY_LAYERS} onClick={() => open(index)}>Copy layer {index + 1}</button>
        <button aria-label={'Remove ' + label + ' velocity layer ' + (index + 1)} onClick={() => void change(undefined, layers => layers.filter((_, slot) => slot !== index))}>Remove layer {index + 1}</button>
      </fieldset>;
    })}
    {!adding && <button disabled={edits.busy || layers.length >= MAX_DRUM_VELOCITY_LAYERS} aria-label={'Add ' + label + ' velocity layer'} onClick={() => open()}>Add velocity layer</button>}
    {adding && <fieldset className="drum-velocity-layer" role="group" aria-label={'New ' + label + ' velocity layer'} disabled={edits.busy}>
      <legend>New velocity layer</legend>
      {copiedLayer !== undefined && <p>Copy of layer {copiedLayer + 1}. Choose an unused velocity band; the existing layer stays unchanged.</p>}
      <label>Name<input aria-label={label + ' new layer name'} maxLength={80} value={newName} onChange={event => setNewName(event.target.value)} /></label>
      <label>WAV<select aria-label={label + ' new layer WAV sample'} value={newAsset} onChange={event => setNewAsset(event.target.value)}>{options(newAsset)}</select></label>
      <label>Lower velocity<input aria-label={label + ' new layer lower velocity'} type="number" min={0} max={1} step={0.01} value={newLower} onChange={event => setNewLower(event.target.value)} /></label>
      <label>Upper velocity<input aria-label={label + ' new layer upper velocity'} type="number" min={0} max={1} step={0.01} value={newUpper} onChange={event => setNewUpper(event.target.value)} /></label>
      <div className="drum-velocity-adjustments" role="group" aria-label={label + ' new layer level and tuning'}>
        <label>Level dB<input aria-label={label + ' new layer level dB'} type="number" min={-48} max={12} step={0.1} placeholder="0" value={newGain} onChange={event => setNewGain(event.target.value)} /></label>
        <label>Tune st<input aria-label={label + ' new layer tune semitones'} type="number" min={-48} max={48} step={0.01} placeholder="0" value={newTune} onChange={event => setNewTune(event.target.value)} /></label>
        <p>Blank Level/Tune keeps implicit 0. Tune repitches the WAV and changes EOF; pad + layer Tune must stay within ±48.</p>
      </div>
      <div className="drum-velocity-actions"><button aria-label={'Save ' + label + ' new velocity layer'} onClick={() => void save()}>Add layer</button><button aria-label="Cancel new velocity layer" onClick={() => { edits.discard('add'); setAdding(false); setLocalError(''); }}>Cancel</button></div>
    </fieldset>}
    {(localError || edits.status) && <p role="status" aria-label={label + ' velocity layer edit'}>{localError || edits.status}</p>}
  </section>;
}
