import type { Stereo } from './render-dsp';

/** Logical renderer-owned Float32 backing storage; excludes sources, FX, encoders and process memory. */
export const MAX_RENDER_OWNED_PCM_BYTES = 512 * 1024 * 1024;
export class RenderPcmCapacityError extends Error {
  constructor(message: string) { super(message); this.name = 'RenderPcmCapacityError'; }
}
export class RenderPcmBudget {
  private reserved = 0;
  private peak = 0;
  constructor(readonly limitBytes = MAX_RENDER_OWNED_PCM_BYTES) {
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > MAX_RENDER_OWNED_PCM_BYTES) throw new RenderPcmCapacityError('Invalid renderer-owned PCM buffer limit.');
  }
  get reservedBytes(): number { return this.reserved; }
  get peakReservedBytes(): number { return this.peak; }
  reserve(frames: number, channels: number, purpose = 'render buffers'): () => void {
    if (!Number.isSafeInteger(frames) || frames < 0 || !Number.isSafeInteger(channels) || channels < 1) throw new RenderPcmCapacityError('Invalid renderer-owned PCM dimensions.');
    // Divide before multiplying; accepted byte counts are bounded safe integers.
    if (frames > (this.limitBytes - this.reserved) / 4 / channels) throw new RenderPcmCapacityError('Renderer-owned Float32 PCM exceeds the ' + (this.limitBytes / (1024 * 1024)).toString() + ' MiB per-render buffer limit (' + purpose + '). Rendering retains preroll from tick 0; choose an earlier end or simpler routing.');
    const bytes = frames * channels * 4;
    this.reserved += bytes; this.peak = Math.max(this.peak, this.reserved);
    let retained = true;
    return () => { if (retained) { retained = false; this.reserved -= bytes; } };
  }
}
export interface OwnedRenderStereo { data: Stereo; release(): void }
export function allocateRenderStereo(budget: RenderPcmBudget, frames: number): OwnedRenderStereo {
  const release = budget.reserve(frames, 2, 'track PCM');
  try { return { data: [new Float32Array(frames), new Float32Array(frames)], release }; }
  catch (cause) { release(); throw cause; }
}
export function copyRenderStereo(budget: RenderPcmBudget, source: Stereo): OwnedRenderStereo {
  if (source[0].length !== source[1].length) throw new RenderPcmCapacityError('Invalid renderer-owned stereo PCM dimensions.');
  const release = budget.reserve(source[0].length, 2, 'pre-fader PCM');
  try { return { data: [source[0].slice(), source[1].slice()], release }; }
  catch (cause) { release(); throw cause; }
}
