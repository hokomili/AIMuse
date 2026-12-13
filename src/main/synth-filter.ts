import type { DeviceAutomationContext } from './render-automation';

/** One trapezoidal state-variable low-pass per voice. Persistent integrator state
 * supports moving cutoff/Q without reinterpreting direct-form delay registers.
 * Andrew Simper, https://cytomic.com/files/dsp/SvfLinearTrapOptimised2.pdf, p. 6.
 * Constant controls match the established RBJ low-pass response to roundoff.
 * No smoothing, clipping or state reset is applied at control changes. */
export function createAutomatedSynthFilter(sampleRate: number, cutoff: number, resonance: number, automation: DeviceAutomationContext): (input: number, frame: number) => number {
  let s1 = 0; let s2 = 0; let previousCutoff = NaN; let previousResonance = NaN;
  let g = 0; let a1 = 0; let a2 = 0;
  return (input, frame) => {
    const tick = automation.tickAt(frame);
    const frequency = automation.readers.cutoff?.(frame, tick) ?? cutoff;
    const amount = automation.readers.resonance?.(frame, tick) ?? resonance;
    if (frequency !== previousCutoff || amount !== previousResonance) {
      previousCutoff = frequency; previousResonance = amount;
      g = Math.tan(Math.PI * Math.min(sampleRate * 0.495, Math.max(1, frequency)) / sampleRate);
      const k = 1 / (0.5 + amount * 9.5); a1 = 1 / (1 + g * (g + k)); a2 = g * a1;
    }
    const bandpass = a1 * s1 + a2 * (input - s2); const lowpass = s2 + g * bandpass;
    s1 = 2 * bandpass - s1; s2 = 2 * lowpass - s2;
    return lowpass;
  };
}
