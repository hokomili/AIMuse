/** Cache successful/in-flight setup; a failed attempt permits the next explicit show. */
export function createRendererSurfaceInitializer(setup: () => Promise<void>): () => Promise<void> {
  let prepared: Promise<void> | undefined;
  return () => {
    if (!prepared) {
      const attempt = Promise.resolve().then(setup); prepared = attempt;
      void attempt.catch(() => { if (prepared === attempt) prepared = undefined; });
    }
    return prepared;
  };
}
