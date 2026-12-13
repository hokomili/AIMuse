import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ownedSourceRoot } from './owned-source-root';

/** Fresh output-only roots for one isolated Vitest file or Playwright worker. */
export function installOwnedFixtureEnvironment() {
  const root = ownedSourceRoot();
  const outputs = [
    'AIMUSE_EFFECT_COPY_RUN_ROOT', 'AIMUSE_CROSS_PROJECT_MIDI_CLIP_PASTE_ROOT',
    'AIMUSE_VARIANT_GENERIC_AUTOMATION_GROUP_FALLBACK_ROOT',
    ...['CREATION', 'LANE_REMOVAL', 'LANE_STATE', 'POINT', 'POINT_GROUP_DUPLICATION', 'POINT_GROUP_MOVE', 'POINT_GROUP_PROPERTY', 'POINT_GROUP_REMOVAL', 'POINT_GROUP_SCALE', 'POINT_LANE_COPY', 'POINT_REMOVAL'].map(name => `AIMUSE_VARIANT_SAMPLER_ZONE_${name}_ROOT`),
    'AIMUSE_TELEMETRY_RUN_ROOT', 'AIMUSE_DRUM_LAYER_NAMES_EVIDENCE_DIR', 'AIMUSE_MEDIA_SOURCE_READ_ADMISSION_ROOT',
    'AIMUSE_PCM_RUN_ROOT', 'AIMUSE_BANK_RUN_ROOT', 'AIMUSE_HARNESS_FIXTURE_ROOT',
    'AIMUSE_VARIANT_TEXT_EVIDENCE_DIR', 'AIMUSE_VARIANT_SETTINGS_EVIDENCE_DIR',
    'AIMUSE_VARIANT_METADATA_MAP_KEYS_EVIDENCE_DIR', 'AIMUSE_VARIANT_CONTENT_EQUALITY_EVIDENCE_DIR', 'AIMUSE_VARIANT_CLIP_TAKE_BINDING_EVIDENCE_DIR',
    'AIMUSE_EFFECT_COPY_EDITOR_ROOT', 'AIMUSE_SAMPLER_ZONE_GAIN_EDITOR_ROOT',
  ];
  for (const [index, name] of outputs.entries()) {
    const directory = join(root, `o${index}`);
    mkdirSync(directory, { mode: 0o700 });
    process.env[name] = directory;
  }
  return root;
}
