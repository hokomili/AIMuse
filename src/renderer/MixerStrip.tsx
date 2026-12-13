import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { CommitRange } from './CommitControls';
import { captureTrackMix, trackMixEdit, type TrackMixChanges, type TrackMixSnapshot } from './track-mix-edits';
import type { UiEditOptions } from './editor-helpers';
import { levelDb, meterHeight, type MixAnalysisState } from './use-mix-analysis';

export function MixerStrip({ project, track, onApply, onBrowseDevices, measurements, notify, commands }: {
  commands: ReturnType<typeof useProjectEntityCommands>; project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onBrowseDevices(trackId: string): void; measurements: MixAnalysisState; notify(message: string): void;
}) {
  const bases = useRef<{ gainDb?: TrackMixSnapshot; pan?: TrackMixSnapshot }>({}); const pending = useRef(false); const mounted = useRef(true);
  const [localBusy, setLocalBusy] = useState(false); const [resetKey, setResetKey] = useState(0);
  const busy = localBusy || commands.busy(track.id); const status = commands.status(track.id);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const capture = (field: 'gainDb' | 'pan') => { bases.current[field] = captureTrackMix(project, track); };
  const update = async (changes: TrackMixChanges, captured = captureTrackMix(project, track)) => {
    if (pending.current) return;
    pending.current = true; setLocalBusy(true);
    try { await commands.submit(track.id, () => onApply(trackMixEdit(project, captured, changes), { preserveRevisions: true })); }
    catch (cause) { if (mounted.current) notify(cause instanceof Error ? cause.message : 'Mix edit failed. Retry from the current values.'); }
    finally {
      pending.current = false; bases.current = {};
      if (mounted.current) { setLocalBusy(false); setResetKey(value => value + 1); }
    }
  };
  const scalar = (key: 'gainDb' | 'pan', value: number) => void update({ [key]: value }, bases.current[key] ?? captureTrackMix(project, track));
  const captureKey = (field: 'gainDb' | 'pan') => (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) capture(field);
  };
  const deviceNames = track.deviceIds.map(id => project.devices[id]?.name).filter(Boolean);
  const meter = measurements.analysis?.tracks[track.id];
  const automated = track.automationLaneIds.some(id => { const lane = project.automationLanes[id]; return lane?.target.kind === 'track' && lane.pointOrder.length; });
  return <div className={'mixer-strip' + (track.kind === 'master' ? ' master' : '')} aria-busy={busy}>
    <div className="mixer-inserts">{deviceNames.slice(0, 3).map(name => <span key={name}>{name}</span>)}{deviceNames.length === 0 && <button disabled={busy} aria-label={'Add insert to ' + track.name} onClick={() => onBrowseDevices(track.id)}>＋ Insert</button>}</div>
    <div className="pan-control"><span>L</span><CommitRange aria-label={track.name + ' pan'} formatValue={value => value === 0 ? 'Center' : Math.round(Math.abs(value) * 100) + '% ' + (value < 0 ? 'left' : 'right')} min="-1" max="1" step="0.01" value={track.pan} disabled={busy} resetKey={resetKey} onFocus={() => capture('pan')} onPointerDown={() => capture('pan')} onKeyDown={captureKey('pan')} onCommit={value => scalar('pan', value)} /><span>R</span></div>
    <div className="fader-zone"><div className="channel-meter" role="img" aria-label={meter ? `${track.name} rendered peak, left ${levelDb(meter.peakL)} and right ${levelDb(meter.peakR)} dBFS` : `${track.name} rendered peak, unmeasured`} title={meter ? `L ${levelDb(meter.peakL)} / R ${levelDb(meter.peakR)} dBFS; RMS L ${levelDb(meter.rmsL)} / R ${levelDb(meter.rmsR)} dBFS` : 'No current measurement'}><i style={{ height: `${meter ? meterHeight(meter.peakL) : 0}%` }} /><i style={{ height: `${meter ? meterHeight(meter.peakR) : 0}%` }} /></div><CommitRange aria-label={track.name + ' static volume'} formatValue={value => value.toFixed(1) + ' dB'} className="vertical-fader" min="-60" max="12" step="0.1" value={track.gainDb} disabled={busy} resetKey={resetKey} onFocus={() => capture('gainDb')} onPointerDown={() => capture('gainDb')} onKeyDown={captureKey('gainDb')} onCommit={value => scalar('gainDb', value)} /><output>{track.gainDb.toFixed(1)}</output></div>
    <small className="mixer-level-readout">{meter ? levelDb(Math.max(meter.peakL, meter.peakR)) + ' dBFS' : 'Unmeasured'}</small>
    {automated && <small className="mixer-level-readout">Automation active</small>}
    <div className="mixer-buttons"><button disabled={busy} aria-label={'Mute ' + track.name} aria-pressed={track.mute} className={track.mute ? 'active mute' : ''} onClick={() => void update({ mute: !track.mute })}>M</button><button disabled={busy} aria-label={'Solo ' + track.name} aria-pressed={track.solo} className={track.solo ? 'active solo' : ''} onClick={() => void update({ solo: !track.solo })}>S</button></div>
    {(status || localBusy) && <small className="mixer-level-readout" role="status" aria-label={track.name + ' mix edit'}>{status || "Applying mix edit…"}</small>}
    <strong><span style={{ background: track.color }} />{track.name}</strong>
  </div>;
}
