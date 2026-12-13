import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { AIMuseProject, AudioClip, DrumRackVelocityLayer, SamplerInstrument, SamplerKeyZone } from '@aimuse/core';
import { sourceWaveformPeaks, type AudioWaveform, type ProcessedAudioWaveform } from '../common/audio-waveform';

type State = { status: 'idle' | 'pending' } | { status: 'ready'; data: AudioWaveform } | { status: 'error'; error: string };
const IDLE: State = { status: 'idle' };
const entries = new Map<string, State>();
const listeners = new Map<string, Set<() => void>>();
function publish(key: string, state: State) {
  entries.set(key, state); listeners.get(key)?.forEach(listener => listener());
  if (entries.size > 128) for (const [oldKey, value] of entries) {
    if (oldKey !== key && value.status !== 'pending' && !listeners.get(oldKey)?.size) entries.delete(oldKey);
    if (entries.size <= 128) break;
  }
}
function useWaveform(project: AIMuseProject, assetId: string) {
  const asset = project.assets[assetId];
  const projectId = project.id;
  const assetRevision = asset?.revision; const assetSha256 = asset?.sha256;
  const key = JSON.stringify([projectId, assetId, assetRevision, assetSha256]);
  const subscribe = useCallback((listener: () => void) => {
    let set = listeners.get(key); if (!set) { set = new Set(); listeners.set(key, set); } set.add(listener);
    return () => { set.delete(listener); if (!set.size) listeners.delete(key); };
  }, [key]);
  const state = useSyncExternalStore(subscribe, useCallback(() => entries.get(key) ?? IDLE, [key]));
  const load = useCallback((force = false) => {
    const current = entries.get(key);
    if (current?.status === 'pending' || (!force && current)) return;
    publish(key, { status: 'pending' });
    void window.aimuse.audioWaveform(projectId, assetId).then(data => {
      if (data.projectId !== projectId || data.assetId !== assetId || data.assetRevision !== assetRevision || data.assetSha256 !== assetSha256) throw new Error('The selected source changed. Refresh its waveform.');
      if (data.sourceSha256.toLowerCase() !== assetSha256?.toLowerCase()) throw new Error('WAV bytes changed. Reimport the source before playback or waveform display.');
      publish(key, { status: 'ready', data });
    }).catch(error => publish(key, { status: 'error', error: error instanceof Error ? error.message : String(error) }));
  }, [key, projectId, assetId, assetRevision, assetSha256]);
  useEffect(() => { load(); }, [load]);
  return { state, reload: () => load(true) };
}

export function ProcessedClipWaveform({ project, clip }: { project: AIMuseProject; clip: AudioClip }) {
  const asset = project.assets[clip.assetId];
  const projectId = project.id; const projectRevision = project.revision; const clipId = clip.id; const clipRevision = clip.revision; const assetId = clip.assetId; const assetRevision = asset?.revision; const assetSha256 = asset?.sha256;
  const key = JSON.stringify(['processed', projectId, projectRevision, clipId, clipRevision, assetId, assetRevision, assetSha256]);
  const subscribe = useCallback((listener: () => void) => { let set = listeners.get(key); if (!set) { set = new Set(); listeners.set(key, set); } set.add(listener); return () => { set.delete(listener); if (!set.size) listeners.delete(key); }; }, [key]);
  const state = useSyncExternalStore(subscribe, useCallback(() => entries.get(key) ?? IDLE, [key]));
  const load = useCallback((force = false) => {
    const current = entries.get(key); if (current?.status === 'pending' || (!force && current)) return;
    if (assetRevision === undefined || !assetSha256) { publish(key, { status: 'error', error: 'Audio source is unavailable.' }); return; }
    publish(key, { status: 'pending' });
    void window.aimuse.processedAudioWaveform({ projectId, expectedProjectRevision: projectRevision, clipId, expectedClipRevision: clipRevision, expectedAssetRevision: assetRevision, expectedAssetSha256: assetSha256 }).then(data => {
      if (data.projectId !== projectId || data.projectRevision !== projectRevision || data.clipId !== clipId || data.clipRevision !== clipRevision || data.assetId !== assetId || data.assetRevision !== assetRevision || data.assetSha256 !== assetSha256 || data.sourceSha256?.toLowerCase() !== assetSha256.toLowerCase()) throw new Error('Processed waveform no longer matches this clip/source. Refresh it.');
      if (!Number.isSafeInteger(data.frames) || data.frames < 1 || !Number.isSafeInteger(data.framesPerBin) || data.framesPerBin < 1 || !Array.isArray(data.peaks) || data.peaks.length > 1024 || data.peaks.length !== Math.ceil(data.frames / data.framesPerBin) || data.peaks.some(peak => !Number.isFinite(peak) || peak < 0)) throw new Error('Processed waveform returned invalid frame/peak data. Refresh it.');
      publish(key, { status: 'ready', data });
    }).catch(error => publish(key, { status: 'error', error: error instanceof Error ? error.message : String(error) }));
  }, [key, projectId, projectRevision, clipId, clipRevision, assetId, assetRevision, assetSha256]);
  useEffect(() => { load(); }, [load]);
  const data = state.status === 'ready' ? state.data as ProcessedAudioWaveform : undefined;
  const peaks = data ? sourceWaveformPeaks(data, { sourceStartSample: 0, sourceDurationSamples: data.frames, reverse: false }, 180) : undefined;
  const warnings = data && Array.isArray(data.warnings) ? data.warnings.filter((warning): warning is string => typeof warning === 'string') : [];
  return <div className="audio-processed-wave" role="figure" aria-label="Processed clip waveform">
    <div className="audio-detail-wave" title="Rendered clip samples after source bounds, gain, fades, reverse, repitch and loops; before track devices, faders and mixing">
      {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span className="waveform-state">{state.status === 'error' ? state.error : 'Rendering processed waveform…'}</span>}
      <span className="source-waveform-caption">Clip timeline · after clip processing{data ? ` · ${data.sampleRate.toLocaleString()} Hz` : ''}</span>
      <button className="waveform-refresh" disabled={state.status === 'pending'} onClick={() => load(true)}>Refresh processed waveform</button>
    </div>
    <p className="audio-edit-hint">Before track effects and mixing{data ? ` · ${data.frames.toLocaleString()} frames · peak ${Math.max(...data.peaks).toFixed(3)}` : ''}.</p>
    {warnings.length > 0 && <details className="audio-waveform-notes"><summary>Processed waveform notes</summary>{warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details>}
  </div>;
}

export function SourceWaveform({ project, clip, detail = false, children }: { project: AIMuseProject; clip: AudioClip; detail?: boolean; children?: ReactNode }) {
  const { state, reload } = useWaveform(project, clip.assetId);
  const peaks = state.status === 'ready' ? sourceWaveformPeaks(state.data, clip, detail ? 180 : 54) : undefined;
  const error = state.status === 'error' ? state.error : state.status === 'ready' && !peaks ? 'The source selection is outside the WAV.' : undefined;
  return <div className={detail ? 'audio-detail-wave' : 'clip-waveform'} title={error ?? 'Approximate source envelope before clip gain, fades, looping and repitch'} role={detail ? 'figure' : undefined} aria-label={detail ? 'Source audio waveform' : undefined}>
    {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span className="waveform-state">{error ? detail ? error : 'Waveform unavailable' : 'Loading waveform…'}</span>}
    {detail && <><span className="source-waveform-caption">Source selection · before clip processing{state.status === 'ready' ? ` · ${state.data.sampleRate.toLocaleString()} Hz` : ''}</span><button className="waveform-refresh" disabled={state.status === 'pending'} onClick={reload}>Refresh waveform</button></>}
    {children}
  </div>;
}

export function SamplerWaveform({ project, settings, name }: { project: AIMuseProject; settings: SamplerInstrument; name: string }) {
  const { state, reload } = useWaveform(project, settings.assetId);
  const start = settings.sourceStartSample ?? 0;
  const duration = settings.sourceDurationSamples ?? (state.status === 'ready' ? state.data.frames - start : 0);
  const peaks = state.status === 'ready' ? sourceWaveformPeaks(state.data, { sourceStartSample: start, sourceDurationSamples: duration, reverse: settings.reverse ?? false }, 64) : undefined;
  const error = state.status === 'error' ? state.error : state.status === 'ready' && !peaks ? 'The source selection is outside the WAV.' : undefined;
  const base = Boolean(settings.keyZones?.length);
  return <figure className="sampler-waveform" aria-label={`${name} ${base ? 'base ' : ''}source waveform`}>
    <div className="sampler-waveform-bars" title="Approximate selected source peaks before pitch, gain and envelope">
      {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span>{error ?? 'Loading waveform…'}</span>}
    </div>
    <figcaption>{base ? 'Base source' : 'Source'} peaks{peaks && state.status === 'ready' ? ` · ${(duration / state.data.sampleRate * 1000).toFixed(1)} ms` : ''} · {settings.reverse ? 'reverse' : 'forward'}{settings.loopEnabled ? ' · looping' : ''}</figcaption>
    <button disabled={state.status === 'pending'} onClick={reload}>Refresh sample waveform</button>
  </figure>;
}

export function SamplerZoneWaveform({ project, zone, name }: { project: AIMuseProject; zone: SamplerKeyZone; name: string }) {
  const { state, reload } = useWaveform(project, zone.assetId);
  const start = zone.sourceStartSample ?? 0;
  const duration = zone.sourceDurationSamples ?? (state.status === 'ready' ? state.data.frames - start : 0);
  const peaks = state.status === 'ready' ? sourceWaveformPeaks(state.data, { sourceStartSample: start, sourceDurationSamples: duration, reverse: zone.reverse ?? false }, 64) : undefined;
  const error = state.status === 'error' ? state.error : state.status === 'ready' && !peaks ? 'The source selection is outside the WAV.' : undefined;
  return <figure className="sampler-waveform" aria-label={name + ' source waveform'}>
    <div className="sampler-waveform-bars" title="Approximate selected source peaks before zone processing">
      {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span>{error ?? 'Loading waveform…'}</span>}
    </div>
    <figcaption>Zone source peaks{peaks && state.status === 'ready' ? ` · ${(duration / state.data.sampleRate * 1000).toFixed(1)} ms · frames ${start}–${start + duration} (end excluded)` : ''} · {zone.reverse ? 'reverse' : 'forward'}{zone.loopEnabled ? ' · looping' : ''}</figcaption>
    <figcaption>Before zone Level, Tune, envelope, crossfade and repeated looping.</figcaption>
    <button disabled={state.status === 'pending'} onClick={reload}>Refresh zone waveform</button>
  </figure>;
}

/** Read-only original layer WAV, before note, rack, pad or layer processing. */
export function DrumLayerWaveform({ project, layer, name }: { project: AIMuseProject; layer: DrumRackVelocityLayer; name: string }) {
  const { state, reload } = useWaveform(project, layer.assetId);
  const peaks = state.status === 'ready' ? sourceWaveformPeaks(state.data, { sourceStartSample: 0, sourceDurationSamples: state.data.frames, reverse: false }, 64) : undefined;
  const error = state.status === 'error' ? state.error : state.status === 'ready' && !peaks ? 'Layer source peaks are unavailable for this WAV.' : undefined;
  return <figure className="sampler-waveform" aria-label={name + ' source waveform'}>
    <div className="sampler-waveform-bars" title="Approximate original whole-WAV peaks before note or layer processing">
      {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span>{error ?? 'Loading waveform…'}</span>}
    </div>
    <figcaption>Layer WAV source peaks{peaks && state.status === 'ready' ? ` · ${(state.data.frames / state.data.sampleRate * 1000).toFixed(1)} ms · frames 0–${state.data.frames} (end excluded)` : ''}</figcaption>
    <figcaption>Before note velocity/controllers, rack/pad/layer Level and Tune, and choke.</figcaption>
    <button disabled={state.status === 'pending'} onClick={reload}>Refresh layer waveform</button>
  </figure>;
}

/** Read-only original base WAV, before note, rack, pad or layer processing. */
export function DrumPadWaveform({ project, assetId, name }: { project: AIMuseProject; assetId: string; name: string }) {
  const { state, reload } = useWaveform(project, assetId);
  const peaks = state.status === 'ready' ? sourceWaveformPeaks(state.data, { sourceStartSample: 0, sourceDurationSamples: state.data.frames, reverse: false }, 64) : undefined;
  const error = state.status === 'error' ? state.error : state.status === 'ready' && !peaks ? 'Base source peaks are unavailable for this WAV.' : undefined;
  return <figure className="sampler-waveform" aria-label={name + ' source waveform'}>
    <div className="sampler-waveform-bars" title="Approximate original whole-WAV peaks before note or pad processing">
      {peaks ? peaks.map((peak, index) => <i key={index} style={{ height: `${Math.min(1, peak) * 90}%` }} />) : <span>{error ?? 'Loading waveform…'}</span>}
    </div>
    <figcaption>Base WAV source peaks{peaks && state.status === 'ready' ? ` · ${(state.data.frames / state.data.sampleRate * 1000).toFixed(1)} ms · frames 0–${state.data.frames} (end excluded)` : ''}</figcaption>
    <figcaption>Before note velocity/controllers, rack/pad/layer Level and Tune, and choke.</figcaption>
    <button disabled={state.status === 'pending'} onClick={reload}>Refresh base waveform</button>
  </figure>;
}
