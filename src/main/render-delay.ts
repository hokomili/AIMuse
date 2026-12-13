import type { Device } from '@aimuse/core';
import type { DeviceAutomationContext } from './render-automation';
import type { Stereo } from './render-dsp';

/** Independent interpolated feedback delays; moving Time moves the read head.
 * Background: https://www.dsprelated.com/freebooks/pasp/Time_Varying_Delay_Effects.html */
export function processDelay(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext): void {
  const staticTime = device.parameters.time?.value ?? 0.25;
  const staticFeedback = device.parameters.feedback?.value ?? 0.35; const staticMix = device.parameters.mix?.value ?? 0.25;
  if (staticMix === 0 && !automation?.readers.mix) return;
  const staticDelay = Math.max(1, staticTime * sampleRate);
  // Retain the full supported history before any Time change, including a later increase.
  // Unautomated Time keeps the original buffer size and interpolation arithmetic.
  const length = Math.ceil(automation?.readers.time ? 2 * sampleRate : staticDelay) + 2;
  const buffers = [new Float32Array(length), new Float32Array(length)]; let cursor = 0;
  for (let i = 0; i < data[0].length; i++) {
    const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
    const time = automation?.readers.time?.(frame, tick);
    const delay = time === undefined ? staticDelay : Math.max(1, time * sampleRate);
    const feedback = automation?.readers.feedback?.(frame, tick) ?? staticFeedback;
    const mix = automation?.readers.mix?.(frame, tick) ?? staticMix;
    const position = (cursor - delay + length) % length;
    const first = Math.floor(position); const fraction = position - first;
    for (let c = 0; c < data.length; c++) {
      const channel = data[c]; const buffer = buffers[c]; const input = channel[i];
      const delayed = buffer[first] * (1 - fraction) + buffer[(first + 1) % length] * fraction;
      buffer[cursor] = input + delayed * feedback;
      // Keep collecting history while dry; skip arithmetic to preserve signed zero/headroom.
      if (mix !== 0) channel[i] = input * (1 - mix) + delayed * mix;
    }
    cursor = (cursor + 1) % length;
  }
}
