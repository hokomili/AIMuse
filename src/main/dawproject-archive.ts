import { ZipArchive } from 'archiver';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { nowIso, type AIMuseProject, type Id } from '@aimuse/core';
import { dawProjectXml } from './dawproject-xml';
import { dawAudioPath, dawStatePath } from './dawproject-paths';
import { dawProjectTracks } from './dawproject-tracks';
import { sha256File } from './persistence';

interface ArchiveFile { archivePath: string; sourcePath: string; sha256: string; byteLength: number }
type AssetSource = (assetId: Id) => string | undefined;
type AssetReader = (path: string) => Readable;
function xml(value: string): string { return value.replace(/[&<>"']/g, match => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[match]!); }

async function archiveFiles(project: AIMuseProject, source: AssetSource): Promise<ArchiveFile[]> {
  const required = new Map<Id, 'audio' | 'plugin-state'>();
  const requireAsset = (id: Id, kind: 'audio' | 'plugin-state'): void => {
    if (required.has(id) && required.get(id) !== kind) throw new Error(`DAWproject asset ${id} is referenced with conflicting media roles.`);
    required.set(id, kind);
  };
  for (const track of dawProjectTracks(project)) {
    for (const clipId of track.clipIds) { const clip = project.clips[clipId]; if (clip?.kind === 'audio') requireAsset(clip.assetId, 'audio'); }
    for (const deviceId of track.deviceIds) { const device = project.devices[deviceId]; if ((device.format === 'clap' || device.format === 'vst3') && device.stateAssetId) requireAsset(device.stateAssetId, 'plugin-state'); }
  }
  const files = new Map<string, ArchiveFile>();
  for (const [assetId, kind] of required) {
    const asset = project.assets[assetId];
    if (!asset || asset.kind !== kind) throw new Error(`DAWproject referenced ${kind} asset ${assetId} is missing or has the wrong type.`);
    const sourcePath = source(assetId);
    if (!sourcePath) throw new Error(`${asset.name}: DAWproject source is unavailable.`);
    if (!(await stat(sourcePath)).isFile()) throw new Error(`${asset.name}: DAWproject source is not a regular file.`);
    const archivePath = kind === 'audio' ? dawAudioPath(asset) : dawStatePath(assetId);
    const actual = await sha256File(sourcePath); const existing = files.get(archivePath);
    if (existing && (existing.sha256 !== actual.sha256 || existing.byteLength !== actual.byteLength)) throw new Error(`DAWproject archive member ${archivePath} resolves to different payloads.`);
    if (actual.sha256 !== asset.sha256.toLowerCase() || actual.byteLength !== asset.byteLength) throw new Error(`${asset.name}: DAWproject media changed since it was admitted; import the current file again.`);
    if (!existing) files.set(archivePath, { archivePath, sourcePath, ...actual });
  }
  return [...files.values()];
}

/** Hash the exact streaming payload, then publish only a complete verified ZIP.
 * The reader dependency permits fault-injected I/O tests without external apps. */
export async function writeDawProject(project: AIMuseProject, destination: string, source: AssetSource, readAsset: AssetReader = createReadStream): Promise<{ destination: string; fallbackReport: string }> {
  const target = resolve(destination); const generated = dawProjectXml(project); const files = await archiveFiles(project, source);
  const report = { format: 'AIMuse DAWproject fallback report', projectId: project.id, generatedAt: nowIso(), warnings: generated.fallbacks, omissions: generated.omissions, ...(generated.midiPitchBends ? { midiPitchBends: generated.midiPitchBends } : {}), sends: project.sends, sidechains: project.sidechains, provenance: project.provenance };
  await mkdir(dirname(target), { recursive: true }); const temporary = `${target}.${randomUUID()}.tmp`;
  const output = createWriteStream(temporary, { flags: 'wx' }); const closed = new Promise<void>(resolveClosed => output.once('close', resolveClosed));
  const archive = new ZipArchive({ zlib: { level: 6 }, forceZip64: true }); const streams = new Set<Readable>();
  try {
    await new Promise<void>((resolveWritten, reject) => {
      let failed = false;
      const fail = (error: Error): void => { if (failed) return; failed = true; reject(error); };
      output.once('error', fail); output.once('close', () => { if (!failed) resolveWritten(); }); archive.once('error', fail); archive.once('warning', fail);
      archive.pipe(output);
      archive.append(generated.xml, { name: 'project.xml' });
      archive.append(`<?xml version="1.0" encoding="UTF-8"?><MetaData><Title>${xml(project.name)}</Title><Artist>AIMuse creator</Artist><Comment>Exported from AIMuse</Comment></MetaData>`, { name: 'metadata.xml' });
      archive.append(`${JSON.stringify(report, null, 2)}\n`, { name: 'fallback-report.json' });
      for (const file of files) {
        // Open each source only when the ZIP writer consumes its entry.
        const verified = Readable.from((async function* () {
          const input = readAsset(file.sourcePath); streams.add(input); const hash = createHash('sha256'); let byteLength = 0;
          try {
            for await (const chunk of input) {
              const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              byteLength += bytes.length;
              if (byteLength > file.byteLength) throw new Error(`DAWproject payload changed while archiving: ${file.archivePath}`);
              hash.update(bytes); yield bytes;
            }
            if (byteLength !== file.byteLength || hash.digest('hex') !== file.sha256) throw new Error(`DAWproject payload changed while archiving: ${file.archivePath}`);
          } finally { input.destroy(); streams.delete(input); }
        })(), { objectMode: false });
        streams.add(verified); verified.once('close', () => streams.delete(verified)); verified.once('error', fail);
        archive.append(verified, { name: file.archivePath });
      }
      void archive.finalize().catch(fail);
    });
    await rename(temporary, target);
    return { destination: target, fallbackReport: generated.fallbacks.join('\n') };
  } catch (error) {
    archive.abort(); for (const stream of streams) stream.destroy(); output.destroy(); await closed;
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
