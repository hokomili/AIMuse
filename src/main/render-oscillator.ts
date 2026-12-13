import type { SynthWaveform } from '@aimuse/core';

/** Integrated linear transition residual around a unit phase wrap.
 * Polynomial BLEP reduces, but does not eliminate, aliasing at discontinuities.
 * Background: V. Välimäki, Virtual Analog Synthesis (2013), slides 29–31.
 * https://www.musica.ed.ac.uk/wp-content/uploads/Manual_Upload/Valimaki-Virtual-analog.pdf
 */
function stepResidual(phase: number, step: number): number {
  if (phase < step) { const x = phase / step; return 2 * x - x * x - 1; }
  if (phase > 1 - step) { const x = (phase - 1) / step; return x * x + 2 * x + 1; }
  return 0;
}

/** Caller supplies phase in [0, 2π) and a positive frequency below Nyquist. */
export function oscillatorSample(phaseRadians: number, stepTurns: number, waveform: SynthWaveform): number {
  if (waveform === 0) return Math.sin(phaseRadians);
  const phase = phaseRadians / (2 * Math.PI);
  if (waveform === 1) return 2 * phase - 1 - stepResidual(phase, stepTurns);
  return (phase < 0.5 ? 1 : -1) + stepResidual(phase, stepTurns) - stepResidual((phase + 0.5) % 1, stepTurns);
}
