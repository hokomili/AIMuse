interface SynthEnvelope { attack: number; decay: number; sustain: number; release: number }

/** Linear amplitude stages. Call with admitted nonnegative seconds and sustain in [0, 1]. */
export function createSynthEnvelope(sampleRate: number, settings: SynthEnvelope, heldFrames: number): (ageFrames: number) => number {
  // Keep the legacy one-sample minimum for attack/release, including authored zero.
  const attack = Math.max(1, sampleRate * settings.attack);
  const decay = sampleRate * settings.decay;
  const release = Math.max(1, sampleRate * settings.release);
  const heldLevel = (age: number): number => {
    if (age < attack) return Math.max(0, age / attack);
    if (decay === 0 || age >= attack + decay) return settings.sustain;
    return 1 - (1 - settings.sustain) * (age - attack) / decay;
  };
  const noteOffLevel = heldLevel(heldFrames);
  return age => age < heldFrames ? heldLevel(age) : noteOffLevel * Math.max(0, 1 - (age - heldFrames) / release);
}
