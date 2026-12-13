/** Progress through a linear stage. A changed duration affects the interval
 * after this sample; the value reached with the previous duration is retained.
 * Constant segments use absolute ages to avoid cumulative rounding drift. */
function stage(sampleRate: number, start: number) {
  let segmentStart = start; let progress = 0; let duration: number | undefined;
  return (age: number, seconds: number): number => {
    const next = Math.max(1, sampleRate * seconds);
    if (duration !== undefined && next !== duration) {
      progress = Math.min(1, progress + (age - segmentStart) / duration);
      segmentStart = age;
    }
    duration = next;
    return Math.min(1, progress + (age - segmentStart) / duration);
  };
}

/** Sequential per-note AR envelope; completed stages never restart. */
export function createAutomatedSamplerEnvelope(sampleRate: number, heldFrames: number) {
  const attack = stage(sampleRate, 0); const release = stage(sampleRate, heldFrames);
  let noteOffLevel: number | undefined;
  return (age: number, attackSeconds: number, releaseSeconds: number): number => {
    if (age < heldFrames) return attack(age, attackSeconds);
    noteOffLevel ??= attack(heldFrames, attackSeconds);
    return noteOffLevel * (1 - release(age, releaseSeconds));
  };
}
