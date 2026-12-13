import type { Device } from '@aimuse/core';
import type { Stereo } from './render-dsp';
import type { DeviceAutomationContext } from './render-automation';

/** Independent wet delay per channel; right LFO is a quarter cycle ahead.
 * Background: Julius O. Smith, Time-Varying Delay Effects,
 * https://www.dsprelated.com/freebooks/pasp/Time_Varying_Delay_Effects.html */
export function processChorus(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext): void {
  const staticRate = device.parameters.rate?.value ?? 0.8;
  const staticDepth = device.parameters.depth?.value ?? 0.35;
  const staticMix = device.parameters.mix?.value ?? 0.3;
  if (staticMix === 0 && !automation?.readers.mix) return;
  const length = Math.ceil(sampleRate * 0.02) + 2;
  const buffers = [new Float32Array(length), new Float32Array(length)];
  let cursor = 0; let phaseRate = staticRate; let phaseStart = 0; let phaseOffset = 0;
  for (let i = 0; i < data[0].length; i++) {
    const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
    const rate = automation?.readers.rate?.(frame, tick) ?? staticRate;
    const depth = automation?.readers.depth?.(frame, tick) ?? staticDepth;
    const mix = automation?.readers.mix?.(frame, tick) ?? staticMix;
    if (rate !== phaseRate) {
      // Finish the preceding rate interval before changing speed, retaining phase.
      phaseOffset = (phaseOffset + 2 * Math.PI * phaseRate * (frame - phaseStart) / sampleRate) % (2 * Math.PI);
      phaseStart = frame; phaseRate = rate;
    }
    // Constant rates keep the established static arithmetic instead of accumulating drift.
    const phase = phaseOffset + 2 * Math.PI * phaseRate * (frame - phaseStart) / sampleRate;
    for (let channel = 0; channel < 2; channel++) {
      const input = data[channel][i];
      const delay = sampleRate * (0.015 + 0.005 * depth * Math.sin(phase + channel * Math.PI / 2));
      const position = (cursor - delay + length) % length;
      const first = Math.floor(position); const fraction = position - first;
      const buffer = buffers[channel];
      const wet = buffer[first] * (1 - fraction) + buffer[(first + 1) % length] * fraction;
      buffer[cursor] = input;
      if (mix !== 0) data[channel][i] = input * (1 - mix) + wet * mix;
    }
    if (++cursor === length) cursor = 0;
  }
}
