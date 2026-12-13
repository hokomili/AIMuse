import { useEffect, useRef, useState } from 'react';
import { captureDrumSourceReference, type AIMuseProject, type Device, type DrumRackPad, type ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { DrumVelocityLayers } from './DrumVelocityLayers';
import { DrumPadWaveform } from './AudioWaveform';

export function DrumRackControls({ project, device, onApply }: { project: AIMuseProject; device: Device; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const [note, setNote] = useState(device.drumRack?.pads[0]?.note ?? 36);
  const subject = { ...device, sourceAssets: project.assets };
  const edits = useCapturedEntityEdits(project, subject, 'Drum Rack', onApply);
  const [localError, setLocalError] = useState('');
  const mounted = useRef(true); useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pads = device.drumRack?.pads ?? []; const selected = pads.find(pad => pad.note === note); const bank = Math.floor(note / 16);
  const waveformKey = JSON.stringify([project.id, project.createdAt, device.id, device.createdAt, note, selected?.assetId, selected && project.assets[selected.assetId]]);
  const [waveformSelection, setWaveformSelection] = useState<{ key: string; open: boolean }>({ key: waveformKey, open: false });
  if (waveformSelection.key !== waveformKey) setWaveformSelection({ key: waveformKey, open: false });
  const waveformOpen = waveformSelection.key === waveformKey && waveformSelection.open;
  const assets = Object.values(project.assets).filter(asset => ['audio', 'audition'].includes(asset.kind) && ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase()));
  const update = async (field: string | undefined, build: (pad?: DrumRackPad) => DrumRackPad | undefined) => {
    if (edits.busy) return;
    setLocalError('');
    try {
      await edits.submit(field, base => {
        const pads = base.drumRack?.pads ?? []; const pad = build(pads.find(entry => entry.note === note));
        const next = pads.filter(entry => entry.note !== note); if (pad) next.push(pad); next.sort((a, b) => a.note - b.note);
        let expectedDrumSource;
        if (field?.startsWith('source:') && pad) {
          const asset = base.sourceAssets[pad.assetId];
          if (!asset) throw new Error('The chosen WAV was not available in the starting source list. Refocus its selector and choose again.');
          expectedDrumSource = captureDrumSourceReference(asset);
        }
        return transaction(project, `Set ${device.name} pad ${note}`, [{ kind: 'device.update', deviceId: base.id, expectedRevision: base.revision, expectedDeviceCreatedAt: base.createdAt, ...(expectedDrumSource ? { expectedDrumSource } : {}), changes: { drumRack: { pads: next } } }]);
      });
    } catch (error) {
      if (mounted.current) { setLocalError(error instanceof Error && error.name === 'Error' ? error.message : 'The chosen WAV reference is invalid. Observe the source and choose again.'); edits.reset(); }
    }
  };
  return <div className="drum-rack-controls">
    <label>Pad bank<select aria-label={`${device.name} pad bank`} value={bank} onChange={event => setNote(Number(event.target.value) * 16 + note % 16)}>{Array.from({ length: 8 }, (_, value) => <option key={value} value={value}>{value * 16}–{value * 16 + 15} · {pads.filter(pad => Math.floor(pad.note / 16) === value).length} assigned</option>)}</select></label>
    <div className="drum-pad-grid" aria-label={`${device.name} pads`}>{Array.from({ length: 16 }, (_, index) => {
      const pitch = bank * 16 + index; const pad = pads.find(entry => entry.note === pitch); const asset = pad && project.assets[pad.assetId];
      return <button key={pitch} aria-label={`${device.name} pad ${pitch}`} aria-pressed={note === pitch} className={pad ? 'assigned' : ''} title={asset?.name ?? 'Unassigned'} onClick={() => setNote(pitch)}><strong>{pitch}</strong><span>{asset?.name ?? 'Empty'}</span></button>;
    })}</div>
    <label>Note {note} base WAV<select aria-label={`${device.name} pad ${note} WAV sample`} value={selected?.assetId ?? ''} onFocus={() => edits.capture('source:' + note)} onChange={event => { const assetId = event.target.value; void update('source:' + note, pad => assetId ? { ...pad, note, assetId, gainDb: pad?.gainDb ?? 0 } : undefined); }}>
      <option value="">Unassigned</option>{selected && !assets.some(asset => asset.id === selected.assetId) && <option value={selected.assetId} disabled>Unavailable sample</option>}{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
    </select></label>
    <button aria-label={device.name + ' pad ' + note + ' base source waveform view'} aria-expanded={waveformOpen} disabled={!selected || !project.assets[selected.assetId]} onClick={() => setWaveformSelection({ key: waveformKey, open: !waveformOpen })}>{waveformOpen ? 'Hide base source waveform' : 'Show base source waveform'}</button>
    {selected && waveformOpen && <DrumPadWaveform project={project} assetId={selected.assetId} name={device.name + ' pad ' + note + ' base'} />}
    {(localError || edits.status) && <p className="device-hint" role="status" aria-label={device.name + ' pad edit'}>{localError || edits.status}</p>}
    <label>Pad gain dB<CommitNumberInput aria-label={`${device.name} pad ${note} gain dB`} min={-48} max={12} step={0.1} value={selected?.gainDb ?? 0} disabled={!selected} key={note + (selected ? ':assigned' : ':unassigned')} resetKey={edits.resetKey} onFocus={() => edits.capture('gain:' + note)} onCommit={gainDb => { if (selected) update('gain:' + note, pad => ({ ...pad!, gainDb })); else edits.reset(); }} /></label>
    <label>Pad tuning st<CommitNumberInput aria-label={`${device.name} pad ${note} tuning semitones`} min={-48} max={48} step={0.01} value={selected?.tuneSemitones ?? 0} disabled={!selected} key={note + (selected ? ':assigned' : ':unassigned')} resetKey={edits.resetKey} onFocus={() => edits.capture('tune:' + note)} onCommit={tuneSemitones => { if (selected) update('tune:' + note, pad => ({ ...pad!, tuneSemitones })); else edits.reset(); }} /></label>
    <p>Tuning ±48 semitones; +12 doubles pitch and halves duration. 0 keeps original pitch.</p>
    <label>Choke group<CommitNumberInput aria-label={`${device.name} pad ${note} choke group`} integer min={0} max={16} value={selected?.chokeGroup ?? 0} disabled={!selected} key={note + (selected ? ':assigned' : ':unassigned')} resetKey={edits.resetKey} onFocus={() => edits.capture('choke:' + note)} onCommit={chokeGroup => { if (selected) update('choke:' + note, pad => ({ ...pad!, chokeGroup })); else edits.reset(); }} /></label>
    <p>Choke 0 is off; groups 1–16 cut older voices on this track when hit again. Hard cuts may click.</p>
    <button disabled={!selected} onPointerDown={() => edits.capture('remove:' + note)} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) edits.capture('remove:' + note); }} onClick={() => void update('remove:' + note, () => undefined)}>Remove pad {note}</button>
    <p>One-shot at {selected?.tuneSemitones ? 'pad tuning' : 'original pitch'}; note length does not cut the sample. Empty pads are silent. Import WAV in Media to add a source.</p>
    <p>128 notes · base plus up to 8 velocity layers per pad · 256 MiB of distinct encoded WAV bytes across the rack.</p>
    {device.parameters.choke && <p>Legacy Choke must stay at 0; use pad choke groups.</p>}
    <DrumVelocityLayers key={note + (selected ? ':assigned' : ':unassigned')} project={project} device={device} note={note} onApply={onApply} />
  </div>;
}
