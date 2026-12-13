import type { Device } from '@aimuse/core';
import type { DeviceAutomationContext } from './render-automation';
import type { Stereo } from './render-dsp';

/** Hard-knee compression from a linked linear-amplitude peak envelope. */
export function processCompressor(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext, sidechain?: Stereo): void {
  if (sidechain && (sidechain.length !== 2 || sidechain.some(channel => channel.length !== data[0].length))) throw new Error(`${device.name}: external detector must be frame-aligned stereo.`);
  const staticThreshold = device.parameters.threshold?.value ?? -18; const staticRatio = device.parameters.ratio?.value ?? 4;
  const staticAttack = device.parameters.attack?.value ?? 0.01; const staticRelease = device.parameters.release?.value ?? 0.12;
  let attackSeconds = staticAttack; let releaseSeconds = staticRelease;
  let attack = Math.exp(-1 / (sampleRate * Math.max(0.00001, attackSeconds)));
  let release = Math.exp(-1 / (sampleRate * Math.max(0.00001, releaseSeconds)));
  let envelope = 0;
  for (let i = 0; i < data[0].length; i++) {
    const frame = i + (automation?.startSample ?? 0); const tick = automation?.tickAt(frame) ?? 0;
    const threshold = automation?.readers.threshold?.(frame, tick) ?? staticThreshold;
    const ratio = automation?.readers.ratio?.(frame, tick) ?? staticRatio;
    const nextAttack = automation?.readers.attack?.(frame, tick) ?? staticAttack;
    const nextRelease = automation?.readers.release?.(frame, tick) ?? staticRelease;
    if (nextAttack !== attackSeconds) { attackSeconds = nextAttack; attack = Math.exp(-1 / (sampleRate * Math.max(0.00001, attackSeconds))); }
    if (nextRelease !== releaseSeconds) { releaseSeconds = nextRelease; release = Math.exp(-1 / (sampleRate * Math.max(0.00001, releaseSeconds))); }
    const key = sidechain ?? data;
    if (sidechain && (!Number.isFinite(key[0][i]) || !Number.isFinite(key[1][i]))) throw new Error(`${device.name}: external detector requires finite input samples.`);
    const detector = Math.max(Math.abs(key[0][i]), Math.abs(key[1][i]));
    const coefficient = detector > envelope ? attack : release;
    envelope = coefficient * envelope + (1 - coefficient) * detector;
    const db = 20 * Math.log10(Math.max(envelope, 1e-12));
    const gain = 10 ** ((db > threshold ? threshold + (db - threshold) / ratio - db : 0) / 20);
    data[0][i] *= gain; data[1][i] *= gain;
  }
}
