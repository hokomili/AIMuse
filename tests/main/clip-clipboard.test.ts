import { describe, expect, it, vi } from 'vitest';
import { CLIP_CLIPBOARD_MAX_TEXT, parseClipClipboard, serializeClipClipboard } from '../../src/common/clip-clipboard';
import { createClipClipboardAccess } from '../../src/main/clip-clipboard';

function phrase() {
  const common = { name: 'Copied 音符', color: '#abc', durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false };
  const identity = { createdAt: '2020-01-01T00:00:00.000Z', createdBy: 'source-human' };
  return { format: 'aimuse-arrangement-clips', version: 1, ppq: 960, projectId: 'source-project', tracks: [{ id: 'midi-track', kind: 'instrument', ...identity }, { id: 'audio-track', kind: 'audio', ...identity }], assets: [{ id: 'audio-source', kind: 'audio', ...identity, sha256: 'a'.repeat(64), byteLength: 140, sampleRate: 48000, channels: 1, durationSamples: 48 }], clips: [
    { ...common, kind: 'midi', trackId: 'midi-track', startTick: 0, notes: [], controls: [], pitchBends: [] },
    { ...common, kind: 'audio', trackId: 'audio-track', startTick: 960, assetId: 'audio-source', sourceStartSample: 0, sourceDurationSamples: 48, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [{ sourceSample: 1, projectTick: 2 }] },
  ] };
}

function fixture(initial = 'EXISTING PRIVATE CLIPBOARD') {
  let text = initial; const readText = vi.fn(() => text); const writeText = vi.fn((value: string) => { text = value; }); const access = createClipClipboardAccess({ readText, writeText });
  return { access, readText, writeText, text: () => text };
}

describe('explicit arrangement clipboard desktop access', () => {
  it('does not read or replace existing clipboard text when access is created', () => {
    const h = fixture(); expect(h.readText).not.toHaveBeenCalled(); expect(h.writeText).not.toHaveBeenCalled(); expect(h.text()).toBe('EXISTING PRIVATE CLIPBOARD');
  });

  it('writes one validated complete snapshot and reads a detached result without another write', () => {
    const h = fixture(); const original = phrase(); h.access.write(original); expect(h.writeText).toHaveBeenCalledOnce(); expect(h.readText).not.toHaveBeenCalled(); expect(h.text()).toBe(serializeClipClipboard(original));
    original.clips[0].name = 'Changed after Copy'; const read = h.access.read(); expect(read.clips[0].name).toBe('Copied 音符'); read.clips[0].name = 'Changed returned snapshot'; expect(h.access.read().clips[0].name).toBe('Copied 音符'); expect(h.writeText).toHaveBeenCalledOnce();
  });

  it.each(['version', 'missing member', 'take lane', 'source path', 'session authority', 'incomplete source'] as const)('rejects %s before any native write and retains existing text', fault => {
    const h = fixture(); const value = phrase(); if (fault === 'version') value.version = 2; else if (fault === 'missing member') value.clips = []; else if (fault === 'take lane') Object.assign(value.clips[0], { takeLaneId: 'unsupported' }); else if (fault === 'source path') Object.assign(value.assets[0], { externalPath: '/native-private-source' }); else if (fault === 'session authority') Object.assign(value, { sessionGrant: 'private-token' }); else value.assets = [];
    expect(() => h.access.write(value)).toThrow(); expect(h.writeText).not.toHaveBeenCalled(); expect(h.readText).not.toHaveBeenCalled(); expect(h.text()).toBe('EXISTING PRIVATE CLIPBOARD');
  });

  it.each(['PRIVATE FOREIGN CLIPBOARD', '{', '', 'x'.repeat(CLIP_CLIPBOARD_MAX_TEXT + 1)])('rejects foreign/malformed/oversized read text without changing or returning it', text => {
    const h = fixture(text); expect(() => h.access.read()).toThrow(/Clipboard/); expect(() => h.access.read()).not.toThrow('PRIVATE FOREIGN CLIPBOARD'); expect(h.writeText).not.toHaveBeenCalled(); expect(h.text()).toBe(text);
  });

  it('returns validated source-project identity for later same-project context admission without importing anything', () => {
    const value = phrase(); value.projectId = 'different-project'; const h = fixture(serializeClipClipboard(value)); expect(h.access.read().projectId).toBe('different-project'); expect(h.writeText).not.toHaveBeenCalled(); expect(parseClipClipboard(h.text()).clips).toHaveLength(2);
  });

  it('hides native read diagnostics and does not retry unavailable access', () => {
    const readText = vi.fn(() => { throw new Error('PRIVATE NATIVE PATH /native/read'); }); const writeText = vi.fn(); const access = createClipClipboardAccess({ readText, writeText });
    expect(() => access.read()).toThrow('Cannot read the system clipboard. Copy the clips again and retry.'); expect(readText).toHaveBeenCalledOnce(); expect(writeText).not.toHaveBeenCalled();
  });

  it('reports an unconfirmed native write once without replay or read-back guesses', () => {
    const readText = vi.fn(() => 'UNCHANGED'); const writeText = vi.fn(() => { throw new Error('PRIVATE NATIVE PATH /native/write'); }); const access = createClipClipboardAccess({ readText, writeText });
    expect(() => access.write(phrase())).toThrow('Cannot write to the system clipboard. Try again.'); expect(writeText).toHaveBeenCalledOnce(); expect(readText).not.toHaveBeenCalled();
  });
});
