import { ticksToSamples, samplesToTicks, type AIMuseProject } from '@aimuse/core';
import type { AudioEngineController } from './audio-engine';

// MCP clients get ordinary PCM16 WAV blocks. Keep the unclamped peak for mix decisions.
export function encodePreview(channels: Float32Array[], sampleRate: number) {
  const stride = channels.length * 2;
  const size = channels[0].length * stride;
  const wav = Buffer.alloc(44 + size);
  wav.write('RIFF'); wav.writeUInt32LE(36 + size, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(channels.length, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * stride, 28);
  wav.writeUInt16LE(stride, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(size, 40);
  let peak = 0, pos = 44;
  for (let frame = 0; frame < channels[0].length; frame++) {
    for (const channel of channels) {
      const sample = channel[frame];
      peak = Math.max(peak, Math.abs(sample));
      wav.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, sample))), pos);
      pos += 2;
    }
  }
  return { data: wav.toString('base64'), peak };
}

type Snapshots = { before: AIMuseProject; after: AIMuseProject };
type Block = { type: 'audio'; mimeType: 'audio/wav'; data: string };

function affectedRegion({ before, after }: Snapshots) {
  let first = Infinity, last = 0;
  const tracks = new Set<string>();
  for (const [subject, other] of [[before, after], [after, before]]) {
    for (const clip of Object.values(subject.clips)) {
      if (clip.revision === other.clips[clip.id]?.revision) continue;
      first = Math.min(first, clip.startTick);
      last = Math.max(last, clip.startTick + clip.durationTicks);
      tracks.add(clip.trackId);
    }
  }
  const startTick = Number.isFinite(first) ? first : 0;
  return { startTick, endTick: last || 4 * after.settings.ppq, trackIds: [...tracks].slice(0, 32), trackCount: tracks.size };
}

/** Feedback is optional. Failure here must never change a committed edit into a failed RPC. */
export class EditPreview {
  private busy = false;

  async render(audio: AudioEngineController, snapshots: Snapshots | undefined, mode: 'after' | 'compare', atBeat?: number) {
    const blocks: Block[] = [];
    const unavailable = (reason: string) => ({ feedback: { status: 'unavailable', reason }, blocks: [] as Block[] });
    if (!snapshots) return unavailable('Committed snapshot unavailable.');
    if (this.busy) return unavailable('Another inline preview is rendering.');
    this.busy = true;
    try {
      const region = affectedRegion(snapshots);
      const startTick = atBeat === undefined ? region.startTick : Math.round(atBeat * snapshots.after.settings.ppq);
      const endTick = atBeat === undefined ? region.endTick : startTick + 8 * snapshots.after.settings.ppq;
      const parts = [];
      for (const side of (mode === 'compare' ? ['before', 'after'] as const : ['after'] as const)) {
        const project = snapshots[side];
        const start = ticksToSamples(project, startTick);
        if (!Number.isSafeInteger(start) || start >= 6_000_000) return unavailable('Range requires long preroll. Use media_manage audition.');
        const budget = Math.min(191_000, project.settings.sampleRate * 4, 6_000_000 - start);
        const stop = Math.min(endTick, samplesToTicks(project, start + budget));
        if (stop <= startTick) return unavailable('Range is too short to render.');
        const result = await audio.render(project, '', startTick, stop, undefined, { inlinePreview: true });
        if (!result.preview) return unavailable('Audio renderer returned no preview.');
        const { peak, data } = result.preview;
        const warnings = result.warnings.slice(0, 8).map(w => w.slice(0, 240));
        if (peak > 1) warnings.push('Mix exceeds full scale. The preview clips.');
        if (peak === 0) warnings.push('This range is silent.');
        parts.push({ side, revision: project.revision, startTick, endTick: stop, truncated: stop < endTick, peak, warnings });
        blocks.push({ type: 'audio', mimeType: 'audio/wav', data });
      }
      return { feedback: { status: 'ready', mix: 'master', region, parts }, blocks };
    } catch (error) {
      return unavailable(error instanceof Error ? error.message.slice(0, 360) : 'Preview render failed.');
    } finally { this.busy = false; }
  }
}
