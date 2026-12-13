import type { AudioCallbackTelemetry } from '../common/audio-callback-telemetry';

export interface AudioTelemetryState {
  cpuLoad: number;
  xruns: number;
}

// Older native helpers omitted callback telemetry. A current helper must send
// the two related values together so corrupt protocol data cannot silently
// overwrite the host's last coherent observation.
export function reconcileNativeAudioTelemetry(
  current: AudioTelemetryState,
  native: { cpuLoad?: unknown; xruns?: unknown },
): AudioTelemetryState {
  const { cpuLoad, xruns } = native;
  if (cpuLoad === undefined && xruns === undefined) return current;
  if (typeof cpuLoad !== 'number' || !Number.isFinite(cpuLoad) || cpuLoad < 0) {
    throw new Error('Native audio service reported an invalid callback CPU load.');
  }
  if (typeof xruns !== 'number' || !Number.isSafeInteger(xruns) || xruns < 0) {
    throw new Error('Native audio service reported an invalid callback overrun count.');
  }
  return { cpuLoad, xruns };
}

/** Capture only an explicitly reported pair; omitted legacy fields do not become a measured zero. */
export function captureNativeCallbackTelemetry(native: { cpuLoad?: unknown; xruns?: unknown }): AudioCallbackTelemetry | undefined {
  if (native.cpuLoad === undefined && native.xruns === undefined) return;
  const reported = reconcileNativeAudioTelemetry({ cpuLoad: 0, xruns: 0 }, native);
  return { version: 1, cpuLoad: reported.cpuLoad, deadlineOverruns: reported.xruns };
}
