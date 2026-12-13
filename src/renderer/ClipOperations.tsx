import { useRef, useState } from 'react';
import type { AIMuseProject, Clip, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { ClipLoopControls } from './ClipLoopControls';
import { CommitNumberInput } from './CommitControls';
import { db, entity, transaction, type UiEditOptions } from './editor-helpers';

export function ClipOperations({ project, clip, onApply }: { project: AIMuseProject; clip: Clip; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const numericBase = useRef<Clip | undefined>(undefined);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const maxDuration = Number.MAX_SAFE_INTEGER - clip.startTick;
  const safeEnd = clip.durationTicks <= maxDuration;
  const apply = async (label: string, operation: ProjectOperation) => {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    try { await onApply(transaction(project, label, [operation]), { preserveRevisions: true }); }
    finally { pending.current = false; setBusy(false); setResetKey(value => value + 1); }
  };
  const move = (startTick: number) => {
    const base = numericBase.current ?? clip;
    void apply(`Move “${base.name}”`, { kind: 'clip.move', clipId: base.id, trackId: base.trackId, startTick, expectedRevision: base.revision });
  };
  const trim = (durationTicks: number) => {
    const base = numericBase.current ?? clip;
    void apply(`Trim “${base.name}”`, { kind: 'clip.trim', clipId: base.id, startTick: base.startTick, durationTicks, expectedRevision: base.revision });
  };
  const split = () => {
    if (clip.durationTicks < 2 || !safeEnd) return;
    const tick = clip.startTick + Math.floor(clip.durationTicks / 2);
    const rightClip = { ...structuredClone(clip), ...entity('clip'), name: `${clip.name} (right)` } as Clip;
    void apply(`Split “${clip.name}” at midpoint`, { kind: 'clip.split', clipId: clip.id, tick, rightClip, ...(clip.kind === 'audio' ? { preserveSource: true } : { preserveMidiState: true }), expectedRevision: clip.revision });
  };
  return <div className="property-group">
    <div className="property-heading">Clip operations</div>
    <label><span>Start</span><CommitNumberInput aria-label="Clip start tick" min={0} max={Number.MAX_SAFE_INTEGER - clip.durationTicks} step={120} integer value={clip.startTick} resetKey={resetKey} disabled={busy} onFocus={() => { numericBase.current = clip; }} onCommit={move} /></label>
    <label><span>Length</span><CommitNumberInput aria-label="Clip length ticks" min={1} max={Math.max(1, maxDuration)} step={120} integer value={clip.durationTicks} resetKey={resetKey} disabled={busy || maxDuration < 1} onFocus={() => { numericBase.current = clip; }} onCommit={trim} /></label>
    <label><span>Gain</span><output>{db(clip.gainDb)}</output></label>
    <ClipLoopControls project={project} clip={clip} onApply={onApply} />
    <button className="certifiable-action" onClick={split} disabled={busy || clip.durationTicks < 2 || !safeEnd} aria-label={`Split ${clip.name} at midpoint`}>Split at midpoint</button>
    {!safeEnd && <small className="certifiable-hint" role="status">This clip ends beyond exact tick arithmetic. Move it earlier or shorten it before splitting.</small>}
    <small className="certifiable-hint">Start commits a move; Length commits a trim. Each action is one attributed transaction and can be undone. If the clip changes while you edit, retry from its updated values.</small>
  </div>;
}
