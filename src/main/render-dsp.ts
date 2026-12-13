import type { Device } from '@aimuse/core';
import { processEq } from './render-eq';
import { processReverb } from './render-reverb';
import { processChorus } from './render-chorus';
import { processGate } from './render-gate';
import { processCompressor } from './render-compressor';
import { processDelay } from './render-delay';
import type { DeviceAutomationContext } from './render-automation';

export type Stereo = [Float32Array, Float32Array];
export const gainFromDb = (db: number): number => 10 ** (db / 20);
export function parameter(device: Device, id: string, fallback: number): number { return device.parameters[id]?.value ?? fallback; }

/** Same low-pass coefficient/state form as native/src/dsp.cpp. */
export function lowPass(sampleRate: number, cutoff: number, q: number): (sample: number) => number {
  const omega = 2 * Math.PI * Math.min(sampleRate * 0.495, Math.max(1, cutoff)) / sampleRate;
  const cosine = Math.cos(omega); const alpha = Math.sin(omega) / (2 * Math.max(0.01, q));
  const b0 = (1 - cosine) / (2 * (1 + alpha)); const b1 = 2 * b0;
  const a1 = -2 * cosine / (1 + alpha); const a2 = (1 - alpha) / (1 + alpha);
  let z1 = 0; let z2 = 0;
  return (input) => { const output = input * b0 + z1; z1 = input * b1 + z2 - a1 * output; z2 = input * b0 - a2 * output; return output; };
}

export function processDevice(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext, sidechain?: Stereo): void {
  if (device.bypassed || device.builtinKind === 'analyzer' || (device.builtinKind === 'subtractive-synth' || device.builtinKind === 'soundfont' || device.builtinKind === 'sampler' || device.builtinKind === 'drum-rack')) return;
  if (device.builtinKind === 'utility') {
    const staticGain = gainFromDb(parameter(device, 'gain', 0)); const staticWidth = parameter(device, 'width', 1);
    for (let i = 0; i < data[0].length; i += 1) {
      const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
      const gainDb = automation?.readers.gain?.(frame, tick); const gain = gainDb === undefined ? staticGain : gainFromDb(gainDb);
      const width = automation?.readers.width?.(frame, tick) ?? staticWidth;
      const mid = (data[0][i] + data[1][i]) * 0.5; const side = (data[0][i] - data[1][i]) * 0.5 * width; data[0][i] = (mid + side) * gain; data[1][i] = (mid - side) * gain;
    }
  } else if (device.builtinKind === 'eq') {
    processEq(data, device, sampleRate, automation);
  } else if (device.builtinKind === 'reverb') {
    processReverb(data, device, sampleRate, automation);
  } else if (device.builtinKind === 'chorus') {
    processChorus(data, device, sampleRate, automation);
  } else if (device.builtinKind === 'gate') {
    processGate(data, device, sampleRate, automation);
  } else if (device.builtinKind === 'saturator') {
    const staticDrive = gainFromDb(parameter(device, 'drive', 3)); const staticMix = parameter(device, 'mix', 1);
    if (staticMix === 0 && !automation?.readers.mix) return;
    for (let i = 0; i < data[0].length; i++) {
      const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
      const mix = automation?.readers.mix?.(frame, tick) ?? staticMix;
      if (mix === 0) continue; // Preserve exact dry bytes, including signed zero and headroom.
      const driveDb = automation?.readers.drive?.(frame, tick); const drive = driveDb === undefined ? staticDrive : gainFromDb(driveDb);
      for (const channel of data) {
        const input = channel[i];
        if (!Number.isFinite(input)) throw new Error(`${device.name}: Saturator requires finite input samples.`);
        channel[i] = input * (1 - mix) + Math.tanh(input * drive) * mix;
      }
    }
  } else if (device.builtinKind === 'limiter') {
    const staticCeiling = parameter(device, 'ceiling', -1); const staticRelease = parameter(device, 'release', 0.08);
    let ceilingDb = staticCeiling; let ceiling = gainFromDb(ceilingDb);
    let releaseSeconds = staticRelease; let release = Math.exp(-1 / (sampleRate * releaseSeconds));
    let gain = 1;
    for (let i = 0; i < data[0].length; i++) {
      const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
      const nextCeiling = automation?.readers.ceiling?.(frame, tick) ?? staticCeiling;
      const nextRelease = automation?.readers.release?.(frame, tick) ?? staticRelease;
      if (nextCeiling !== ceilingDb) { ceilingDb = nextCeiling; ceiling = gainFromDb(ceilingDb); }
      if (nextRelease !== releaseSeconds) { releaseSeconds = nextRelease; release = Math.exp(-1 / (sampleRate * releaseSeconds)); }
      const peak = Math.max(Math.abs(data[0][i]), Math.abs(data[1][i]));
      const required = peak > ceiling ? ceiling / peak : 1;
      // Instantaneous attack prevents sample overshoot; gain releases toward unity.
      gain = Math.min(required, 1 - release * (1 - gain));
      data[0][i] *= gain; data[1][i] *= gain;
    }
  } else if (device.builtinKind === 'compressor') {
    processCompressor(data, device, sampleRate, automation, sidechain);
  } else if (device.builtinKind === 'delay') {
    processDelay(data, device, sampleRate, automation);
  }
}

/** Fractional-phase coefficients shared by physical and virtual source readers. */
function sincKernel(step: number) {
  const cutoff = Math.min(1, 1 / step) * 0.94; const radius = Math.ceil(24 / cutoff); const phases = new Map<number, Float64Array>();
  const atPhase = (key: number): Float64Array => {
    let coefficients = phases.get(key);
    if (!coefficients) {
      coefficients = new Float64Array(radius * 2 + 1); let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const distance = offset - key / 1024; const normalized = distance / radius;
        const sinc = Math.abs(distance) < 1e-12 ? cutoff : Math.sin(Math.PI * cutoff * distance) / (Math.PI * distance);
        const window = Math.abs(normalized) < 1 ? 0.42 + 0.5 * Math.cos(Math.PI * normalized) + 0.08 * Math.cos(2 * Math.PI * normalized) : 0;
        const value = sinc * window; coefficients[offset + radius] = value; sum += value;
      }
      for (let i = 0; i < coefficients.length; i += 1) coefficients[i] /= sum;
      phases.set(key, coefficients);
    }
    return coefficients;
  };
  return { radius, atPhase };
}

/** Finite windowed-sinc interpolation with a lower cutoff for downsampling.
 * See Julius O. Smith, Windowed Sinc Interpolation (Physical Audio Signal Processing).
 * https://www.dsprelated.com/freebooks/pasp/Windowed_Sinc_Interpolation.html
 * Coefficients are cached by fractional phase; channel/sample data never is.
 * Optional looping wraps taps within [start, end), then reverse maps their order.
 */
export function sampleInterpolator(step: number): (source: Float32Array, position: number, start: number, end: number, reverse?: boolean, loop?: boolean) => number {
  const { radius, atPhase } = sincKernel(step);
  return (source, position, start, end, reverse = false, loop = false) => {
    if (position < start || position >= end) return 0;
    if (step === 1 && Number.isInteger(position)) return source[reverse ? end - 1 - (position - start) : position] ?? 0;
    let index = Math.floor(position); const phase = Math.round((position - index) * 1024);
    if (phase === 1024) index += 1;
    const coefficients = atPhase(phase % 1024);
    let value = 0; for (let offset = -radius; offset <= radius; offset += 1) { let sample = index + offset; if (loop) sample = start + ((sample - start) % (end - start) + end - start) % (end - start); if (sample >= start && sample < end) value += (source[reverse ? end - 1 - (sample - start) : sample] ?? 0) * coefficients[offset + radius]; } return value;
  };
}

/** Interpolate a virtual stream using the same kernel, including across seams.
 * The reader supplies integer source frames and owns its boundaries/prehistory.
 */
export function sampleReaderInterpolator(step: number, read: (source: Float32Array, frame: number) => number): (source: Float32Array, position: number) => number {
  const { radius, atPhase } = sincKernel(step);
  return (source, position) => {
    if (position < 0) return 0;
    if (step === 1 && Number.isInteger(position)) return read(source, position);
    let index = Math.floor(position); const phase = Math.round((position - index) * 1024);
    if (phase === 1024) index += 1;
    const coefficients = atPhase(phase % 1024);
    let value = 0;
    for (let offset = -radius; offset <= radius; offset += 1) value += read(source, index + offset) * coefficients[offset + radius];
    return value;
  };
}
