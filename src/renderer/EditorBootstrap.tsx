import { useEffect, useState, type ComponentType } from 'react';

/** Mount recovery before loading App's module graph. Only the current mount may settle. */
export function EditorBootstrap() {
  const [Editor, setEditor] = useState<ComponentType>();
  const [failure, setFailure] = useState<{ error: unknown }>();
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(() => current ? import('./App') : undefined).then(module => {
      if (!current || !module) return;
      if (typeof module.App !== 'function') throw new Error('AIMuse editor is unavailable.');
      setEditor(() => module.App);
    }).catch(error => { if (current) setFailure({ error }); });
    return () => { current = false; };
  }, []);
  if (failure) throw failure.error;
  return Editor ? <Editor /> : <main className="editor-loading" role="status" aria-label="Loading editor">Loading editor…</main>;
}
