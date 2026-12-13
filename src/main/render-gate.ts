import type { Device } from '@aimuse/core';
import type { Stereo } from './render-dsp';
import type { DeviceAutomationContext } from './render-automation';

/** Linked peak gate with fixed detector decay, opening ramp, hysteresis and hold. */
export function processGate(data: Stereo, device: Device, sampleRate: number, automation?: DeviceAutomationContext): void {
  const staticThreshold = device.parameters.threshold?.value ?? -42; const staticRelease = device.parameters.release?.value ?? 0.1;
  let thresholdDb = staticThreshold; let threshold = 10 ** (thresholdDb / 20);
  let closingThreshold = threshold * 10 ** (-6 / 20);
  const detectorDecay = Math.exp(-1 / (sampleRate * 0.02));
  const attack = Math.exp(-1 / (sampleRate * 0.001));
  let releaseSeconds = staticRelease; let release = Math.exp(-1 / (sampleRate * releaseSeconds));
  const holdFrames = Math.round(sampleRate * 0.01);
  let detector = 0; let gain = 0; let open = false; let hold = 0;
  for (let frame = 0; frame < data[0].length; frame++) {
    const sample = frame + (automation?.startSample ?? 0); const tick = automation?.tickAt(sample) ?? 0;
    const nextThreshold = automation?.readers.threshold?.(sample, tick) ?? staticThreshold;
    const nextRelease = automation?.readers.release?.(sample, tick) ?? staticRelease;
    if (nextThreshold !== thresholdDb) { thresholdDb = nextThreshold; threshold = 10 ** (thresholdDb / 20); closingThreshold = threshold * 10 ** (-6 / 20); }
    if (nextRelease !== releaseSeconds) { releaseSeconds = nextRelease; release = Math.exp(-1 / (sampleRate * releaseSeconds)); }
    detector = Math.max(Math.abs(data[0][frame]), Math.abs(data[1][frame]), detector * detectorDecay);
    if (detector >= threshold) { open = true; hold = holdFrames; }
    else if (open) {
      if (detector >= closingThreshold) hold = holdFrames;
      else if (hold > 0) hold--;
      else open = false;
    }
    const target = open ? 1 : 0;
    gain = target + (gain - target) * (open ? attack : release);
    data[0][frame] *= gain; data[1][frame] *= gain;
  }
}
