export interface SynthEnvelopeValues { attack: number; decay: number; sustain: number; release: number }

/** A completed stage never restarts. New duration controls the following
 * interval; absolute segment origins avoid drift with constant settings. */
function stage(sampleRate: number, start: number, seconds: number, minimum: number) {
  let origin = start; let progress = 0; let duration = Math.max(minimum, seconds * sampleRate);
  let completedAt: number | undefined;
  return {
    get completedAt() { return completedAt; },
    // Preserve the static decay's multiply-before-divide arithmetic.
    scaledProgress(age: number, amount: number): number { return completedAt !== undefined ? amount : amount * progress + amount * (age - origin) / duration; },
    at(age: number, nextSeconds: number): number {
      if (completedAt !== undefined) return 1;
      const end = duration === 0 ? origin : origin + (1 - progress) * duration;
      if (age >= end) { completedAt = end; return 1; }
      const next = Math.max(minimum, nextSeconds * sampleRate);
      if (next === 0) { completedAt = age; return 1; }
      if (next !== duration) { progress += (age - origin) / duration; origin = age; duration = next; }
      const value = progress + (age - origin) / duration;
      // Equivalent floating-point expressions can round differently at one.
      // Keep the phase transition coherent with its evaluated progress.
      if (value >= 1) { completedAt = age; return 1; }
      return value;
    },
  };
}

/** Evaluate sequentially from note age zero. Duration changes retain stage
 * progress; zero decay finishes immediately. Sustain sets the current decay/
 * held level, and note-off freezes that level for the entire release. */
export function createAutomatedSynthEnvelope(sampleRate: number, heldFrames: number, initial: SynthEnvelopeValues) {
  const attack = stage(sampleRate, 0, initial.attack, 1);
  let decay: ReturnType<typeof stage> | undefined; let previousDecay = initial.decay;
  let release: ReturnType<typeof stage> | undefined; let noteOffLevel = 0;
  const heldLevel = (age: number, values: SynthEnvelopeValues): number => {
    const rise = attack.at(age, values.attack);
    if (rise < 1) { previousDecay = values.decay; return rise; }
    // Carry fractional attack completion into decay using the preceding
    // interval's duration, then apply this sample's control change.
    decay ??= stage(sampleRate, attack.completedAt!, previousDecay, 0);
    const fall = decay.at(age, values.decay); previousDecay = values.decay;
    return fall === 1 ? values.sustain : 1 - decay.scaledProgress(age, 1 - values.sustain);
  };
  return {
    get finished() { return release?.completedAt !== undefined; },
    at(age: number, values: SynthEnvelopeValues): number {
      if (age < heldFrames) return heldLevel(age, values);
      if (!release) { noteOffLevel = heldLevel(heldFrames, values); release = stage(sampleRate, heldFrames, values.release, 1); }
      return noteOffLevel * (1 - release.at(age, values.release));
    },
  };
}
