import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

interface PreviewScope { projectId: string }
interface PreviewRequest { scope: PreviewScope; id: string; audio: HTMLAudioElement }

export function useMediaPreview(projectId: string, previewIds: readonly string[], notify: (message: string) => void) {
  const scope = useMemo(() => ({ projectId }), [projectId]);
  const owner = useRef(scope);
  const available = useRef(previewIds);
  const current = useRef<PreviewRequest | undefined>(undefined);
  const [playing, setPlaying] = useState<PreviewRequest>();
  const retire = useCallback((request: PreviewRequest) => {
    if (current.current === request) current.current = undefined;
    request.audio.onended = null; request.audio.onerror = null; request.audio.pause();
    setPlaying(previous => previous === request ? undefined : previous);
  }, []);
  useLayoutEffect(() => {
    owner.current = scope;
    return () => { const request = current.current; if (request?.scope === scope) retire(request); };
  }, [scope, retire]);
  useLayoutEffect(() => {
    available.current = previewIds;
    const request = current.current;
    if (request && !previewIds.includes(request.id)) retire(request);
  }, [previewIds, retire]);
  const toggle = (id: string, url: string, loop = false) => {
    if (owner.current !== scope || !available.current.includes(id)) return;
    const previous = current.current;
    if (previous) { retire(previous); if (previous.scope === scope && previous.id === id) return; }
    const request: PreviewRequest = { scope, id, audio: new Audio(url) };
    request.audio.loop = loop;
    current.current = request; setPlaying(request);
    const ownsRequest = () => current.current === request && owner.current === scope;
    const fail = (message: string) => { if (ownsRequest()) { retire(request); notify(message); } };
    request.audio.onended = () => { if (ownsRequest()) retire(request); };
    request.audio.onerror = () => fail('Audio preview could not be played.');
    try {
      void request.audio.play().then(() => {
        // A retired start may still settle. Pause its own element without
        // changing the replacement request or its feedback.
        if (!ownsRequest()) request.audio.pause();
      }).catch(cause => fail(cause instanceof Error ? cause.message : String(cause)));
    } catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); }
  };
  return { playingId: playing?.scope === scope ? playing.id : undefined, toggle };
}
