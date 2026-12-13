import { createMeterMap, createTempoMap, type AIMuseProject } from '@aimuse/core';

const MAX_CLICK_EVENTS = 200_000;

/** Monitor-only clicks. Program exports and analysis never call this mixer. */
export function mixPlaybackMetronome(project: AIMuseProject, data: Float32Array[], startSample: number, endTick: number): void {
  if (!project.settings.metronomeEnabled) return;
  const meter = createMeterMap(project); const tempo = createTempoMap(project); const fs = project.settings.sampleRate;
  const bars = meter.barsInRange(0, endTick, MAX_CLICK_EVENTS + 1);
  if (bars.length > MAX_CLICK_EVENTS) throw new Error('Metronome exceeds 200,000 clicks. Simplify the meter map or disable the metronome.');
  const events: Array<{ sample: number; accent: boolean }> = [];
  for (const bar of bars) for (let tick = bar.tick; tick < Math.min(bar.endTick, endTick); tick += bar.ticksPerBeat) {
    const sample = Math.round(tempo.secondsAtTick(tick) * fs); const accent = tick === bar.tick;
    if (events.at(-1)?.sample === sample) { events[events.length - 1].accent ||= accent; continue; }
    if (events.length >= MAX_CLICK_EVENTS) throw new Error('Metronome exceeds 200,000 clicks. Simplify the meter map or disable the metronome.');
    events.push({ sample, accent });
  }
  const endSample = startSample + data[0].length;
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const length = Math.min(Math.round(fs * 0.02), (events[index + 1]?.sample ?? Infinity) - event.sample);
    if (event.sample >= endSample || event.sample + length <= startSample) continue;
    const frequency = event.accent ? 1320 : 880; const level = event.accent ? 0.08 : 0.05;
    for (let offset = Math.max(0, startSample - event.sample); offset < length && event.sample + offset < endSample; offset++) {
      const envelope = Math.sin(Math.PI * offset / length) ** 2;
      const click = level * envelope * Math.sin(2 * Math.PI * frequency * offset / fs);
      for (const channel of data) channel[event.sample + offset - startSample] += click;
    }
  }
}
