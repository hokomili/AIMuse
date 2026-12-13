import type { Device } from '@aimuse/core';
import type { Stereo } from './render-dsp';
import type { DeviceAutomationContext } from './render-automation';

type Coefficients = [number, number, number, number, number, number];

/** RBJ shelves (slope 1) and peaking EQ (Q 1), per the W3C Audio EQ Cookbook:
 * https://www.w3.org/TR/2021/NOTE-audio-eq-cookbook-20210608/ */
function coefficients(kind: 'low' | 'mid' | 'high', gain: number, sampleRate: number): Coefficients {
  const frequency = kind === 'low' ? 120 : kind === 'mid' ? 1000 : 6000;
  const omega = 2 * Math.PI * frequency / sampleRate; const c = Math.cos(omega); const s = Math.sin(omega); const a = 10 ** (gain / 40);
  if (kind === 'mid') { const alpha = s / 2; return [1 + alpha * a, -2 * c, 1 - alpha * a, 1 + alpha / a, -2 * c, 1 - alpha / a]; }
  const beta = Math.sqrt(2 * a) * s;
  return kind === 'low'
    ? [a * (a + 1 - (a - 1) * c + beta), 2 * a * (a - 1 - (a + 1) * c), a * (a + 1 - (a - 1) * c - beta), a + 1 + (a - 1) * c + beta, -2 * (a - 1 + (a + 1) * c), a + 1 + (a - 1) * c - beta]
    : [a * (a + 1 + (a - 1) * c + beta), -2 * a * (a - 1 + (a + 1) * c), a * (a + 1 + (a - 1) * c - beta), a + 1 - (a - 1) * c + beta, 2 * (a - 1 - (a + 1) * c), a + 1 - (a - 1) * c - beta];
}

/** Automated bands retain trapezoidal integrator state as their gains change.
 * Andrew Simper's state-variable bell/shelves, matching the RBJ static response:
 * https://cytomic.com/files/dsp/SvfLinearTrapOptimised2.pdf (pp. 18, 23, 28).
 * No coefficient interpolation, filter reset, clipping or extra smoothing. */
function automatedBand(data: Stereo, band: 'low' | 'mid' | 'high', fallback: number, sampleRate: number, automation: DeviceAutomationContext): void {
  const read = automation.readers[`${band}Gain`]!;
  const frequency = band === 'low' ? 120 : band === 'mid' ? 1000 : 6000; const baseG = Math.tan(Math.PI * frequency / sampleRate);
  const state = [{ s1: 0, s2: 0 }, { s1: 0, s2: 0 }];
  let previous = NaN; let g = 0; let a1 = 0; let a2 = 0; let m0 = 0; let m1 = 0; let m2 = 0;
  for (let i = 0; i < data[0].length; i++) {
    const frame = i + (automation.startSample ?? 0); const gain = read(frame, automation.tickAt(frame)) ?? fallback;
    if (gain !== previous) {
      previous = gain; const a = 10 ** (gain / 40); const k = band === 'mid' ? 1 / a : Math.SQRT2;
      g = band === 'low' ? baseG / Math.sqrt(a) : band === 'high' ? baseG * Math.sqrt(a) : baseG;
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1;
      m0 = band === 'high' ? a * a : 1;
      m1 = band === 'low' ? k * (a - 1) : band === 'high' ? k * (1 - a) * a : k * (a * a - 1);
      m2 = band === 'low' ? a * a - 1 : band === 'high' ? 1 - a * a : 0;
    }
    for (let channelIndex = 0; channelIndex < 2; channelIndex++) {
      const channel = data[channelIndex]; const memory = state[channelIndex]; const input = channel[i];
      const bandpass = a1 * memory.s1 + a2 * (input - memory.s2); const lowpass = memory.s2 + g * bandpass;
      memory.s1 = 2 * bandpass - memory.s1; memory.s2 = 2 * lowpass - memory.s2;
      channel[i] = gain === 0 ? input : m0 * input + m1 * bandpass + m2 * lowpass;
    }
  }
}

/** Preserve the existing static path for bands without active automation. */
export function processEq(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext): void {
  for (const band of ['low', 'mid', 'high'] as const) {
    const gain = device.parameters[`${band}Gain`]?.value ?? 0;
    if (automation?.readers[`${band}Gain`]) { automatedBand(data, band, gain, sampleRate, automation); continue; }
    if (!gain) continue;
    const [b0, b1, b2, a0, a1, a2] = coefficients(band, gain, sampleRate);
    const nb0 = b0 / a0; const nb1 = b1 / a0; const nb2 = b2 / a0; const na1 = a1 / a0; const na2 = a2 / a0;
    for (const channel of data) {
      let z1 = 0; let z2 = 0;
      for (let i = 0; i < channel.length; i += 1) {
        const input = channel[i]; const output = nb0 * input + z1;
        z1 = nb1 * input - na1 * output + z2; z2 = nb2 * input - na2 * output;
        channel[i] = output;
      }
    }
  }
}
