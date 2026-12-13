import type { Device } from '@aimuse/core';
import type { Stereo } from './render-dsp';
import type { DeviceAutomationContext } from './render-automation';

function primeLength(value: number): number {
  let candidate = Math.max(3, Math.round(value) | 1);
  for (;; candidate += 2) {
    let prime = true;
    for (let divisor = 3; divisor * divisor <= candidate; divisor += 2) if (candidate % divisor === 0) { prime = false; break; }
    if (prime) return candidate;
  }
}

/** Bound the Size lookup by the longest supported reflection, not render duration. */
function primeLookup(maximum: number): (value: number) => number {
  const composite = new Uint8Array(maximum + 1);
  for (let prime = 2; prime * prime <= maximum; prime++) if (!composite[prime]) {
    for (let multiple = prime * prime; multiple <= maximum; multiple += prime) composite[multiple] = 1;
  }
  const nextPrime = new Uint32Array(maximum + 1); let next = maximum;
  for (let value = maximum; value >= 0; value--) { if (value >= 3 && !composite[value]) next = value; nextPrime[value] = next; }
  return value => nextPrime[Math.max(3, Math.round(value) | 1)];
}

interface DelayTap { length: number; buffer: Float32Array; cursor: number }
function readTap(tap: DelayTap): number {
  const position = tap.cursor - tap.length;
  return tap.buffer[position < 0 ? position + tap.buffer.length : position];
}
function writeTap(tap: DelayTap, value: number): void {
  tap.buffer[tap.cursor] = value;
  if (++tap.cursor === tap.buffer.length) tap.cursor = 0;
}

/** Schroeder/Moorer topology with prime-sample reflection lengths scaled by Size.
 * Background: Julius O. Smith, Physical Audio Signal Processing,
 * https://www.dsprelated.com/freebooks/pasp/Schroeder_Reverberators.html */
function channelReverb(sampleRate: number, size: number, decay: number, right: boolean, lookup?: (value: number) => number): (input: number, size: number, decay: number) => number {
  const lengthFor = (milliseconds: number, offset: number, size: number) => (lookup ?? primeLength)((milliseconds * (0.5 + size * 1.5) + offset) * sampleRate / 1000);
  const tap = (milliseconds: number, offset: number) => {
    const length = lengthFor(milliseconds, offset, size);
    return { milliseconds, offset, length, buffer: new Float32Array(lookup ? lengthFor(milliseconds, offset, 1) : length), cursor: 0 };
  };
  const damping = Math.exp(-2 * Math.PI * 6000 / sampleRate);
  const combs = [29.7, 37.1, 41.1, 43.7].map((milliseconds, index) => {
    const line = tap(milliseconds, right ? 0.73 * (index + 1) : 0);
    // Nominal low-frequency -60 dB decay, with energy-scaled excitation.
    const feedback = 10 ** (-3 * line.length / (sampleRate * decay));
    return { ...line, filtered: 0, feedback, excitation: Math.sqrt(1 - feedback * feedback) };
  });
  const diffusers = [5, 1.7].map((milliseconds, index) => tap(milliseconds, right ? 0.23 * (index + 1) : 0));
  let currentSize = size; let currentDecay = decay;
  return (input, size, decay): number => {
    if (size !== currentSize || decay !== currentDecay) {
      for (const comb of combs) {
        const length = size === currentSize ? comb.length : lengthFor(comb.milliseconds, comb.offset, size);
        if (length !== comb.length || decay !== currentDecay) {
          comb.length = length; comb.feedback = 10 ** (-3 * length / (sampleRate * decay)); comb.excitation = Math.sqrt(1 - comb.feedback * comb.feedback);
        }
      }
      if (size !== currentSize) for (const diffuser of diffusers) diffuser.length = lengthFor(diffuser.milliseconds, diffuser.offset, size);
      currentSize = size; currentDecay = decay;
    }
    let wet = 0;
    for (const comb of combs) {
      const delayed = readTap(comb); comb.filtered = delayed * (1 - damping) + comb.filtered * damping;
      writeTap(comb, input * comb.excitation + comb.feedback * comb.filtered); wet += delayed;
    }
    wet *= 0.5;
    for (const diffuser of diffusers) { const output = readTap(diffuser) - wet * 0.5; writeTap(diffuser, wet + output * 0.5); wet = output; }
    return wet;
  };
}

/** Stereo reverb with continuous history and bounded storage, no automatic range extension. */
export function processReverb(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext): void {
  const staticMix = device.parameters.mix?.value ?? 0.22; if (staticMix === 0 && !automation?.readers.mix) return;
  const staticSize = device.parameters.size?.value ?? 0.55; const staticDecay = device.parameters.decay?.value ?? 2.2;
  const lookup = automation?.readers.size ? primeLookup(primeLength((43.7 * 2 + 0.73 * 4) * sampleRate / 1000)) : undefined;
  const leftReverb = channelReverb(sampleRate, staticSize, staticDecay, false, lookup); const rightReverb = channelReverb(sampleRate, staticSize, staticDecay, true, lookup);
  for (let i = 0; i < data[0].length; i++) {
    const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
    const size = automation?.readers.size?.(frame, tick) ?? staticSize;
    const decay = automation?.readers.decay?.(frame, tick) ?? staticDecay;
    const mix = automation?.readers.mix?.(frame, tick) ?? staticMix;
    const left = data[0][i]; const right = data[1][i];
    // Cross-feed creates stereo reflections without collapsing antiphase input.
    const wetLeft = leftReverb(left * 0.75 + right * 0.25, size, decay); const wetRight = rightReverb(right * 0.75 + left * 0.25, size, decay);
    if (mix !== 0) { data[0][i] = left * (1 - mix) + wetLeft * mix; data[1][i] = right * (1 - mix) + wetRight * mix; }
  }
}
