import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, AudioClip } from '@aimuse/core';
import type { AudioTrimRequest, AudioTrimResult } from '../common/audio-source-trim';
import { audioSourceRegion, audioTrimSourceChange, captureAudioEdit, type AudioClipChanges, type AudioEditSnapshot } from './audio-clip-edits';

type TrimState = { status: 'idle' | 'pending' } | { status: 'ready'; base: AudioEditSnapshot; result: AudioTrimResult } | { status: 'error'; error: string };
export function AudioSourceTrimControls({ project, clip, busy, onApplyTrim }: { project: AIMuseProject; clip: AudioClip; busy: boolean; onApplyTrim(base: AudioEditSnapshot, changes: AudioClipChanges): Promise<void> }) {
  const [threshold, setThreshold] = useState('-60'); const [pre, setPre] = useState('5'); const [post, setPost] = useState('10');
  const alive = useRef(true);
  const base = captureAudioEdit(project, clip); const region = audioSourceRegion(base);
  const scope = JSON.stringify([base, threshold, pre, post]); const subject = useMemo(() => ({ scope }), [scope]); const owner = useRef(subject); const pending = useRef<object | undefined>(undefined);
  const [stored, setStored] = useState<{ subject: object; state: TrimState }>();
  const state: TrimState = stored?.subject === subject ? stored.state : { status: 'idle' };
  const setState = (state: TrimState) => setStored({ subject, state });
  useLayoutEffect(() => { owner.current = subject; pending.current = undefined; }, [subject]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; pending.current = undefined; }; }, []);
  const options = { thresholdDb: Number(threshold), preRollMilliseconds: Number(pre), postRollMilliseconds: Number(post) };
  const valid = [threshold, pre, post].every(value => value.trim().length > 0) && Object.values(options).every(Number.isFinite) && options.thresholdDb >= -120 && options.thresholdDb <= 0 && options.preRollMilliseconds >= 0 && options.postRollMilliseconds >= 0;
  const find = () => {
    if (pending.current || busy || !valid || !region.valid || base.assetRevision === undefined || !base.assetSha256 || !base.sourceSampleRate || !base.sourceChannels) return;
    const request: AudioTrimRequest = { projectId: project.id, assetId: clip.assetId, expectedAssetRevision: base.assetRevision, expectedAssetSha256: base.assetSha256, sourceStartFrame: region.start, sourceEndFrame: region.end, ...options };
    const token = {}; pending.current = token; setState({ status: 'pending' });
    const owns = () => alive.current && pending.current === token && owner.current === subject;
    void window.aimuse.findAudioSourceTrim(request).then(result => {
      if (!owns()) return;
      if (!result?.request || (Object.keys(request) as Array<keyof AudioTrimRequest>).some(key => result.request[key] !== request[key])) throw new Error('Audio trim reply does not match this request. Find a new proposal.');
      audioTrimSourceChange(base, result); pending.current = undefined; setState({ status: 'ready', base, result });
    }).catch(error => { if (owns()) { pending.current = undefined; setState({ status: 'error', error: error instanceof Error ? error.message : String(error) }); } });
  };
  const apply = async () => {
    if (busy || state.status !== 'ready' || pending.current) return;
    try { const changes = audioTrimSourceChange(state.base, state.result); if (!changes) return; await onApplyTrim(state.base, changes); if (alive.current && owner.current === subject) setState({ status: 'idle' }); }
    catch (error) { if (alive.current && owner.current === subject) setState({ status: 'error', error: error instanceof Error ? error.message : String(error) }); }
  };
  const trim = state.status === 'ready' ? state.result.trim : undefined;
  const changed = trim && (trim.startFrame !== region.start || trim.endFrame !== region.end);
  const message = state.status === 'error' ? state.error : state.status === 'pending' ? 'Finding quiet edges…' : state.status === 'ready' ? trim ? `Proposed source frames ${trim.startFrame}–${trim.endFrame} (end excluded). ${trim.startFrame - region.start} leading and ${region.end - trim.endFrame} trailing frames removed.` : 'No source samples meet the threshold. Source range is unchanged.' : 'Find quiet edges, then review and apply the proposed source range.';
  return <div className="audio-source-trim" role="group" aria-label="Quiet-edge source trim" aria-busy={state.status === 'pending'}>
    <label>Threshold<input aria-label="Trim threshold dBFS" type="number" min={-120} max={0} step="any" value={threshold} disabled={busy || state.status === 'pending'} onChange={event => setThreshold(event.target.value)} /><span>dBFS</span></label>
    <label>Before<input aria-label="Trim pre-roll milliseconds" type="number" min={0} step="any" value={pre} disabled={busy || state.status === 'pending'} onChange={event => setPre(event.target.value)} /><span>ms</span></label>
    <label>After<input aria-label="Trim post-roll milliseconds" type="number" min={0} step="any" value={post} disabled={busy || state.status === 'pending'} onChange={event => setPost(event.target.value)} /><span>ms</span></label>
    <button disabled={busy || state.status === 'pending' || !valid || !region.valid || !base.sourceSampleRate || !base.sourceChannels} onClick={find}>Find quiet edges</button>
    <button disabled={busy || !changed} onClick={() => void apply()}>Apply source trim</button>
    <p role="status" aria-label="Audio source trim status">{message}</p>
  </div>;
}
