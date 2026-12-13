import { useRef, useState } from 'react';
import type { AIMuseProject, Clip, ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { clipLoopChanges, transaction, type UiEditOptions } from './editor-helpers';

export function ClipLoopControls({ project, clip, onApply }: { project: AIMuseProject; clip: Clip; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const numericBase = useRef<Clip | undefined>(undefined);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const update = async (changes: Partial<Pick<Clip, 'loopEnabled' | 'loopLengthTicks'>>, base = clip) => {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    try {
      await onApply(transaction(project, 'Edit clip loop', [{ kind: 'clip.update', clipId: base.id, changes, expectedRevision: base.revision }]), { preserveRevisions: true });
    } finally {
      pending.current = false; setBusy(false); setResetKey(value => value + 1);
    }
  };
  return <>
    <label><span>Loop</span><input type="checkbox" checked={clip.loopEnabled} disabled={busy} onChange={event => void update(clipLoopChanges(clip, event.target.checked))} /></label>
    {clip.loopEnabled && <>
      <label><span>Loop ticks</span><CommitNumberInput aria-label="Clip loop length ticks" min={1} max={Number.MAX_SAFE_INTEGER} step={1} integer value={clip.loopLengthTicks ?? clip.durationTicks} resetKey={resetKey} disabled={busy} onFocus={() => { numericBase.current = clip; }} onCommit={loopLengthTicks => void update({ loopLengthTicks }, numericBase.current ?? clip)} /></label>
      {clip.loopLengthTicks === undefined && <small className="certifiable-hint" role="status">No loop length is saved. Set one before playback.</small>}
      <button className="certifiable-action" disabled={busy} onClick={() => void update({ loopLengthTicks: clip.durationTicks })}>Use clip length for loop</button>
      <small className="certifiable-hint">{clip.loopLengthTicks === undefined ? 'The field suggests the current clip length. ' : ''}960 ticks = one quarter note. Extend Length for more repeats. {clip.kind === 'midi' ? 'Notes beyond the cycle stay saved but silent; voices restart each cycle.' : 'Each cycle restarts the selected source. Short cycles crop its tail; seams have no crossfade.'}</small>
    </>}
  </>;
}
