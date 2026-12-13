import { useEffect, useRef, useState } from 'react';

type PlaybackAction = 'play' | 'pause' | 'stop';
interface PlaybackRequest { action: PlaybackAction }
interface Attachment { projectId?: string; request?: PlaybackRequest }
interface Feedback { attachment: Attachment; pending?: PlaybackAction; message: string }

/** Owns editor feedback; transport state continues to arrive through workspace events. */
export function usePlaybackRequests(projectId: string | undefined, notify: (message: string) => void) {
  const current = useRef<Attachment>({ projectId });
  if (current.current.projectId !== projectId) current.current = { projectId };
  const attachment = current.current;
  const mounted = useRef(true);
  const [feedback, setFeedback] = useState<Feedback>({ attachment, message: '' });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const request = async (action: PlaybackAction) => {
    if (!mounted.current || current.current !== attachment || (!projectId && action !== 'stop')) return;
    const pending = attachment.request?.action;
    if ((action === 'stop' && pending === 'stop') || (action !== 'stop' && pending && pending !== 'stop')) return;
    const owned = { action };
    // Stop and a subsequent start supersede local feedback without waiting for old work.
    attachment.request = owned;
    const isCurrent = () => mounted.current && current.current === attachment && attachment.request === owned;
    setFeedback({ attachment, pending: action, message: action === 'play' ? 'Preparing playback…' : action === 'pause' ? 'Pausing playback…' : 'Stopping playback…' });
    let message = '';
    try { await window.aimuse.transport(action); }
    catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      const label = action === 'play' ? 'Play' : action === 'pause' ? 'Pause' : 'Stop';
      message = `${label} failed: ${reason} Choose ${label} to try again.`;
      if (isCurrent()) notify(reason);
    }
    finally {
      if (isCurrent()) {
        attachment.request = undefined;
        setFeedback({ attachment, message });
      }
    }
  };

  const visible = feedback.attachment === attachment ? feedback : undefined;
  return { request, busy: visible?.pending === 'play' || visible?.pending === 'pause', stopBusy: visible?.pending === 'stop', status: visible?.message ?? '' };
}
