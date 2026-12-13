import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIMuseProject, AudioClip, ProjectTransaction } from '@aimuse/core';
import { ProcessedClipWaveform, SourceWaveform } from './AudioWaveform';
import { AudioSourceTrimControls } from './AudioSourceTrimControls';
import { CommitNumberInput, CommitRange } from './CommitControls';
import { audioClipEdit, audioCueSourceChange, audioEmbeddedLoopChange, audioSlipSourceChange, audioSourceChange, audioSourceRegion, captureAudioEdit, type AudioClipChanges, type AudioEditSnapshot } from './audio-clip-edits';
import type { UiEditOptions } from './editor-helpers';
import { SourceCueEditor } from './SourceCueEditor';
import type { useProjectEntityCommands } from './use-project-entity-commands';

type AudioControl = 'sourceStart' | 'sourceEnd' | 'sourceSlip' | 'embeddedLoop' | 'gainRange' | 'gainNumber' | 'transposeSemitones' | 'fadeIn' | 'fadeOut';

export function AudioClipEditor({ project, clip, onApply, notify, cueCommands }: {
  project: AIMuseProject; clip: AudioClip;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  notify(message: string): void;
  cueCommands: ReturnType<typeof useProjectEntityCommands>;
}) {
  const [waveformView, setWaveformView] = useState<'source' | 'processed'>('source');
  const [cueSelection, setCueSelection] = useState<{ assetId: string; id: string }>();
  const cueActivation = useRef<{ base: AudioEditSnapshot; id: number } | undefined>(undefined);
  const controlBases = useRef<Partial<Record<AudioControl, AudioEditSnapshot>>>({});
  const pending = useRef(false); const mounted = useRef(true);
  const [applying, setBusy] = useState(false); const [resetKey, setResetKey] = useState(0);
  const busy = applying || cueCommands.busy(clip.assetId);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const capture = (control: AudioControl) => { controlBases.current[control] = captureAudioEdit(project, clip); };
  const captureKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) capture('gainRange');
  };
  const current = captureAudioEdit(project, clip);
  const region = audioSourceRegion(current);
  const sampleLoop = current.sampleLoop;
  const sampleCues = current.sampleCues;
  const selectedCueId = cueSelection?.assetId === clip.assetId ? cueSelection.id : '';
  const selectedCue = sampleCues?.find(point => String(point.id) === selectedCueId);
  const captureCue = () => { if (selectedCue) cueActivation.current = { base: captureAudioEdit(project, clip), id: selectedCue.id }; };
  const useCue = () => {
    if (pending.current) return;
    const activation = cueActivation.current ?? (selectedCue ? { base: current, id: selectedCue.id } : undefined); cueActivation.current = undefined;
    if (!activation) return;
    try { void update('Use imported cue as source start', audioCueSourceChange(activation.base, activation.id), activation.base); }
    catch (cause) { notify(cause instanceof Error ? cause.message : 'Audio source cue edit failed.'); setResetKey(value => value + 1); }
  };
  const update = async (label: string, changes: AudioClipChanges, base = current) => {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    try { await onApply(audioClipEdit(project, base, label, changes), { preserveRevisions: true }); }
    catch (cause) { if (mounted.current) notify(cause instanceof Error ? cause.message : 'Audio edit failed. Retry from the current values.'); }
    finally {
      pending.current = false; controlBases.current = {};
      if (mounted.current) { setBusy(false); setResetKey(value => value + 1); }
    }
  };
  const source = (edge: 'start' | 'end' | 'reset' | 'embedded', value = 0) => {
    if (pending.current) return;
    const base = edge === 'reset' ? current : controlBases.current[edge === 'embedded' ? 'embeddedLoop' : edge === 'start' ? 'sourceStart' : 'sourceEnd'] ?? current;
    try { void update(edge === 'embedded' ? 'Use embedded loop source' : 'Set audio source range', edge === 'embedded' ? audioEmbeddedLoopChange(base) : audioSourceChange(base, edge, value), base); }
    catch (cause) { notify(cause instanceof Error ? cause.message : 'Audio source edit failed.'); setResetKey(value => value + 1); }
  };
  const scalar = (key: 'gainDb' | 'transposeSemitones', label: string, value: number, control: AudioControl) => {
    void update(label, { [key]: value }, controlBases.current[control] ?? current);
  };
  const slip = (start: number) => {
    if (pending.current) return;
    const base = controlBases.current.sourceSlip ?? current;
    try { const changes = audioSlipSourceChange(base, start); if (changes) void update('Slip audio source', changes, base); }
    catch (cause) { notify(cause instanceof Error ? cause.message : 'Audio source slip failed.'); setResetKey(value => value + 1); }
  };
  const fade = (key: 'fadeIn' | 'fadeOut', value: number) => {
    const base = controlBases.current[key] ?? current;
    void update('Set ' + (key === 'fadeIn' ? 'fade in' : 'fade out'), { [key]: { ...base.clip[key], durationTicks: value } }, base);
  };
  const overlappingFades = clip.fadeIn.durationTicks + clip.fadeOut.durationTicks > clip.durationTicks;
  return <div className="audio-editor" aria-busy={busy}>
    <div className="editor-actionbar"><strong>{clip.name}</strong><span className="action-separator" />
      <button disabled={busy} aria-pressed={clip.reverse} onClick={() => void update('Reverse audio', { reverse: !clip.reverse })} className={clip.reverse ? 'active' : ''}>Reverse</button>
      <button onClick={() => void update('Transpose audio', { transposeSemitones: Math.max(-48, clip.transposeSemitones - 1) })} disabled={busy || clip.transposeSemitones <= -48}>− Semitone</button>
      <button onClick={() => void update('Transpose audio', { transposeSemitones: Math.min(48, clip.transposeSemitones + 1) })} disabled={busy || clip.transposeSemitones >= 48}>+ Semitone</button>
      <span className="scale-pill">{clip.stretchMode === 'repitch' ? 'Repitch · speed follows pitch' : 'Legacy stretch mode'}</span>
      {clip.stretchMode !== 'repitch' && <button disabled={busy} onClick={() => void update('Use supported repitch mode', { stretchMode: 'repitch' })}>Use repitch</button>}
      {busy && <span role="status">Applying audio edit…</span>}
    </div>
    <div className="audio-waveform-views" role="group" aria-label="Audio waveform view"><button aria-pressed={waveformView === 'source'} onClick={() => setWaveformView('source')}>Source waveform</button><button aria-pressed={waveformView === 'processed'} onClick={() => setWaveformView('processed')}>Processed waveform</button></div>
    {waveformView === 'source' ? <SourceWaveform project={project} clip={clip} detail><div className="audio-zero" /></SourceWaveform> : <ProcessedClipWaveform project={project} clip={clip} />}
    <div className="audio-source-controls" role="group" aria-label="Audio source region">
      <label>Start frame<CommitNumberInput aria-label="Audio source start frame" integer min={0} max={region.valid ? region.end - 1 : 0} value={region.start} disabled={busy || !region.valid} resetKey={resetKey} onFocus={() => capture('sourceStart')} onCommit={value => source('start', value)} /></label>
      <label>End frame<CommitNumberInput aria-label="Audio source end frame" integer min={region.start + 1} max={region.frames} value={region.end} disabled={busy || !region.valid} resetKey={resetKey} onFocus={() => capture('sourceEnd')} onCommit={value => source('end', value)} /></label>
      <button disabled={busy || !region.hasFrames || (region.start === 0 && region.end === region.frames)} onClick={() => source('reset')}>Reset source range</button>
      {sampleLoop && <button disabled={busy || !region.hasFrames || (region.start === sampleLoop.startFrame && region.end === sampleLoop.endFrame)} onPointerDown={() => capture('embeddedLoop')} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) capture('embeddedLoop'); }} onClick={() => source('embedded')}>Use embedded loop source</button>}
      <small>{region.hasFrames ? 'Source frames; end excluded. ' + region.frames!.toLocaleString() + ' total.' : 'WAV frame metadata is required for source trimming.'}</small>
    </div>
    <div className="audio-source-controls" role="group" aria-label="Audio source slip">
      <label>Slip start frame<CommitNumberInput aria-label="Audio slip source start frame" aria-describedby={'audio-slip-hint-' + clip.id} integer min={0} max={region.valid ? region.frames! - clip.sourceDurationSamples : 0} value={region.start} disabled={busy || !region.valid || region.frames === clip.sourceDurationSamples} resetKey={resetKey} onFocus={() => capture('sourceSlip')} onCommit={slip} /></label>
      <small id={'audio-slip-hint-' + clip.id}>{region.valid ? region.frames === clip.sourceDurationSamples ? 'Whole source selected; trim its edges before slipping.' : `Move the source window; keep its ${clip.sourceDurationSamples.toLocaleString()} frames and timeline timing.` : 'A valid source window and WAV frame metadata are required.'}</small>
    </div>
    {sampleCues?.length ? <div className="audio-source-controls audio-cue-controls" role="group" aria-label="Imported WAV cues">
      <label>Source cue<select aria-label="Audio source cue" value={selectedCueId} disabled={busy} onChange={event => { cueActivation.current = undefined; setCueSelection({ assetId: clip.assetId, id: event.target.value }); }}><option value="">Choose cue</option>{sampleCues.map(point => <option key={point.id} value={String(point.id)}>{point.label ?? 'Cue ' + point.id} · frame {point.frame} · ID {point.id}</option>)}</select></label>
      <button disabled={busy || !region.valid || !selectedCue || selectedCue.frame >= region.end || selectedCue.frame === region.start} onPointerDown={captureCue} onKeyDown={event => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) captureCue(); }} onClick={useCue}>Use cue as start</button>
      <small className="audio-cue-detail">{selectedCue ? `Cue ${selectedCue.id}: ${selectedCue.label ?? 'Unlabelled'} · source frame ${selectedCue.frame}. ` : `${sampleCues.length} imported source ${sampleCues.length === 1 ? 'cue' : 'cues'} in file order. `}End frame stays {region.end}; choose a cue before it.{selectedCue?.frame === region.start ? ' This cue is already the source start.' : ''}</small>
      <SourceCueEditor key={project.id + ':' + clip.assetId + ':' + (selectedCue?.id ?? 'empty')} project={project} assetId={clip.assetId} cueId={selectedCue?.id} disabled={applying} commands={cueCommands} onApply={onApply} />
    </div> : null}
    {sampleLoop && <p className="audio-edit-hint">Embedded forward infinite loop: source frames {sampleLoop.startFrame}–{sampleLoop.endFrame} (end excluded). Choose source bounds explicitly to use this region.</p>}
    {region.hasFrames && !region.valid && <p className="audio-edit-hint">This source range is outside the recorded WAV. Reset the source range or reimport the WAV.</p>}
    <div className="audio-fade-ranges" role="img" aria-label={'Fade ranges across ' + clip.durationTicks + ' clip ticks: in ' + clip.fadeIn.durationTicks + ', out ' + clip.fadeOut.durationTicks}>
      <small>Fade ranges · {clip.durationTicks} clip ticks</small>
      <span className="audio-fade-range in" style={{ width: String(Math.min(100, clip.fadeIn.durationTicks / clip.durationTicks * 100)) + '%' }} />
      <span className="audio-fade-range out" style={{ width: String(Math.min(100, clip.fadeOut.durationTicks / clip.durationTicks * 100)) + '%' }} />
    </div>
    <AudioSourceTrimControls project={project} clip={clip} busy={busy} onApplyTrim={(base, changes) => update('Trim quiet source edges', changes, base)} />
    <div className="clip-properties">
      <div className="clip-gain"><span>Gain</span><CommitRange aria-label="Audio clip gain slider" min="-120" max="24" step="0.1" value={clip.gainDb} disabled={busy} resetKey={resetKey} onFocus={() => capture('gainRange')} onPointerDown={() => capture('gainRange')} onKeyDown={captureKey} onCommit={value => scalar('gainDb', 'Set clip gain', value, 'gainRange')} /><CommitNumberInput aria-label="Audio clip gain dB" min={-120} max={24} step="any" value={clip.gainDb} disabled={busy} resetKey={resetKey} onFocus={() => capture('gainNumber')} onCommit={value => scalar('gainDb', 'Set clip gain', value, 'gainNumber')} /><span>dB</span></div>
      <label>Pitch<CommitNumberInput aria-label="Audio clip pitch semitones" min={-48} max={48} step="any" value={clip.transposeSemitones} disabled={busy} resetKey={resetKey} onFocus={() => capture('transposeSemitones')} onCommit={value => scalar('transposeSemitones', 'Transpose audio', value, 'transposeSemitones')} /><span>st</span></label>
      {(['fadeIn', 'fadeOut'] as const).map(key => {
        const label = key === 'fadeIn' ? 'Fade in' : 'Fade out';
        return <div className="clip-fade-controls" key={key}><label>{label}<CommitNumberInput aria-label={label + ' ticks'} integer min={0} max={Number.MAX_SAFE_INTEGER} value={clip[key].durationTicks} disabled={busy} resetKey={resetKey} onFocus={() => capture(key)} onCommit={value => fade(key, value)} /><span>ticks</span></label><select aria-label={label + ' curve'} value={clip[key].curve} disabled={busy} onChange={event => void update('Set ' + label.toLowerCase() + ' curve', { [key]: { ...clip[key], curve: event.target.value as AudioClip['fadeIn']['curve'] } })}><option value="linear">Linear</option><option value="equal-power">Equal power</option><option value="s-curve">S curve</option></select></div>;
      })}
    </div>
    <p className="audio-edit-hint">Source trimming keeps the timeline position and length. Playback stops at the selected source end; a longer clip can contain silence.</p>
    {overlappingFades && <p className="audio-edit-hint">Fades overlap; their gains multiply.</p>}
    {clip.fadeIn.durationTicks > clip.durationTicks && <p className="audio-edit-hint">Fade in extends beyond this clip and does not reach full level.</p>}
    {clip.fadeOut.durationTicks > clip.durationTicks && <p className="audio-edit-hint">Fade out starts at the clip start when its length exceeds the clip.</p>}
  </div>;
}
