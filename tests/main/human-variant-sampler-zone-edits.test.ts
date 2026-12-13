import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ZodError } from 'zod';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type SamplerKeyZone } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { SAMPLER_ZONE_PROPERTY_EDIT_ACTIONS, type SamplerZonePropertyEditAction } from '../../src/main/human-variant-sampler-zone-edits';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureSamplerZoneDraft, samplerZoneEditRequest, type SamplerZoneDraftCapture } from '../../src/renderer/variant-sampler-zone-drafts';

// The fifteen edits of one recorded Sampler key-zone slot share one handler and one draft model, driven by a table.
// Each row below checks one edit's own values, messages, operation, label and stored result in both layers; the
// shared steps run once, through the gain edit. The cases come from the per-property files this suite replaced: the
// nine first merged (75afe6c), the four envelope edits merged in 297db67 (attack, release, decay, sustain), and the
// reverse and loop edits.

type Any = Record<string, any>;
type Zone = SamplerKeyZone;
type Device = AIMuseProject['devices'][string];
/** Changes Main's recorded project before the variant is branched. */
type Setup = (project: AIMuseProject) => void;
interface Case { title: string; value: unknown; setup?: Setup; zoneIndex?: number }
interface Row {
  action: SamplerZonePropertyEditAction;
  /** The request's value key, and the key of its captured device and owner context. */
  key: string; contextKey: string;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** The original handler's and draft's own refusals. */
  messages: { stale: string; changed: string; unchanged: string; invalid: string; modelStale: string };
  /** A changed value the recorded zone accepts. */
  next(zone: Zone): unknown;
  /** The selected zone after the edit, as Main must store it. */
  stored(zone: Zone, value: any, device: Device): Zone;
  /** Values committed exactly, each on its own branch after its setup of Main. */
  commits: Case[];
  /** Values the request schema refuses before anything else. */
  malformed: [string, unknown][];
  /** A recorded value and the same proposal: both layers refuse it as unchanged. */
  unchanged: Case[];
  /** Values the schema admits but the saved zone or its peers do not: both layers refuse them as invalid. */
  invalid: Case[];
  /** The edit needs the slot's WAV source asset, and its operation records the source it was checked against. */
  source?: true;
}

const INVALID_REQUEST = 'Invalid named-variant request.';
const SLOT = 'Choose one captured configured Sampler and its original recorded key-zone slot on the declared owner.';
const CAPTURE_SLOT = 'Choose one original configured Sampler and recorded key-zone slot on its declared owner.';
const exactly = (message: string) => new RegExp('^' + message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');

const samplerOf = (project: AIMuseProject) => Object.values(project.devices).find(device => device.builtinKind === 'sampler')!;
const zoneAt = (project: AIMuseProject, index = 0) => samplerOf(project).sampler!.keyZones![index];
/** Sets fields of a recorded zone, the first by default; undefined removes the field. */
const zone = (fields: Partial<Record<keyof Zone, unknown>>, index = 0): Setup => project => {
  const target = zoneAt(project, index) as Any;
  for (const [key, value] of Object.entries(fields)) if (value === undefined) delete target[key]; else target[key] = value;
};
const all = (...setups: Setup[]): Setup => project => { for (const setup of setups) setup(project); };
/** A second recorded zone above the first, with the same velocity band and disjoint keys. */
const twoRecordedZones: Setup = project => {
  const sampler = samplerOf(project).sampler!, first = sampler.keyZones![0];
  sampler.keyZones = [structuredClone(first), { ...structuredClone(first), name: 'Second recorded zone', rootNote: 85, lowerKey: 80, upperKey: 90 }];
};
const sixteenZones: Setup = project => {
  const sampler = samplerOf(project).sampler!, first = sampler.keyZones![0];
  sampler.keyZones = Array.from({ length: 16 }, (_, index) => ({ ...structuredClone(first), name: 'Recorded zone ' + index, lowerKey: 64 + index, upperKey: 64 + index, rootNote: 64 + index }));
};
/** Every number a finite-number schema refuses, with the values just past its limits. */
const finiteNumber = (below: number, above: number, aboveFraction: number): [string, unknown][] => [['missing', undefined], ['null', null], ['string', '0.75'], ['below the limit', below], ['above the limit', above], ['fraction above the limit', aboveFraction], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity]];

/** The recorded zone keyed to one MIDI note, 60, so root, keys and tuning never limit the value. */
const oneKey = (fields: Partial<Record<keyof Zone, unknown>>) => zone({ lowerKey: 60, upperKey: 60, ...fields });

const GAIN: Row = {
  action: 'edit-sampler-zone-gain', key: 'gainDb', contextKey: 'expectedSamplerZoneGainEdit',
  label: 'Edit variant Sampler key-zone gain: ', operationId: 'human-variant-sampler-zone-gain-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone gain.',
    unchanged: 'Change the recorded Sampler key-zone gain before submitting this edit.',
    invalid: 'Keep the zone gain within the canonical limits from -48 to 12 dB.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its gain.',
  },
  next: zone => (zone.gainDb ?? 0) === 12 ? 11.75 : (zone.gainDb ?? 0) + .25,
  stored: (zone, gainDb) => ({ ...zone, gainDb }),
  commits: [
    { title: 'the recorded .5 raised', value: .75 },
    { title: 'from the lower limit', value: -47.75, setup: oneKey({ gainDb: -48 }) },
    { title: 'from an explicit 0', value: .25, setup: oneKey({ gainDb: 0 }) },
    { title: 'from the upper limit', value: 11.75, setup: oneKey({ gainDb: 12 }) },
    { title: 'the inclusive lower limit', value: -48, setup: oneKey({ gainDb: 0 }) },
    { title: 'the inclusive upper limit', value: 12, setup: oneKey({ gainDb: 0 }) },
    { title: 'the lower limit whatever the saved tuning and keys', value: -48 },
    { title: 'the upper limit whatever the saved tuning and keys', value: 12 },
    { title: 'the upper limit with the tuning at its mapped lower limit', value: 12, setup: zone({ tuneSemitones: -38 }) },
    { title: 'the upper limit with the tuning at its mapped upper limit', value: 12, setup: zone({ tuneSemitones: 38 }) },
    { title: 'the lower limit with an asymmetric mapping at its tuning limit', value: -48, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'the upper limit with an asymmetric mapping at its tuning limit', value: 12, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'a fraction just above the lower limit, unrounded', value: -47.999999 },
    { title: 'an explicit 0, stored rather than cleared', value: 0 },
    { title: 'a long fraction', value: .1234567890123456 },
    { title: 'a short fraction', value: 1.75 },
    { title: 'a fraction just below the upper limit, unrounded', value: 11.999999 },
    { title: 'over an absent gain', value: -.25, setup: zone({ gainDb: undefined }) },
  ],
  malformed: finiteNumber(-49, 13, 12.01),
  unchanged: [
    { title: 'the lower limit', value: -48, setup: oneKey({ gainDb: -48 }) },
    { title: 'an explicit 0', value: 0, setup: oneKey({ gainDb: 0 }) },
    { title: 'the upper limit', value: 12, setup: oneKey({ gainDb: 12 }) },
    { title: 'the effective 0 of an absent gain', value: 0, setup: zone({ gainDb: undefined }) },
  ],
  // The schema already holds gain to -48..12, and no other zone field limits it, so the invalid guard cannot fire.
  invalid: [],
};

/** The recorded zone keyed to its own root alone with an explicit tuning of 0, as the root-note file set it: it allows every root within 48 keys. */
function rootNoteKeyed(note: number): Setup { return zone({ rootNote: note, lowerKey: note, upperKey: note, tuneSemitones: 0 }); }

/** A lower-side peer for the lower-key edit: the selected zone at keys 60 to 70, root 65, and a peer at keys 50 to 55, root 53, gain -3 dB, in the same
 * velocity band, or in 0 to .2, touching the selected .2 from below, when touching. The peer comes first when the selected zone is last. */
function lowerKeyPair(selectedLast = false, touching = false): Setup {
  return project => {
    const sampler = samplerOf(project).sampler!, selected = sampler.keyZones![0]; selected.lowerKey = 60; selected.upperKey = 70; selected.rootNote = 65;
    const peer = { ...structuredClone(selected), name: 'Retained lower-key peer', lowerKey: 50, upperKey: 55, rootNote: 53, gainDb: -3 };
    if (touching) { peer.lowerVelocity = 0; peer.upperVelocity = .2; }
    sampler.keyZones = selectedLast ? [peer, selected] : [selected, peer];
  };
}
/** The pair with a higher-key peer at keys 75 to 80, root 77, last, so the selected zone sits between its peers. */
function lowerKeyMiddle(project: AIMuseProject) {
  lowerKeyPair()(project); const sampler = samplerOf(project).sampler!;
  sampler.keyZones!.push({ ...structuredClone(sampler.keyZones![0]), name: 'Retained higher-key peer', lowerKey: 75, upperKey: 80, rootNote: 77 });
}
/** The two recorded zones reversed: slot 0 holds the second zone, keys 80 to 90, above the first, keys 50 to 70, in the same velocity band. */
function lowerKeyReordered(project: AIMuseProject) { twoRecordedZones(project); samplerOf(project).sampler!.keyZones!.reverse(); }
/** Sixteen two-key zones, keys 64 + 2i to 65 + 2i at root 64 + 2i, so the final slot still has one other lower key, 95. The single-key layout has none. */
function lowerKeySixteenZones(project: AIMuseProject) {
  const sampler = samplerOf(project).sampler!, first = sampler.keyZones![0];
  sampler.keyZones = Array.from({ length: 16 }, (_, index) => ({ ...structuredClone(first), name: 'Recorded zone ' + index, lowerKey: 64 + 2 * index, upperKey: 65 + 2 * index, rootNote: 64 + 2 * index }));
}
/** The recorded zone untuned from the given lower key, at root 0 with keys up to 10, or at root 127 with keys up to 127, so the global limits are in reach. */
function lowerKeyRoot0(lowerKey: number) { return zone({ rootNote: 0, lowerKey, upperKey: 10, tuneSemitones: 0 }); }
function lowerKeyRoot127(lowerKey: number) { return zone({ rootNote: 127, lowerKey, upperKey: 127, tuneSemitones: 0 }); }

/** The upper-key band pair: the recorded zone keyed 50..60 at root 55, and a copy above it keyed 65..70 at root 67 with gain -7 dB, recorded after the zone or, when selectedLast, before it. The copy shares the zone's velocity band unless velocityDisjoint makes it 0..0.2, touching the zone's 0.2. */
function upperKeyBandPair(selectedLast = false, velocityDisjoint = false): Setup {
  return project => {
    const sampler = samplerOf(project).sampler!, target = sampler.keyZones![0]; target.lowerKey = 50; target.upperKey = 60; target.rootNote = 55;
    const peer = { ...structuredClone(target), name: 'Retained upper-key peer', lowerKey: 65, upperKey: 70, rootNote: 67, gainDb: -7 };
    if (velocityDisjoint) { peer.lowerVelocity = 0; peer.upperVelocity = .2; }
    sampler.keyZones = selectedLast ? [peer, target] : [target, peer];
  };
}
/** After the band pair, a copy of its recorded zone below it, keyed 40..45 at root 43. */
function upperKeyLowerSidePeer(project: AIMuseProject) {
  const sampler = samplerOf(project).sampler!; sampler.keyZones!.push({ ...structuredClone(sampler.keyZones![0]), name: 'Retained lower-key peer', lowerKey: 40, upperKey: 45, rootNote: 43 });
}

/** The first zone at .6..0.8 with a peer at 0..0.5 (gain -3) on the same keys 50..70, the peer second unless the selected zone is last; disjoint keys move the peer to 71..80 at root 75. */
const lowerVelocityBandPair = (selectedLast = false, disjointKeys = false): Setup => project => {
  const sampler = samplerOf(project).sampler!, first = sampler.keyZones![0]; first.lowerVelocity = .6; first.upperVelocity = .8;
  const peer = { ...structuredClone(first), name: 'Retained lower velocity peer', lowerVelocity: 0, upperVelocity: .5, gainDb: -3 };
  if (disjointKeys) { peer.lowerKey = 71; peer.upperKey = 80; peer.rootNote = 75; }
  sampler.keyZones = selectedLast ? [peer, first] : [first, peer];
};
/** The band pair with the peer moved to keys 70..80 at root 75, so the two zones share MIDI key 70. */
const lowerVelocitySharedKey = all(lowerVelocityBandPair(), zone({ lowerKey: 70, upperKey: 80, rootNote: 75 }, 1));

/** The first recorded zone banded .2–.4 beside a peer on the same keys banded .5–1; the peer comes first when selectedLast, and moves to keys 71–80 at root 75 when disjointKeys. */
function upperVelocityPair(selectedLast = false, disjointKeys = false): Setup {
  return project => {
    const sampler = samplerOf(project).sampler!, selected = sampler.keyZones![0]; selected.lowerVelocity = .2; selected.upperVelocity = .4;
    const peer = { ...structuredClone(selected), name: 'Retained upper velocity peer', lowerVelocity: .5, upperVelocity: 1, gainDb: -3 };
    if (disjointKeys) { peer.lowerKey = 71; peer.upperKey = 80; peer.rootNote = 75; }
    sampler.keyZones = selectedLast ? [peer, selected] : [selected, peer];
  };
}
/** The pair with the peer on keys 70–80 at root 75, so the two zones share MIDI key 70 only. */
function upperVelocitySharedKey(project: AIMuseProject) { all(upperVelocityPair(), zone({ lowerKey: 70, upperKey: 80, rootNote: 75 }, 1))(project); }
/** The pair plus a third zone on the same keys banded 0–.2, which touches the selected zone from below. */
function upperVelocityLowerPeer(project: AIMuseProject) { upperVelocityPair()(project); const zones = samplerOf(project).sampler!.keyZones!; zones.push({ ...structuredClone(zones[0]), name: 'Retained lower-side peer', lowerVelocity: 0, upperVelocity: .2 }); }

/** Removes the recorded zone envelope, so the recorded mode is Shared, and records the Sampler's shared attack and release within widened limits; undefined leaves that parameter absent. */
const envelopeModeShared = (attack: number | undefined, release: number | undefined): Setup => project => {
  const device = samplerOf(project); delete zoneAt(project).envelope;
  for (const [key, value, maximum] of [['attack', attack, 5], ['release', release, 10]] as const) if (value === undefined) delete device.parameters[key]; else device.parameters[key] = { id: key, name: 'Recorded ' + key, value, defaultValue: .1, min: -1, max: maximum + 1, unit: 's', automatable: true };
};
/** Saves a fresh copy of one envelope shape on the recorded zone. */
const envelopeModeSaved = (envelope: NonNullable<Zone['envelope']>): Setup => project => { zoneAt(project).envelope = structuredClone(envelope); };
/** The saved Zone envelope shapes a switch to Shared removes whole: complete, and without decay, sustain or both. */
const envelopeModeShapes: [string, NonNullable<Zone['envelope']>][] = [['both', { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }], ['decay absent', { attackSeconds: .01, releaseSeconds: .2, sustainLevel: .6 }], ['sustain absent', { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1 }], ['both absent', { attackSeconds: .01, releaseSeconds: .2 }]];
/** The captured shared attack and release a Zone envelope starts from; an absent one falls back to 0.005 or 0.2 seconds. */
const envelopeModeSeeds = [['defaults', undefined, undefined], ['attack only', .1234567890123456, undefined], ['release only', undefined, .9876543210987654], ['zero', 0, 0], ['maximum', 5, 10], ['fractional', .3141592653589793, 1.2345678901234567]] as const;
/** Captured shared times just outside 0..5 and 0..10 seconds, each beside a valid partner. */
const envelopeModeOutOfRange = [['attack', -.001], ['attack', 5.001], ['release', -.001], ['release', 10.001]] as const;
/** The optional zone fields a mode switch must keep absent. */
const envelopeModeOptional = ['name', 'tuneSemitones', 'gainDb', 'lowerVelocity', 'upperVelocity', 'reverse', 'loopEnabled'] as const;
/** Each way a saved Zone envelope breaks its own schema, as [title, field, value]; undefined removes the field. */
const envelopeModeDefects = [['missing attack', 'attackSeconds', undefined], ['missing release', 'releaseSeconds', undefined], ['negative attack', 'attackSeconds', -.01], ['large attack', 'attackSeconds', 5.01], ['negative release', 'releaseSeconds', -.01], ['large release', 'releaseSeconds', 10.01], ['negative decay', 'decaySeconds', -.01], ['large decay', 'decaySeconds', 10.01], ['negative sustain', 'sustainLevel', -.01], ['large sustain', 'sustainLevel', 1.01], ['unknown field', 'unknownField', true]] as const;

const TUNE: Row = {
  action: 'edit-sampler-zone-tune', key: 'tuneSemitones', contextKey: 'expectedSamplerZoneTuneEdit',
  label: 'Edit variant Sampler key-zone tuning: ', operationId: 'human-variant-sampler-zone-tune-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone tuning.',
    unchanged: 'Change the recorded Sampler key-zone tuning before submitting this edit.',
    invalid: 'Keep the tuning within the canonical limits for the saved root and keys.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its tuning.',
  },
  next: zone => (zone.tuneSemitones ?? 0) === 48 ? 47.75 : (zone.tuneSemitones ?? 0) + .25,
  stored: (zone, tuneSemitones) => ({ ...zone, tuneSemitones }),
  // The schema holds tuning to -48..48; the zone's own root and keys narrow it to max(-48, root - lowerKey - 48)..min(48, root - upperKey + 48):
  // -38..38 for the recorded root 60 and keys 50..70, -38..28 with an upper key of 80, and the full -48..48 for one key at the root.
  commits: [
    { title: 'the recorded .5 raised', value: .75 },
    { title: 'from the lower limit', value: -47.75, setup: oneKey({ tuneSemitones: -48 }) },
    { title: 'from an explicit 0', value: .25, setup: oneKey({ tuneSemitones: 0 }) },
    { title: 'from the upper limit', value: 47.75, setup: oneKey({ tuneSemitones: 48 }) },
    { title: 'the inclusive lower limit', value: -48, setup: oneKey({ tuneSemitones: 0 }) },
    { title: 'the inclusive upper limit', value: 48, setup: oneKey({ tuneSemitones: 0 }) },
    { title: 'the inclusive lower limit of the saved root and keys', value: -38 },
    { title: 'the inclusive upper limit of the saved root and keys', value: 38 },
    { title: 'the inclusive upper limit of an asymmetric saved upper key', value: 28, setup: zone({ upperKey: 80 }) },
    { title: 'a fraction just above the mapped lower limit, unrounded', value: -37.999999 },
    { title: 'an explicit 0, stored rather than cleared', value: 0 },
    { title: 'a long fraction', value: .1234567890123456 },
    { title: 'a short fraction', value: 1.75 },
    { title: 'a fraction just below the mapped upper limit, unrounded', value: 37.999999 },
    { title: 'over an absent tuning', value: -.25, setup: zone({ tuneSemitones: undefined }) },
    { title: 'slot 1 of two recorded zones, whose root 85 and keys 80..90 allow -43..43', value: 1.25, setup: twoRecordedZones, zoneIndex: 1 },
  ],
  malformed: finiteNumber(-49, 49, 48.01),
  unchanged: [
    { title: 'the lower limit', value: -48, setup: oneKey({ tuneSemitones: -48 }) },
    { title: 'an explicit 0', value: 0, setup: oneKey({ tuneSemitones: 0 }) },
    { title: 'the upper limit', value: 48, setup: oneKey({ tuneSemitones: 48 }) },
    { title: 'the effective 0 of an absent tuning', value: 0, setup: zone({ tuneSemitones: undefined }) },
  ],
  invalid: [
    { title: 'just below the lower limit of the saved root and keys', value: -38.01 },
    { title: 'just above the upper limit of the saved root and keys', value: 38.01 },
    { title: 'just above the upper limit of an asymmetric saved upper key', value: 28.01, setup: zone({ upperKey: 80 }) },
  ],
};

const ROOT_NOTE: Row = {
  action: 'edit-sampler-zone-root-note', key: 'rootNote', contextKey: 'expectedSamplerZoneRootNoteEdit',
  label: 'Edit variant Sampler key-zone root MIDI note: ', operationId: 'human-variant-sampler-zone-root-note-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone root MIDI note.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone root MIDI note.',
    unchanged: 'Change the recorded Sampler key-zone root MIDI note before submitting this edit.',
    invalid: 'Keep the saved key range and tuning within the canonical limits for this root MIDI note.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its root MIDI note.',
  },
  next: zone => zone.rootNote === 127 ? 126 : zone.rootNote + 1,
  stored: (zone, rootNote) => ({ ...zone, rootNote }),
  // The schema admits 0..127; only the selected slot's own keys and tuning narrow it. Keys 50-70 with tuning .5 allow 23..98.
  commits: [
    { title: 'the recorded 60 raised to the saved base root 61', value: 61 },
    { title: 'from 0 on a zone keyed to its root', value: 1, setup: rootNoteKeyed(0) },
    { title: 'from 60 on a zone keyed to its root', value: 61, setup: rootNoteKeyed(60) },
    { title: 'from 127 on a zone keyed to its root', value: 126, setup: rootNoteKeyed(127) },
    { title: 'the inclusive lower limit, from a zone keyed to 1', value: 0, setup: rootNoteKeyed(1) },
    { title: 'the inclusive upper limit, from a zone keyed to 126', value: 127, setup: rootNoteKeyed(126) },
    { title: 'the lowest root the saved keys and tuning .5 allow', value: 23 },
    { title: 'the highest root the saved keys allow', value: 98 },
    { title: 'the highest root a saved tuning of -.5 allows', value: 97, setup: zone({ tuneSemitones: -.5 }) },
    { title: 'the lowest root over an absent tuning, read as 0', value: 22, setup: zone({ tuneSemitones: undefined }) },
    { title: 'the highest root over an absent tuning', value: 98, setup: zone({ tuneSemitones: undefined }) },
    { title: 'slot 0 of two recorded zones', value: 61, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones', value: 86, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'slot 1 at 127, which only its own keys 80-90 allow', value: 127, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'the final sixteenth slot', value: 78, setup: sixteenZones, zoneIndex: 15 },
  ],
  malformed: [['undefined', undefined], ['null', null], ['string', '61'], ['negative', -1], ['too high', 128], ['fraction', .5], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity]],
  unchanged: [
    { title: 'a recorded 0', value: 0, setup: rootNoteKeyed(0) },
    { title: 'a recorded 60', value: 60, setup: rootNoteKeyed(60) },
    { title: 'a recorded 127', value: 127, setup: rootNoteKeyed(127) },
  ],
  invalid: [
    { title: '0, more than 48 keys below both saved keys', value: 0 },
    { title: '21, 49 keys below the saved upper key 70', value: 21 },
    { title: '22, inside the key limits, where the saved tuning .5 exceeds the 0 allowed', value: 22 },
    { title: '99, 49 keys above the saved lower key 50', value: 99 },
    { title: '127, the schema upper limit, 77 keys above the saved lower key 50', value: 127 },
    { title: '98, inside the key limits, where a saved tuning of -.5 is below the 0 allowed', value: 98, setup: zone({ tuneSemitones: -.5 }) },
    { title: '21 over an absent tuning, 49 keys below the saved upper key', value: 21, setup: zone({ tuneSemitones: undefined }) },
    { title: '99 over an absent tuning, 49 keys above the saved lower key', value: 99, setup: zone({ tuneSemitones: undefined }) },
    { title: '42 on slot 1, whose tuning .5 exceeds the 0 its upper key 90 allows, though slot 0 allows 42', value: 42, setup: twoRecordedZones, zoneIndex: 1 },
  ],
};

const LOWER_KEY: Row = {
  action: 'edit-sampler-zone-lower-key', key: 'lowerKey', contextKey: 'expectedSamplerZoneLowerKeyEdit',
  label: 'Edit variant Sampler key-zone lower MIDI key: ', operationId: 'human-variant-sampler-zone-lower-key-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone lower MIDI key.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone lower MIDI key.',
    unchanged: 'Change the recorded Sampler key-zone lower MIDI key before submitting this edit.',
    invalid: 'Choose a changed integer lower MIDI key from 0 through 127 within the saved upper key and root/tuning limits, keeping Sampler key/velocity bands disjoint.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its lower MIDI key.',
  },
  next: zone => zone.lowerKey === 51 ? 50 : 51,
  stored: (zone, lowerKey) => ({ ...zone, lowerKey }),
  // The recorded zone spans keys 50 to 70 at root 60, tuned .5, so its lower key may run from 12 to 70. A peer below it with an overlapping
  // velocity band raises that floor to one above its upper key; a peer above it, or one whose band only touches, does not.
  commits: [
    { title: 'the recorded 50 raised', value: 51 },
    { title: 'from 13, keeping root and upper key', value: 51, setup: zone({ lowerKey: 13 }) },
    { title: 'from a single key at the saved upper key 70', value: 51, setup: zone({ lowerKey: 70 }) },
    { title: 'the inclusive root and tuning limit 12', value: 12 },
    { title: 'the inclusive saved upper key 70', value: 70 },
    { title: 'the global lower limit 0 under root 0', value: 0, setup: lowerKeyRoot0(1) },
    { title: 'up from a recorded global lower limit 0', value: 1, setup: lowerKeyRoot0(0) },
    { title: 'the global upper limit 127 under root 127', value: 127, setup: lowerKeyRoot127(126) },
    { title: 'down from a recorded global upper limit 127', value: 126, setup: lowerKeyRoot127(127) },
    { title: 'with the tuning at its mapped lower limit', value: 51, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: 51, setup: zone({ tuneSemitones: 38 }) },
    { title: 'the root limit 12 with an asymmetric mapping at its tuning limit', value: 12, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'the asymmetric saved upper key 80 at its tuning limit', value: 80, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'the tuning limit 13 of a negative fractional tuning', value: 13, setup: zone({ tuneSemitones: -.5 }) },
    { title: 'the raw root-distance limit 12 whatever a positive tuning allows', value: 12, setup: zone({ tuneSemitones: 2 }) },
    { title: 'the root limit 13 of a saved root 61', value: 13, setup: zone({ rootNote: 61 }) },
    { title: 'the inclusive saved upper key 59 of a narrowed zone', value: 59, setup: zone({ upperKey: 59 }) },
    { title: 'over an absent lower velocity', value: 51, setup: zone({ lowerVelocity: undefined }) },
    { title: 'over an absent upper velocity', value: 51, setup: zone({ upperVelocity: undefined }) },
    { title: '56, one above an overlapping lower-side peer, in slot 0', value: 56, setup: lowerKeyPair() },
    { title: '57 above an overlapping lower-side peer in slot 0', value: 57, setup: lowerKeyPair() },
    { title: '70 above an overlapping lower-side peer in slot 0', value: 70, setup: lowerKeyPair() },
    { title: '56, one above an overlapping lower-side peer, in slot 1', value: 56, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '57 above an overlapping lower-side peer in slot 1', value: 57, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '70 above an overlapping lower-side peer in slot 1', value: 70, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '55, sharing a key with a peer whose velocity band only touches', value: 55, setup: lowerKeyPair(false, true) },
    { title: '54 over a peer whose velocity band only touches', value: 54, setup: lowerKeyPair(false, true) },
    { title: '50 over a peer whose velocity band only touches', value: 50, setup: lowerKeyPair(false, true) },
    { title: '57, one above a peer whose upper key became 56', value: 57, setup: all(lowerKeyPair(), zone({ upperKey: 56 }, 1)) },
    { title: 'the lower edge of a middle zone, whatever the higher-key peer', value: 56, setup: lowerKeyMiddle },
    { title: 'slot 0 below a second recorded zone', value: 51, setup: twoRecordedZones },
    { title: 'slot 1 above the first recorded zone', value: 81, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'slot 0 above the first zone after a reorder', value: 81, setup: lowerKeyReordered },
    { title: 'slot 0 of sixteen two-key zones', value: 51, setup: lowerKeySixteenZones },
    { title: 'the only change of the final sixteenth slot', value: 95, setup: lowerKeySixteenZones, zoneIndex: 15 },
  ],
  malformed: [...finiteNumber(-.01, 128, 128.5), ['numeric string within the limits', '51'], ['fraction within the limits', 51.5]],
  unchanged: [
    { title: 'a recorded 13', value: 13, setup: zone({ lowerKey: 13 }) },
    { title: 'the recorded 50', value: 50 },
    { title: 'a single key at the saved upper key 70', value: 70, setup: zone({ lowerKey: 70 }) },
    { title: 'the global lower limit 0', value: 0, setup: lowerKeyRoot0(0) },
    { title: 'the global upper limit 127', value: 127, setup: lowerKeyRoot127(127) },
  ],
  invalid: [
    { title: '0, 60 keys from the root', value: 0 },
    { title: '11, one past the root limit', value: 11 },
    { title: '71, above the saved upper key', value: 71 },
    { title: 'the global upper limit 127, above the saved upper key', value: 127 },
    { title: '12, below the limit of a negative fractional tuning', value: 12, setup: zone({ tuneSemitones: -.5 }) },
    { title: '11, past the raw root distance whatever a positive tuning allows', value: 11, setup: zone({ tuneSemitones: 2 }) },
    { title: '12, past the root limit of a saved root 61', value: 12, setup: zone({ rootNote: 61 }) },
    { title: '61, above the saved upper key 59 of a narrowed zone', value: 61, setup: zone({ upperKey: 59 }) },
    { title: '55, sharing a key with an overlapping peer, in slot 0', value: 55, setup: lowerKeyPair() },
    { title: '54 over an overlapping peer in slot 0', value: 54, setup: lowerKeyPair() },
    { title: '50 over an overlapping peer in slot 0', value: 50, setup: lowerKeyPair() },
    { title: '55, sharing a key with an overlapping peer, in slot 1', value: 55, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '54 over an overlapping peer in slot 1', value: 54, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '50 over an overlapping peer in slot 1', value: 50, setup: lowerKeyPair(true), zoneIndex: 1 },
    { title: '55 against a peer velocity band overlapping by the smallest step', value: 55, setup: all(lowerKeyPair(false, true), zone({ upperVelocity: Number('.20000000000000004') }, 1)) },
    { title: '56, sharing a key with a peer whose upper key became 56', value: 56, setup: all(lowerKeyPair(), zone({ upperKey: 56 }, 1)) },
    { title: '61 in slot 0 after a reorder, over the first zone', value: 61, setup: lowerKeyReordered },
  ],
};

const UPPER_KEY: Row = {
  action: 'edit-sampler-zone-upper-key', key: 'upperKey', contextKey: 'expectedSamplerZoneUpperKeyEdit',
  label: 'Edit variant Sampler key-zone upper MIDI key: ', operationId: 'human-variant-sampler-zone-upper-key-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone upper MIDI key.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone upper MIDI key.',
    unchanged: 'Change the recorded Sampler key-zone upper MIDI key before submitting this edit.',
    invalid: 'Choose a changed integer upper MIDI key from 0 through 127 within the saved lower key and root/tuning limits, keeping Sampler key/velocity bands disjoint.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its upper MIDI key.',
  },
  next: zone => zone.upperKey === 51 ? 50 : 51,
  stored: (zone, upperKey) => ({ ...zone, upperKey }),
  commits: [
    { title: 'the recorded 70 lowered', value: 51 },
    { title: 'from the saved lower key', value: 51, setup: zone({ upperKey: 50 }) },
    { title: 'from the tuning ceiling', value: 51, setup: zone({ upperKey: 107 }) },
    { title: 'the inclusive saved lower key', value: 50 },
    { title: 'the inclusive tuning ceiling, 60 - .5 + 48 rounded down', value: 107 },
    { title: 'the global lower limit, with root and lower key 0', value: 0, setup: zone({ rootNote: 0, lowerKey: 0, upperKey: 1, tuneSemitones: 0 }) },
    { title: 'the global upper limit, with root 127 and lower key 117', value: 127, setup: zone({ rootNote: 127, lowerKey: 117, upperKey: 126, tuneSemitones: 0 }) },
    { title: 'with the tuning at its mapped lower limit', value: 51, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: 51, setup: zone({ tuneSemitones: 38 }) },
    { title: 'an asymmetric saved lower key, also root - 48', value: 12, setup: zone({ lowerKey: 12, tuneSemitones: 28 }) },
    { title: 'the tuning ceiling of an asymmetric mapping, 60 - 28 + 48', value: 80, setup: zone({ lowerKey: 12, tuneSemitones: 28 }) },
    { title: 'the raw root bound 60 + 48 under a tuning of -.5', value: 108, setup: zone({ tuneSemitones: -.5 }) },
    { title: 'the raw root bound 60 + 48 under a tuning of -2', value: 108, setup: zone({ tuneSemitones: -2 }) },
    { title: 'the inclusive peer bound below an overlapping-velocity peer', value: 64, setup: upperKeyBandPair() },
    { title: 'under the peer bound below an overlapping-velocity peer', value: 63, setup: upperKeyBandPair() },
    { title: 'the saved lower key below an overlapping-velocity peer', value: 50, setup: upperKeyBandPair() },
    { title: 'the inclusive peer bound with the peer recorded first, in slot 1', value: 64, setup: upperKeyBandPair(true), zoneIndex: 1 },
    { title: 'under the peer bound with the peer recorded first, in slot 1', value: 63, setup: upperKeyBandPair(true), zoneIndex: 1 },
    { title: 'the saved lower key with the peer recorded first, in slot 1', value: 50, setup: upperKeyBandPair(true), zoneIndex: 1 },
    { title: 'the lower key of a peer whose velocity band only touches', value: 65, setup: upperKeyBandPair(false, true) },
    { title: 'inside a peer whose velocity band only touches', value: 66, setup: upperKeyBandPair(false, true) },
    { title: 'the upper key of a peer whose velocity band only touches', value: 70, setup: upperKeyBandPair(false, true) },
    { title: 'the inclusive peer bound with a lower-side peer that adds no limit', value: 64, setup: all(upperKeyBandPair(), upperKeyLowerSidePeer) },
    { title: 'over an absent lower velocity', value: 51, setup: zone({ lowerVelocity: undefined }) },
    { title: 'over an absent upper velocity', value: 51, setup: zone({ upperVelocity: undefined }) },
  ],
  malformed: [['missing', undefined], ['null', null], ['string', '51'], ['below the limit', -.01], ['above the limit', 128], ['fraction above the limit', 128.5], ['fraction within the limits, never rounded', 51.5], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity]],
  unchanged: [
    { title: 'the saved lower key', value: 50, setup: zone({ upperKey: 50 }) },
    { title: 'the recorded 70', value: 70 },
    { title: 'the tuning ceiling', value: 107, setup: zone({ upperKey: 107 }) },
  ],
  invalid: [
    { title: 'the global lower limit, below the saved lower key and root - 48', value: 0 },
    { title: 'just below the saved lower key', value: 49 },
    { title: 'the raw root bound 108, above the tuning ceiling 107.5', value: 108 },
    { title: 'the global upper limit, above root + 48', value: 127 },
    { title: 'above the raw root bound though within the tuning ceiling 110 of a tuning of -2', value: 109, setup: zone({ tuneSemitones: -2 }) },
    { title: 'the shared lower key of an overlapping-velocity peer', value: 65, setup: upperKeyBandPair() },
    { title: 'inside an overlapping-velocity peer', value: 66, setup: upperKeyBandPair() },
    { title: 'across an overlapping-velocity peer to its upper key', value: 70, setup: upperKeyBandPair() },
    { title: 'the lower key of a peer whose velocity band overlaps by one ulp', value: 65, setup: all(upperKeyBandPair(false, true), zone({ upperVelocity: Number('.20000000000000004') }, 1)) },
  ],
};

const LOWER_VELOCITY: Row = {
  action: 'edit-sampler-zone-lower-velocity', key: 'lowerVelocity', contextKey: 'expectedSamplerZoneLowerVelocityEdit',
  label: 'Edit variant Sampler key-zone lower velocity: ', operationId: 'human-variant-sampler-zone-lower-velocity-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone lower velocity.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone lower velocity.',
    unchanged: 'Change the recorded Sampler key-zone lower velocity before submitting this edit.',
    invalid: 'Keep the lower velocity from 0 through 1, below the saved upper bound and disjoint from overlapping key-zone velocity bands.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its lower velocity.',
  },
  next: zone => (zone.lowerVelocity ?? 0) === .75 ? .5 : .75,
  stored: (zone, lowerVelocity) => ({ ...zone, lowerVelocity }),
  commits: [
    { title: 'the recorded .2 raised', value: .75 },
    { title: 'from an explicit 0 on one key', value: .75, setup: oneKey({ lowerVelocity: 0 }) },
    { title: 'from .2 on one key', value: .75, setup: oneKey({ lowerVelocity: .2 }) },
    { title: 'from .75 on one key', value: .5, setup: oneKey({ lowerVelocity: .75 }) },
    { title: 'the inclusive lower limit, stored as an explicit 0', value: 0 },
    { title: 'just below the saved upper .8, unrounded', value: .7999999999999999 },
    { title: 'a short fraction just below the saved upper bound', value: .799999 },
    { title: 'a tiny fraction above 0, unrounded', value: .0000000000000001 },
    { title: 'a long fraction', value: .1234567890123456 },
    { title: 'with the tuning at its mapped lower limit', value: .75, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: .75, setup: zone({ tuneSemitones: 38 }) },
    { title: 'the lower limit with an asymmetric mapping at its tuning limit', value: 0, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'a raise with an asymmetric mapping at its tuning limit', value: .75, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'over an absent lower velocity', value: .25, setup: zone({ lowerVelocity: undefined }) },
    { title: 'the inclusive lower limit under an absent upper bound, on one key', value: 0, setup: oneKey({ lowerVelocity: .2, upperVelocity: undefined }) },
    { title: 'just below the effective 1 of an absent upper bound, on one key', value: .9999999999999999, setup: oneKey({ lowerVelocity: .2, upperVelocity: undefined }) },
    { title: 'just below an absent upper bound', value: .9999999999999999, setup: zone({ upperVelocity: undefined }) },
    { title: 'just below an upper bound of 1', value: .9999999999999999, setup: zone({ upperVelocity: 1 }) },
    { title: 'touching a lower peer band on the same keys in slot 0', value: .5, setup: lowerVelocityBandPair() },
    { title: 'just above a lower peer band on the same keys in slot 0', value: .5000000000000001, setup: lowerVelocityBandPair() },
    { title: 'clear of a lower peer band on the same keys in slot 0', value: .75, setup: lowerVelocityBandPair() },
    { title: 'touching a lower peer band on the same keys in slot 1', value: .5, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: 'just above a lower peer band on the same keys in slot 1', value: .5000000000000001, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: 'clear of a lower peer band on the same keys in slot 1', value: .75, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: 'under a higher peer band on the same keys that touches the saved upper bound', value: 0, setup: all(lowerVelocityBandPair(), zone({ lowerVelocity: .8, upperVelocity: 1 }, 1)) },
    { title: '0 over a peer band on disjoint keys', value: 0, setup: lowerVelocityBandPair(false, true) },
    { title: '.25 over a peer band on disjoint keys', value: .25, setup: lowerVelocityBandPair(false, true) },
    { title: '.5 over a peer band on disjoint keys', value: .5, setup: lowerVelocityBandPair(false, true) },
    { title: 'touching a lower peer band on one shared key', value: .5, setup: lowerVelocitySharedKey },
  ],
  malformed: finiteNumber(-.01, 1.01, 1.0000001),
  unchanged: [
    { title: 'an explicit 0 on one key', value: 0, setup: oneKey({ lowerVelocity: 0 }) },
    { title: '.2 on one key', value: .2, setup: oneKey({ lowerVelocity: .2 }) },
    { title: '.75 on one key', value: .75, setup: oneKey({ lowerVelocity: .75 }) },
    { title: 'the effective 0 of an absent lower velocity', value: 0, setup: zone({ lowerVelocity: undefined }) },
  ],
  // The schema admits 0..1; the zone's own upper bound (exclusive, an effective 1 when absent) and every peer sharing a MIDI key limit the rest.
  invalid: [
    { title: 'the saved upper bound', value: .8 },
    { title: 'the next double above the saved upper bound', value: Number('.8000000000000001') },
    { title: 'the global upper limit, above the saved upper bound', value: 1 },
    { title: 'the global upper limit under an absent upper bound', value: 1, setup: zone({ upperVelocity: undefined }) },
    { title: 'the global upper limit under an upper bound of 1', value: 1, setup: zone({ upperVelocity: 1 }) },
    { title: '0 inside a lower peer band on the same keys in slot 0', value: 0, setup: lowerVelocityBandPair() },
    { title: '.25 inside a lower peer band on the same keys in slot 0', value: .25, setup: lowerVelocityBandPair() },
    { title: 'just inside a lower peer band on the same keys in slot 0', value: .4999999999999999, setup: lowerVelocityBandPair() },
    { title: '0 inside a lower peer band on the same keys in slot 1', value: 0, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: '.25 inside a lower peer band on the same keys in slot 1', value: .25, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: 'just inside a lower peer band on the same keys in slot 1', value: .4999999999999999, setup: lowerVelocityBandPair(true), zoneIndex: 1 },
    { title: 'just inside a lower peer band on one shared key', value: .4999999999999999, setup: lowerVelocitySharedKey },
  ],
};

const UPPER_VELOCITY: Row = {
  action: 'edit-sampler-zone-upper-velocity', key: 'upperVelocity', contextKey: 'expectedSamplerZoneUpperVelocityEdit',
  label: 'Edit variant Sampler key-zone upper velocity: ', operationId: 'human-variant-sampler-zone-upper-velocity-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone upper velocity.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone upper velocity.',
    unchanged: 'Change the recorded Sampler key-zone upper velocity before submitting this edit.',
    invalid: 'Keep the upper velocity from 0 through 1, above the saved lower bound and disjoint from overlapping key-zone velocity bands.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its upper velocity.',
  },
  next: zone => (zone.upperVelocity ?? 1) === .75 ? .5 : .75,
  stored: (zone, upperVelocity) => ({ ...zone, upperVelocity }),
  commits: [
    { title: 'the recorded .8 lowered', value: .75 },
    { title: 'from a recorded .25', value: .75, setup: oneKey({ upperVelocity: .25 }) },
    { title: 'from a recorded .75', value: .5, setup: oneKey({ upperVelocity: .75 }) },
    { title: 'from an explicit upper limit', value: .75, setup: oneKey({ upperVelocity: 1 }) },
    { title: 'the double just above the saved lower bound, unrounded', value: Number('.20000000000000004') },
    { title: 'the inclusive upper limit', value: 1 },
    { title: 'a short fraction', value: .25 },
    { title: 'the double just below .5, unrounded', value: .49999999999999994 },
    { title: 'the double just below the upper limit, unrounded', value: .9999999999999999 },
    { title: 'a fraction with the tuning at its mapped lower limit', value: .75, setup: zone({ tuneSemitones: -38 }) },
    { title: 'a fraction with the tuning at its mapped upper limit', value: .75, setup: zone({ tuneSemitones: 38 }) },
    { title: 'a fraction with an asymmetric mapping at its tuning limit', value: .25, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'the upper limit with an asymmetric mapping at its tuning limit', value: 1, setup: zone({ upperKey: 80, tuneSemitones: 28 }) },
    { title: 'over an absent upper velocity', value: .25, setup: zone({ upperVelocity: undefined }) },
    { title: 'just above an absent lower velocity, from .2 on one key', value: .0000000000000001, setup: oneKey({ upperVelocity: .2, lowerVelocity: undefined }) },
    { title: 'the upper limit over an absent lower velocity, from .2 on one key', value: 1, setup: oneKey({ upperVelocity: .2, lowerVelocity: undefined }) },
    { title: 'just above the effective 0 of an absent lower velocity', value: .0000000000000001, setup: zone({ lowerVelocity: undefined }) },
    { title: 'just above an explicit zero lower velocity', value: .0000000000000001, setup: zone({ lowerVelocity: 0 }) },
    { title: 'touching a same-key peer at its lower bound', value: .5, setup: upperVelocityPair() },
    { title: 'the double just below a same-key peer, unrounded', value: .49999999999999994, setup: upperVelocityPair() },
    { title: 'well below a same-key peer', value: .25, setup: upperVelocityPair() },
    { title: 'touching a same-key peer at its lower bound, in slot 1 behind the peer', value: .5, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'the double just below a same-key peer, in slot 1 behind the peer', value: .49999999999999994, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'well below a same-key peer, in slot 1 behind the peer', value: .25, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'the upper limit across a peer band on disjoint keys', value: 1, setup: upperVelocityPair(false, true) },
    { title: 'inside a peer band on disjoint keys', value: .75, setup: upperVelocityPair(false, true) },
    { title: 'at the lower bound of a peer band on disjoint keys', value: .5, setup: upperVelocityPair(false, true) },
    { title: 'touching a peer that shares one MIDI key', value: .5, setup: upperVelocitySharedKey },
    { title: 'touching the upper-side peer with a lower-side peer on the same keys', value: .5, setup: upperVelocityLowerPeer },
    { title: 'the upper limit beside only a lower-side peer on the same keys', value: 1, setup: all(upperVelocityPair(), zone({ lowerVelocity: 0, upperVelocity: .2 }, 1)) },
  ],
  malformed: [...finiteNumber(-.01, 1.01, 1.0000001), ['the smallest negative double', -5e-324], ['the double just above the limit', 1.0000000000000002]],
  unchanged: [
    { title: 'a recorded .25', value: .25, setup: oneKey({ upperVelocity: .25 }) },
    { title: 'a recorded .75', value: .75, setup: oneKey({ upperVelocity: .75 }) },
    { title: 'an explicit upper limit', value: 1, setup: oneKey({ upperVelocity: 1 }) },
    { title: 'the effective 1 of an absent upper velocity', value: 1, setup: zone({ upperVelocity: undefined }) },
  ],
  // The schema admits 0..1, but the saved zone needs lower < upper, and a peer on overlapping keys caps the bound at its own lower bound, inclusive.
  invalid: [
    { title: 'the saved lower bound itself', value: .2 },
    { title: 'the double just below the saved lower bound', value: Number('.19999999999999998') },
    { title: 'zero, below the saved lower bound', value: 0 },
    { title: 'zero over an absent lower velocity, an empty band', value: 0, setup: zone({ lowerVelocity: undefined }) },
    { title: 'zero over an explicit zero lower velocity, an empty band', value: 0, setup: zone({ lowerVelocity: 0 }) },
    { title: 'the upper limit, overlapping a same-key peer', value: 1, setup: upperVelocityPair() },
    { title: 'inside a same-key peer band', value: .75, setup: upperVelocityPair() },
    { title: 'the double just above the lower bound of a same-key peer', value: .5000000000000001, setup: upperVelocityPair() },
    { title: 'the upper limit, overlapping a same-key peer, in slot 1 behind the peer', value: 1, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'inside a same-key peer band, in slot 1 behind the peer', value: .75, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'the double just above the lower bound of a same-key peer, in slot 1 behind the peer', value: .5000000000000001, setup: upperVelocityPair(true), zoneIndex: 1 },
    { title: 'the double just above the lower bound of a peer that shares one MIDI key', value: .5000000000000001, setup: upperVelocitySharedKey },
  ],
};

const NAME: Row = {
  action: 'edit-sampler-zone-name', key: 'name', contextKey: 'expectedSamplerZoneNameEdit',
  label: 'Edit variant Sampler key-zone name: ', operationId: 'human-variant-sampler-zone-name-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone name.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone name.',
    unchanged: 'Change the recorded Sampler key-zone name before submitting this edit.',
    invalid: 'Choose a changed zone name of at most 80 characters containing non-whitespace text, or empty text to clear the name.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its name.',
  },
  next: zone => zone.name === 'Edited recorded zone' ? 'Other recorded zone' : 'Edited recorded zone',
  // Empty text deletes the optional name; any other text is stored exactly as given.
  stored: (zone, value) => { const next = { ...zone }; if (value === '') delete next.name; else next.name = value; return next; },
  commits: [
    { title: 'the default proposal over the recorded name', value: 'Edited recorded zone' },
    { title: 'plain text', value: 'Edited name' },
    { title: 'surrounding whitespace, untrimmed', value: '  exact name \t\n' },
    { title: 'literal markup, verbatim', value: '<img src=x> &🙂 name' },
    { title: 'the inclusive limit of 80 code units', value: 'x'.repeat(80) },
    { title: '40 emoji, 80 code units', value: '🙂'.repeat(40) },
    { title: 'empty text clearing the recorded name of slot 0', value: '', setup: twoRecordedZones },
    { title: 'empty text clearing the recorded name of slot 1', value: '', setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'exact text over an absent name', value: ' Added name ', setup: zone({ name: undefined }) },
    { title: 'beside the tuning at its mapped lower limit', value: 'Edited recorded zone', setup: zone({ tuneSemitones: -38 }) },
    { title: 'beside the tuning at its mapped upper limit', value: 'Edited recorded zone', setup: zone({ tuneSemitones: 38 }) },
    { title: 'beside keys 12 to 12, 48 below the root, with tuning 28', value: 'Edited recorded zone', setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'beside keys 12 to 80 with tuning 28 at its mapped upper limit', value: 'Edited recorded zone', setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
  ],
  malformed: [['missing', undefined], ['null', null], ['number', 51], ['NaN', NaN], ['infinity', Infinity], ['true', true], ['false', false], ['object', {}], ['array', []], ['81 code units', 'x'.repeat(81)], ['41 emoji, 82 code units', '🙂'.repeat(41)]],
  unchanged: [
    { title: 'a recorded name', value: 'Recorded name', setup: zone({ name: 'Recorded name' }) },
    { title: 'a recorded name with surrounding spaces', value: '  exact existing name  ', setup: zone({ name: '  exact existing name  ' }) },
    { title: 'a recorded name of 80 code units', value: 'x'.repeat(80), setup: zone({ name: 'x'.repeat(80) }) },
    { title: 'a recorded name of 40 emoji', value: '🙂'.repeat(40), setup: zone({ name: '🙂'.repeat(40) }) },
    { title: 'the empty text of an absent name', value: '', setup: zone({ name: undefined }) },
  ],
  // The value schema admits whitespace-only text, but a saved zone name needs a non-whitespace character.
  invalid: [
    { title: 'spaces only', value: '   ' },
    { title: 'a tab and a line break only', value: '\t\n' },
  ],
};

const ENVELOPE_MODE: Row = {
  action: 'edit-sampler-zone-envelope-mode', key: 'mode', contextKey: 'expectedSamplerZoneEnvelopeModeEdit',
  label: 'Edit variant Sampler key-zone envelope mode: ', operationId: 'human-variant-sampler-zone-envelope-mode-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone envelope mode.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone envelope mode.',
    unchanged: 'Change the recorded Sampler key-zone envelope mode before submitting this edit.',
    invalid: 'Choose Shared or Zone envelope mode with valid captured attack (0–5 seconds) and release (0–10 seconds).',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its envelope mode.',
  },
  next: zone => zone.envelope ? 'shared' : 'zone',
  stored: (zone, mode, device) => { const next = { ...zone }; if (mode === 'shared') delete next.envelope; else next.envelope = { attackSeconds: device.parameters.attack?.value ?? 0.005, releaseSeconds: device.parameters.release?.value ?? 0.2 }; return next; },
  commits: [
    ...envelopeModeShapes.map(([shape, envelope]) => ({ title: 'Shared over a saved envelope with ' + shape + ' shape settings', value: 'shared', setup: envelopeModeSaved(envelope) })),
    ...envelopeModeSeeds.map(([label, attack, release]) => ({ title: 'Zone from the captured shared times, ' + label, value: 'zone', setup: envelopeModeShared(attack, release) })),
    { title: 'Shared with the tuning at its mapped lower limit', value: 'shared', setup: zone({ tuneSemitones: -38 }) },
    { title: 'Shared with the tuning at its mapped upper limit', value: 'shared', setup: zone({ tuneSemitones: 38 }) },
    { title: 'Shared with an asymmetric mapping and its tuning boundary at saved upper key 12', value: 'shared', setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'Shared with an asymmetric mapping and its tuning boundary at saved upper key 80', value: 'shared', setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
    ...envelopeModeOptional.map(field => ({ title: 'Shared over an absent ' + field, value: 'shared', setup: zone({ [field]: undefined }) })),
    { title: 'Shared on the second of two recorded slots only', value: 'shared', setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'Shared on the final sixteenth recorded slot only', value: 'shared', setup: sixteenZones, zoneIndex: 15 },
  ],
  malformed: [['missing', undefined], ['null', null], ['true', true], ['false', false], ['zero', 0], ['one', 1], ['empty', ''], ['wrong case', 'Zone'], ['spaces', ' shared '], ['other text', 'other'], ['array', []], ['object', {}]],
  unchanged: [
    { title: 'the recorded Zone envelope', value: 'zone' },
    { title: 'a recorded Shared mode with no envelope', value: 'shared', setup: zone({ envelope: undefined }) },
  ],
  invalid: envelopeModeOutOfRange.map(([field, time]) => ({ title: 'Zone from a captured shared ' + field + ' of ' + time, value: 'zone', setup: envelopeModeShared(field === 'attack' ? time : .1, field === 'release' ? time : .2) })),
};

/** Records the Sampler's shared attack or release time beside a recorded Zone envelope, within parameter limits (-1..12) wide enough for times past the Zone's own 5 or 10 seconds. */
const envelopeSharedTime = (key: 'attack' | 'release', value: number): Setup => project => { samplerOf(project).parameters[key] = { id: key, name: 'Captured shared ' + key, value, defaultValue: .1, min: -1, max: 12, unit: 's', automatable: true }; };

const ATTACK: Row = {
  action: 'edit-sampler-zone-attack', key: 'attackSeconds', contextKey: 'expectedSamplerZoneAttackEdit',
  label: 'Edit variant Sampler key-zone attack: ', operationId: 'human-variant-sampler-zone-attack-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone attack.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone attack.',
    unchanged: 'Change the recorded Sampler key-zone attack before submitting this edit.',
    invalid: 'Keep the zone attack within the canonical limits from 0 to 5 seconds.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its attack.',
  },
  next: zone => zone.envelope?.attackSeconds === .02 ? .03 : .02,
  // Only the attack of the selected slot's own Zone envelope changes; release and any decay or sustain stay as saved.
  stored: (zone, attackSeconds) => ({ ...zone, envelope: { ...zone.envelope!, attackSeconds } }),
  // Each value commits exactly, with release, the optional decay and sustain, the rest of the zone, its peers and the shared parameters intact.
  commits: [
    { title: 'the recorded .01 raised', value: .02 },
    { title: 'exactly 0, the inclusive lower limit', value: 0 },
    { title: 'exactly one microsecond, unrounded', value: .000001 },
    { title: 'exactly half a second', value: .5 },
    { title: 'a long fraction, unrounded', value: 1.23456789 },
    { title: 'exactly 5, the inclusive upper limit', value: 5 },
    { title: 'slot 0 of two recorded zones, every other setting exact', value: .02, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, every other setting exact', value: .03, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'the final sixteenth slot, replacing no other zone', value: .02, setup: sixteenZones, zoneIndex: 15 },
    { title: 'keeping the tuning at its mapped lower limit -38', value: .02, setup: zone({ tuneSemitones: -38 }) },
    { title: 'keeping the tuning at its mapped upper limit 38', value: .02, setup: zone({ tuneSemitones: 38 }) },
    { title: 'keeping an asymmetric mapping and its tuning boundary at saved upper key 12', value: .02, setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'keeping an asymmetric mapping and its tuning boundary at saved upper key 80', value: .02, setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'preserving an absent optional decay', value: .2, setup: envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, sustainLevel: .6 }) },
    { title: 'preserving an absent optional sustain', value: .2, setup: envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1 }) },
    ...envelopeModeOptional.map(field => ({ title: 'preserving an absent unrelated ' + field, value: .2, setup: zone({ [field]: undefined }) })),
    { title: 'on the selected Zone slot beside a Shared peer', value: .2, setup: all(twoRecordedZones, zone({ envelope: undefined }, 1)) },
    { title: 'with absent shared times, inserting no shared parameter', value: .2 },
    { title: 'with a shared attack of 6 seconds, past the Zone limit, left exact', value: .2, setup: envelopeSharedTime('attack', 6) },
    { title: 'with a shared release of 11 seconds, past the Zone limit, left exact', value: .2, setup: envelopeSharedTime('release', 11) },
  ],
  malformed: [['missing', undefined], ['null', null], ['numeric string', '0.2'], ['true', true], ['false', false], ['array', []], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity], ['just below the lower limit', -.000001], ['just above the upper limit', 5.000001]],
  unchanged: [
    { title: 'the recorded .01', value: .01 },
  ],
  // The schema already holds attack to 0..5 seconds and no other zone field limits it, so the invalid guard cannot fire. Its validity check fails
  // only for a slot without a Zone envelope or for a malformed device, which both layers refuse first (see the attack rules).
  invalid: [],
};

/** Removes one optional shape setting, decay or sustain, from the first recorded zone's own Zone envelope. */
const releaseWithout = (field: 'decaySeconds' | 'sustainLevel'): Setup => project => { delete zoneAt(project).envelope![field]; };
const RELEASE: Row = {
  action: 'edit-sampler-zone-release', key: 'releaseSeconds', contextKey: 'expectedSamplerZoneReleaseEdit',
  label: 'Edit variant Sampler key-zone release: ', operationId: 'human-variant-sampler-zone-release-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone release.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone release.',
    unchanged: 'Change the recorded Sampler key-zone release before submitting this edit.',
    invalid: 'Keep the zone release within the canonical limits from 0 to 10 seconds.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its release.',
  },
  next: zone => zone.envelope?.releaseSeconds === .02 ? .03 : .02,
  // Only the release of the slot's own Zone envelope changes: its attack, and its decay and sustain where saved, stay exact.
  stored: (zone, releaseSeconds) => ({ ...zone, envelope: { ...zone.envelope!, releaseSeconds } }),
  // The edit needs a Zone envelope in the selected slot; the recorded zone's is attack .01, release .2, decay .1 and sustain .6.
  commits: [
    { title: 'the recorded .2 lowered', value: .02 },
    { title: 'exactly 0, the inclusive lower limit', value: 0 },
    { title: 'exactly .000001, a tiny time, unrounded', value: .000001 },
    { title: 'exactly .5', value: .5 },
    { title: 'exactly 1.23456789, a long fraction, unrounded', value: 1.23456789 },
    { title: 'exactly 10, the inclusive upper limit', value: 10 },
    { title: 'with the tuning at its mapped lower limit', value: .02, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: .02, setup: zone({ tuneSemitones: 38 }) },
    { title: 'with an asymmetric mapping and its tuning boundary at saved upper key 12', value: .02, setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'with an asymmetric mapping and its tuning boundary at saved upper key 80', value: .02, setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'over a saved envelope without the optional decay', value: .3, setup: releaseWithout('decaySeconds') },
    { title: 'over a saved envelope without the optional sustain', value: .3, setup: releaseWithout('sustainLevel') },
    ...envelopeModeOptional.map(field => ({ title: 'over an absent unrelated ' + field, value: .3, setup: zone({ [field]: undefined }) })),
    { title: 'with no captured shared attack or release, inserting neither', value: .3 },
    { title: 'beside a captured shared attack of 6 seconds, past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('attack', 6) },
    { title: 'beside a captured shared release of 11 seconds, past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('release', 11) },
    { title: 'slot 0 of two recorded zones, the other kept exact', value: .02, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, the other kept exact', value: .03, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'slot 0 beside a Shared peer in slot 1, which stays Shared', value: .3, setup: all(twoRecordedZones, zone({ envelope: undefined }, 1)) },
    { title: 'the final sixteenth recorded slot, replacing no other zone', value: .02, setup: sixteenZones, zoneIndex: 15 },
  ],
  malformed: [['missing', undefined], ['null', null], ['the numeric string of the recorded .2', '0.2'], ['true', true], ['false', false], ['array', []], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity], ['just below the lower limit 0', -.000001], ['just above the upper limit 10', 10.000001]],
  unchanged: [
    { title: 'the recorded .2', value: .2 },
  ],
  // The schema already holds release to 0..10, as the saved Zone envelope does, and no other zone field or peer limits it, so the invalid guard cannot fire.
  invalid: [],
};

/** Sets fields of the first recorded zone's own Zone envelope; undefined removes the field. */
const decayEnvelope = (fields: Partial<Record<keyof NonNullable<Zone['envelope']>, unknown>>): Setup => project => {
  const envelope = zoneAt(project).envelope! as Any;
  for (const [key, value] of Object.entries(fields)) if (value === undefined) delete envelope[key]; else envelope[key] = value;
};
/** Saved Zone envelopes without optional shape settings, as [what is missing, the fields removed, the decays proposed]. The capture probes a missing
 * decay with 0, but the unchanged check compares the missing value itself, so 0 over it is a change. */
const decayAbsentShapes: [string, Partial<Record<keyof NonNullable<Zone['envelope']>, undefined>>, number[]][] = [
  ['decay', { decaySeconds: undefined }, [0, .4]], ['decay or sustain', { decaySeconds: undefined, sustainLevel: undefined }, [0, .4]], ['sustain', { sustainLevel: undefined }, [.3]],
];
const DECAY: Row = {
  action: 'edit-sampler-zone-decay', key: 'decaySeconds', contextKey: 'expectedSamplerZoneDecayEdit',
  label: 'Edit variant Sampler key-zone decay: ', operationId: 'human-variant-sampler-zone-decay-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone decay.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone decay.',
    unchanged: 'Change the recorded Sampler key-zone decay before submitting this edit.',
    invalid: 'Keep the zone decay within the canonical limits from 0 to 10 seconds.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its decay.',
  },
  next: zone => zone.envelope?.decaySeconds === .02 ? .03 : .02,
  // Only the decay of the slot's own Zone envelope changes, and a missing decay is added: attack, release and a saved sustain stay exact.
  stored: (zone, decaySeconds) => ({ ...zone, envelope: { ...zone.envelope!, decaySeconds } }),
  // The edit needs a Zone envelope in the selected slot; the recorded zone's is attack .01, release .2, decay .1 and sustain .6.
  commits: [
    { title: 'the recorded .1 lowered to .02', value: .02 },
    { title: 'exactly 0 seconds, the inclusive lower limit, with attack and the optional shape intact', value: 0 },
    { title: 'exactly .000001 seconds, unrounded, with attack and the optional shape intact', value: .000001 },
    { title: 'exactly .5 seconds, with attack and the optional shape intact', value: .5 },
    { title: 'exactly 1.23456789 seconds, unrounded, with attack and the optional shape intact', value: 1.23456789 },
    { title: 'exactly 10 seconds, the inclusive upper limit, with attack and the optional shape intact', value: 10 },
    { title: 'retaining the tuning at its mapped lower limit', value: .02, setup: zone({ tuneSemitones: -38 }) },
    { title: 'retaining the tuning at its mapped upper limit', value: .02, setup: zone({ tuneSemitones: 38 }) },
    { title: 'retaining an asymmetric saved mapping and its tuning boundary at saved upper key 12', value: .02, setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'retaining an asymmetric saved mapping and its tuning boundary at saved upper key 80', value: .02, setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
    ...decayAbsentShapes.flatMap(([missing, fields, proposals]) => proposals.map(value => ({ title: 'exactly ' + value + ' on a saved Zone envelope without ' + missing, value, setup: decayEnvelope(fields) }))),
    ...envelopeModeOptional.map(field => ({ title: 'beside an absent unrelated ' + field, value: .3, setup: zone({ [field]: undefined }) })),
    { title: 'with no captured shared attack or release, inserting neither', value: .3 },
    { title: 'beside a captured shared attack of 6 seconds, past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('attack', 6) },
    { title: 'beside a captured shared release of 11 seconds, past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('release', 11) },
    { title: 'slot 0 of two recorded zones, the other kept exact', value: .02, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, on its own Zone envelope, the other kept exact', value: .03, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'slot 0 beside a Shared peer in slot 1, which stays Shared', value: .3, setup: all(twoRecordedZones, zone({ envelope: undefined }, 1)) },
    { title: 'the final sixteenth recorded slot, on its own Zone envelope, replacing no other zone', value: .02, setup: sixteenZones, zoneIndex: 15 },
  ],
  malformed: [['missing', undefined], ['null', null], ['numeric string', '0.2'], ['true', true], ['false', false], ['array', []], ['object', {}], ['NaN', NaN], ['infinity', Infinity], ['negative infinity', -Infinity], ['negative', -.000001], ['above maximum', 10.000001]],
  unchanged: [
    { title: 'the recorded optional .1', value: .1 },
    { title: 'an existing boundary 0', value: 0, setup: decayEnvelope({ decaySeconds: 0 }) },
    { title: 'an existing boundary 10', value: 10, setup: decayEnvelope({ decaySeconds: 10 }) },
  ],
  // The schema holds decay to 0..10 seconds, as the saved Zone envelope does, and no other zone field, peer or device setting limits it; a slot without
  // a Zone envelope is refused as ineligible before the guards. So the invalid guard cannot fire.
  invalid: [],
};

/** The saved Zone envelope shapes without a sustain, sustain absent and both absent: a sustain edit stores its proposal in them explicitly, 1 included. */
const sustainAbsentShapes = envelopeModeShapes.filter(([, envelope]) => !Object.hasOwn(envelope, 'sustainLevel'));
const SUSTAIN: Row = {
  action: 'edit-sampler-zone-sustain', key: 'sustainLevel', contextKey: 'expectedSamplerZoneSustainEdit',
  label: 'Edit variant Sampler key-zone sustain: ', operationId: 'human-variant-sampler-zone-sustain-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone sustain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone sustain.',
    unchanged: 'Change the recorded Sampler key-zone sustain before submitting this edit.',
    invalid: 'Keep the zone sustain within the canonical limits from 0 to 1.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its sustain.',
  },
  next: zone => zone.envelope?.sustainLevel === .02 ? .03 : .02,
  // Only the selected slot's own Zone envelope takes the value: its attack, release and decay, and the Sampler's shared parameters, stay as recorded.
  stored: (zone, sustainLevel) => ({ ...zone, envelope: { ...zone.envelope!, sustainLevel } }),
  // The recorded zone has its own Zone envelope with sustain .6. An absent sustain has no recorded value, so every proposal over it, 1 included, is a change.
  commits: [
    { title: 'the default proposal .02 over the recorded .6', value: .02 },
    { title: 'the inclusive lower limit 0', value: 0 },
    { title: 'a tiny fraction above 0, unrounded', value: .000001 },
    { title: 'one half, .5', value: .5 },
    { title: 'a long fraction, unrounded', value: .23456789 },
    { title: 'the inclusive upper limit 1', value: 1 },
    { title: 'with the tuning at its mapped lower limit', value: .02, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: .02, setup: zone({ tuneSemitones: 38 }) },
    { title: 'beside keys 12 to 12, 48 below the root, with tuning 28', value: .02, setup: zone({ lowerKey: 12, upperKey: 12, tuneSemitones: 28 }) },
    { title: 'beside keys 12 to 80 with tuning 28 at its mapped upper limit', value: .02, setup: zone({ lowerKey: 12, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'slot 0 of two recorded zones', value: .02, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, on its own copy of the Zone envelope', value: .03, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'the final sixteenth slot, on its own copy of the Zone envelope', value: .02, setup: sixteenZones, zoneIndex: 15 },
    { title: 'slot 0 beside a Shared peer without an envelope', value: .3, setup: all(twoRecordedZones, zone({ envelope: undefined }, 1)) },
    { title: 'over an absent decay, which stays absent', value: .3, setup: envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, sustainLevel: .6 }) },
    ...envelopeModeOptional.map(field => ({ title: 'over an absent ' + field, value: .3, setup: zone({ [field]: undefined }) })),
    { title: 'beside absent shared attack and release parameters, adding neither', value: .3 },
    { title: 'beside a shared attack of 6 seconds past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('attack', 6) },
    { title: 'beside a shared release of 11 seconds past the Zone limit, kept as recorded', value: .3, setup: envelopeSharedTime('release', 11) },
    ...sustainAbsentShapes.flatMap(([shape, envelope]) => [1, .4].map(value => ({ title: 'materialized explicitly as ' + value + ' over a saved envelope with ' + shape, value, setup: envelopeModeSaved(envelope) }))),
  ],
  malformed: [['missing', undefined], ['null', null], ['numeric string', '0.2'], ['true', true], ['false', false], ['array', []], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity], ['negative, just below 0', -.000001], ['above the maximum 1', 1.000001]],
  unchanged: [
    { title: 'the recorded .6', value: .6 },
    { title: 'a recorded lower limit 0', value: 0, setup: envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: 0 }) },
    { title: 'a recorded upper limit 1', value: 1, setup: envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: 1 }) },
  ],
  // The schema already holds sustain to 0..1, a saved envelope sets no other limit on it, and eligibility already requires a Zone envelope, so the invalid guard cannot fire.
  invalid: [],
};

/** Every non-boolean value the reverse and loop flags refuse, labelled as the per-property files labelled them. */
const wavSourceFlagMalformed: [string, unknown][] = [['undefined', undefined], ['null', null], ['string true', 'true'], ['string false', 'false'], ['zero', 0], ['one', 1], ['negative', -1], ['fraction', .5], ['array', []], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity]];
/** Every kind and mime type a zone's WAV source may have, as [kind, mimeType]. */
const wavSourceTypes = (['audio', 'audition'] as const).flatMap(kind => ['audio/wav', 'audio/x-wav', 'audio/wave'].map(mimeType => [kind, mimeType] as const));
/** Sets fields of the first recorded zone's source asset. */
const wavSourceAsset = (fields: Partial<AIMuseProject['assets'][string]>): Setup => project => { Object.assign(project.assets[zoneAt(project).assetId], fields); };
/** Each way the first recorded zone's source stops being a WAV source, as [title, change]. */
const wavSourceDefects: [string, Setup][] = [
  ['missing source', project => { delete project.assets[zoneAt(project).assetId]; }],
  ['wrong source id', project => { project.assets[zoneAt(project).assetId].id = 'mismatched_source_identity'; }],
  // Every asset kind but audio and audition, so the check names exactly those two.
  ...(['midi', 'soundfont', 'plugin-state', 'analysis', 'checkpoint'] as const).map(kind => [kind + ' kind', wavSourceAsset({ kind })] as [string, Setup]),
  ['non-WAV mime', wavSourceAsset({ mimeType: 'application/octet-stream' })],
];
/** The source asset fields the operation records, each changed in turn by the drift rules. */
const wavSourceFields = ['revision', 'kind', 'createdAt', 'createdBy', 'sha256', 'byteLength', 'sampleRate', 'channels', 'durationSamples'] as const;
/** The source record Main writes into the operation: the recorded zone's asset id and the asset's reference fields. */
const wavSourceReference = (project: AIMuseProject, zoneIndex = 0) => {
  const assetId = zoneAt(project, zoneIndex).assetId, { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = project.assets[assetId];
  return { assetId, reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } };
};
/** Changes one recorded field of a source asset, which stays a WAV source. */
const wavSourceDrift = (assetId: string, field: typeof wavSourceFields[number]): Setup => project => {
  const asset = project.assets[assetId];
  if (field === 'revision') asset.revision++; else if (field === 'kind') asset.kind = 'audition'; else if (field === 'createdAt') asset.createdAt = '2026-10-01T00:00:00.000Z'; else if (field === 'createdBy') asset.createdBy = 'changed-source-creator';
  else if (field === 'sha256') asset.sha256 = 'f'.repeat(64); else if (field === 'byteLength') asset.byteLength++; else if (field === 'sampleRate') asset.sampleRate = 44100; else if (field === 'channels') asset.channels = 1; else asset.durationSamples = 4097;
};
/** Each complete original device the reverse and loop files broke beyond repair, as [title, change]: the edit's own flag of another type, an out-of-range zone setting, overlapping zones or a non-finite parameter. */
const wavSourceMalformedOriginals = (flag: 'reverse' | 'loopEnabled'): [string, (device: Any) => void][] => [
  [flag + ' string', device => { device.sampler.keyZones[0][flag] = 'false'; }], [flag + ' number', device => { device.sampler.keyZones[0][flag] = 0; }], [flag + ' null', device => { device.sampler.keyZones[0][flag] = null; }],
  ['zone gain invalid', device => { device.sampler.keyZones[0].gainDb = 13; }], ['zone tuning invalid', device => { device.sampler.keyZones[0].tuneSemitones = 49; }], ['envelope attack invalid', device => { device.sampler.keyZones[0].envelope.attackSeconds = 6; }],
  ['overlapping peers', device => { device.sampler.keyZones.push(structuredClone(device.sampler.keyZones[0])); }], ['parameter invalid', device => { device.parameters.gain.defaultValue = NaN; }],
];
/** The reverse edit's refusal of a missing or non-WAV source, and the observation guard's refusal once its comparison changed. */
const reverseWavSource = 'The captured zone WAV source is unavailable. Compare again before changing its reverse flag.';
const reverseObserved = 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and reverse flag.';
const REVERSE: Row = {
  action: 'edit-sampler-zone-reverse', key: 'reverse', contextKey: 'expectedSamplerZoneReverseEdit',
  label: 'Edit variant Sampler key-zone reverse: ', operationId: 'human-variant-sampler-zone-reverse-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone reverse flag.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone reverse flag.',
    unchanged: 'Change the recorded Sampler key-zone reverse flag before submitting this edit.',
    invalid: 'Keep the complete original Sampler valid when changing the recorded zone reverse flag.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its reverse flag.',
  },
  // Main also refuses a missing or non-WAV source asset for the slot, and the operation records the source it checked (see the reverse rules).
  source: true,
  next: zone => !(zone.reverse ?? false),
  // Only the selected slot's flag changes; an absent flag reads as false and is stored explicitly once edited.
  stored: (zone, reverse) => ({ ...zone, reverse }),
  // The recorded zone plays forward (false) on keys 50 to 70 at root 60, tuned .5, with its own Zone envelope; its source is an audio/wav asset.
  commits: [
    { title: 'the recorded false reversed, keeping its Zone envelope and shape', value: true },
    { title: 'from false on one key, keeping its root and key mapping', value: true, setup: oneKey({ reverse: false }) },
    { title: 'from true on one key, keeping its root and key mapping', value: false, setup: oneKey({ reverse: true }) },
    { title: 'with the tuning at its mapped lower limit', value: true, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: true, setup: zone({ tuneSemitones: 38 }) },
    { title: 'false from true, keeping an asymmetric mapping and its tuning boundary', value: false, setup: zone({ reverse: true, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'true from false, keeping an asymmetric mapping and its tuning boundary', value: true, setup: zone({ reverse: false, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'slot 0 of two recorded zones, every other setting exact', value: true, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, every other setting exact', value: true, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'the final sixteenth slot, replacing no other zone', value: true, setup: sixteenZones, zoneIndex: 15 },
    { title: 'over an absent reverse, read as false', value: true, setup: zone({ reverse: undefined }) },
    { title: 'on a Shared slot, which stays without an envelope', value: true, setup: zone({ envelope: undefined }) },
  ],
  malformed: wavSourceFlagMalformed,
  unchanged: [
    { title: 'a recorded false on one key', value: false, setup: oneKey({ reverse: false }) },
    { title: 'a recorded true on one key', value: true, setup: oneKey({ reverse: true }) },
    { title: 'the effective false of an absent reverse', value: false, setup: zone({ reverse: undefined }) },
  ],
  // The schema holds the flag to a boolean and no other zone field or peer limits it, so the invalid guard cannot fire. Its validity check fails only
  // for a malformed saved device, which the request and context schemas refuse first in Main and the draft's check of its capture refuses as stale (see the reverse rules).
  invalid: [],
};

/** The loop edit's refusal of a missing or non-WAV source, and the observation guard's refusal once its comparison changed; the guard names the flag loopEnabled. */
const loopWavSource = 'The captured zone WAV source is unavailable. Compare again before changing its loop flag.';
const loopObserved = 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and loopEnabled flag.';
const LOOP: Row = {
  action: 'edit-sampler-zone-loop', key: 'loopEnabled', contextKey: 'expectedSamplerZoneLoopEdit',
  label: 'Edit variant Sampler key-zone loop: ', operationId: 'human-variant-sampler-zone-loop-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone loop flag.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone loop flag.',
    unchanged: 'Change the recorded Sampler key-zone loop flag before submitting this edit.',
    invalid: 'Keep the complete original Sampler valid when changing the recorded zone loop flag.',
    modelStale: 'Compare again and reload this recorded Sampler key-zone slot before editing its loop flag.',
  },
  // Main also refuses a missing or non-WAV source asset for the slot, and the operation records the source it checked (see the loop rules).
  source: true,
  next: zone => !(zone.loopEnabled ?? false),
  // Only the selected slot's flag changes; an absent flag reads as false and is stored explicitly once edited.
  stored: (zone, loopEnabled) => ({ ...zone, loopEnabled }),
  // The recorded zone does not loop (false) on keys 50 to 70 at root 60, tuned .5, with its own Zone envelope; its source is an audio/wav asset.
  commits: [
    { title: 'the recorded false enabled, keeping its Zone envelope and shape', value: true },
    { title: 'from false on one key, keeping its root and key mapping', value: true, setup: oneKey({ loopEnabled: false }) },
    { title: 'from true on one key, keeping its root and key mapping', value: false, setup: oneKey({ loopEnabled: true }) },
    { title: 'with the tuning at its mapped lower limit', value: true, setup: zone({ tuneSemitones: -38 }) },
    { title: 'with the tuning at its mapped upper limit', value: true, setup: zone({ tuneSemitones: 38 }) },
    { title: 'false from true, keeping an asymmetric mapping and its tuning boundary', value: false, setup: zone({ loopEnabled: true, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'true from false, keeping an asymmetric mapping and its tuning boundary', value: true, setup: zone({ loopEnabled: false, upperKey: 80, tuneSemitones: 28 }) },
    { title: 'slot 0 of two recorded zones, every other setting exact', value: true, setup: twoRecordedZones },
    { title: 'slot 1 of two recorded zones, every other setting exact', value: true, setup: twoRecordedZones, zoneIndex: 1 },
    { title: 'the final sixteenth slot, replacing no other zone', value: true, setup: sixteenZones, zoneIndex: 15 },
    { title: 'over an absent loopEnabled, read as false', value: true, setup: zone({ loopEnabled: undefined }) },
    { title: 'on a Shared slot, which stays without an envelope', value: true, setup: zone({ envelope: undefined }) },
  ],
  malformed: wavSourceFlagMalformed,
  unchanged: [
    { title: 'a recorded false on one key', value: false, setup: oneKey({ loopEnabled: false }) },
    { title: 'a recorded true on one key', value: true, setup: oneKey({ loopEnabled: true }) },
    { title: 'the effective false of an absent loopEnabled', value: false, setup: zone({ loopEnabled: undefined }) },
  ],
  // The schema holds the flag to a boolean and no other zone field or peer limits it, so the invalid guard cannot fire. Its validity check fails only
  // for a malformed saved device, which the request and context schemas refuse first in Main and the draft's check of its capture refuses as stale (see the loop rules).
  invalid: [],
};

const ROWS: Row[] = [GAIN, TUNE, ROOT_NOTE, LOWER_KEY, UPPER_KEY, LOWER_VELOCITY, UPPER_VELOCITY, NAME, ENVELOPE_MODE, ATTACK, RELEASE, DECAY, SUSTAIN, REVERSE, LOOP];

/** Keys no proposal may carry: authority, the whole device or zone, and every other edit's own keys. */
const EXTRA_KEYS = [...new Set(['actor', 'transaction', 'operations', 'device', 'changes', 'sampler', 'assetId', 'keyZones', 'reverse', 'loopEnabled', 'rootNote', 'tuneSemitones', 'envelope', 'expectedSamplerSource', 'source', 'reference', 'comparisonCapture', ...ROWS.flatMap(row => [row.key, row.contextKey])])];

describe('variant Sampler key-zone property edits', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let originalZone: SamplerKeyZone, pristine: AIMuseProject;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-zone-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'utility', name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    const peerDeviceId = createId('device'); project.devices[peerDeviceId] = { ...structuredClone(project.devices[deviceId]), id: peerDeviceId, name: 'Retained peer device' }; owner.deviceIds.unshift(peerDeviceId);
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    routeId = createId('sidechain'); peerRouteId = createId('sidechain');
    project.sidechains[routeId] = { ...entity(routeId), revision: 3, createdBy: 'recorded-route-creator', updatedBy: 'recorded-route-editor', sourceTrackId: child.id, destinationDeviceId: deviceId, busIndex: 1, enabled: false };
    project.sidechains[peerRouteId] = { ...entity(peerRouteId), sourceTrackId: master.id, destinationDeviceId: peerDeviceId, busIndex: 0, enabled: true };
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Buffer.from('Retained input bytes remain exact.'));
    const stateBytes = await readFile(sourceFile), stateAssetId = createId('asset'); project.assets[stateAssetId] = { ...entity(stateAssetId), kind: 'plugin-state', name: 'Recorded state bytes', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: sourceFile };
    project.devices[deviceId].stateAssetId = stateAssetId; project.devices[deviceId].presetName = 'Literal saved preset <img src=x>'; project.devices[deviceId].vendor = 'Recorded vendor'; project.devices[deviceId].latencySamples = 32;
    const baseAssetId = createId('asset'), zoneAssetId = createId('asset');
    for (const [id, name] of [[baseAssetId, 'Recorded base sample reference'], [zoneAssetId, 'Recorded zone sample reference']]) project.assets[id] = { ...project.assets[stateAssetId], id, kind: 'audio', name, mimeType: 'audio/wav', sampleRate: 48000, channels: 2, durationSamples: 4096 };
    project.devices[deviceId].builtinKind = 'sampler';
    project.devices[deviceId].sampler = { assetId: baseAssetId, rootNote: 61, sourceStartSample: 13, sourceDurationSamples: 2048, reverse: true, loopEnabled: true, loopCrossfadeSamples: 9,
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: .5, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, reverse: false, loopEnabled: false, loopCrossfadeSamples: 5 }] };
    originalZone = structuredClone(project.devices[deviceId].sampler!.keyZones![0]); pristine = structuredClone(project);
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try {
      expect(audio.start).not.toHaveBeenCalled();
      await recordVariantSubjects(root, [sourceFile, ...writes.mock.calls.map(call => call[0])],
        expect.getState().currentTestName!, evidenceRoot, labels);
    } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  function changeStoredMain(change: Setup) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  /** Starts Main again from the fixture, then applies a case's setup. */
  function reset(setup?: Setup) { const project = structuredClone(pristine); setup?.(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'Recorded device proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeBranch(id: string, change: Setup) { const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph; }
  /** The raw request a caller would send after Compare, proposing the row's next value unless one is given. */
  async function request(row: Row, id: string, value?: unknown, zoneIndex = 0, targetDeviceId = deviceId): Promise<Any> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(candidate => candidate.id === targetDeviceId)!, zone = device.sampler?.keyZones?.[zoneIndex] ?? originalZone;
    return { action: row.action, ...frame(id), expectedComparison: comparison.comparisonCapture, [row.contextKey]: structuredClone(context), expectedDevice: structuredClone(device), zoneIndex, expectedZone: structuredClone(zone), [row.key]: value === undefined ? row.next(zone) : value };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  type Local = Awaited<ReturnType<typeof local>>;
  const capture = (row: Row, l: Local, zoneIndex = 0) => captureSamplerZoneDraft(row.action, l.review, l.project, l.variant, deviceId, zoneIndex);
  const produce = (row: Row, captured: SamplerZoneDraftCapture, l: Pick<Local, 'project' | 'variant'>, value: unknown) => samplerZoneEditRequest(row.action, captured, l.project, l.variant, value) as Any;
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  /** Expects a conflict with no effect at all, and returns its message. */
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  /** Every record stays exact except the target device, whose selected zone becomes the row's stored result. */
  function preserved(before: AIMuseProject, after: AIMuseProject, row: Row, value: unknown, zoneIndex = 0, title = '') {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key], title + ' ' + key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[deviceId];
    original.sampler = { ...original.sampler!, keyZones: original.sampler!.keyZones!.map((zone, index) => index === zoneIndex ? row.stored(zone, value, before.devices[deviceId]) : zone) }; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices, title).toEqual(devices);
  }

  it('covers every table-driven Sampler key-zone property edit exactly once', () => {
    expect(ROWS.map(row => row.action).sort()).toEqual([...SAMPLER_ZONE_PROPERTY_EDIT_ACTIONS].sort());
  });

  describe.each(ROWS.map(row => [row.action, row] as const))('%s', (_action, row) => {
    it('admits only its own strict packet', async () => {
      const id = await prepared(), value = await request(row, id);
      expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
      expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', row.contextKey, 'expectedDevice', 'zoneIndex', 'expectedZone', row.key].sort());
    });
    it('commits one HUMAN device update with its own operation, label and exact history', async () => {
      const id = await prepared(), before = (await projects.getBranch(id))!, mainBefore = structuredClone(main()), bytes = await snapshotBytes(), value = await request(row, id);
      const dispatcher = projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
      vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const after = (await projects.getBranch(id))!; preserved(before, after, row, value[row.key]);
      expect(applied).toHaveBeenCalledTimes(1); const [appliedId, tx, actor, observed] = applied.mock.calls[0];
      expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId.startsWith(row.operationId + '_')).toBe(true);
      expect(tx.label).toBe(row.label + 'Recorded device proposal'); expect(tx.checkpointPolicy).toBe('none');
      const original = before.devices[deviceId];
      const asset = before.assets[original.sampler!.keyZones![0].assetId], { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
      expect(tx.operations).toEqual([{ kind: 'device.update', deviceId, changes: { sampler: { ...original.sampler!, keyZones: original.sampler!.keyZones!.map((zone, index) => index === 0 ? row.stored(zone, value[row.key], original) : zone) } }, expectedRevision: original.revision, expectedDeviceCreatedAt: original.createdAt,
        ...(row.source ? { expectedSamplerSource: { assetId: asset.id, reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } } } : {}) }]);
      expect(observed).toEqual(value);
      for (const field of ['tracks', 'devices', 'automationLanes', 'sidechains', 'lyrics', 'settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
      const snapshotId = main().variants[id].snapshotAssetId!, added = Object.keys(main().assets).filter(key => !Object.hasOwn(mainBefore.assets, key)); expect(added).toEqual([snapshotId]); expect(main().assets).toEqual({ ...mainBefore.assets, [snapshotId]: main().assets[snapshotId] });
      for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
      await projects.undo(projectId); const restored = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(restored[key]).toEqual(before[key]);
      await projects.redo(projectId); const redone = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(redone[key]).toEqual(after[key]);
    });
    it('commits every supported value exactly, through the draft and Main', async () => {
      for (const item of row.commits) {
        reset(item.setup); const zoneIndex = item.zoneIndex ?? 0, id = await prepared(), before = (await projects.getBranch(id))!, l = await local(id);
        const captured = capture(row, l, zoneIndex), saved = structuredClone(captured), packet = produce(row, captured, l, item.value);
        expect(Object.is(packet[row.key], item.value), item.title).toBe(true);
        expect(packet, item.title).toEqual(common.HumanVariantRequestSchema.parse(await request(row, id, item.value, zoneIndex)));
        expect(captured, item.title).toEqual(saved);
        expect(await projects.manageHumanVariants(packet), item.title).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
        preserved(before, (await projects.getBranch(id))!, row, item.value, zoneIndex, item.title);
      }
    });
    it('refuses every malformed value in Main and in the draft', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      for (const [title, bad] of row.malformed) {
        const packet = { ...value, [row.key]: bad };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false);
        expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => produce(row, captured, l, bad), title).toThrow(ZodError);
      }
    });
    it('refuses an unchanged value in Main and in the draft with its own message', async () => {
      for (const item of row.unchanged) {
        reset(item.setup); const zoneIndex = item.zoneIndex ?? 0, id = await prepared(), value = await request(row, id, item.value, zoneIndex);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true);
        expect(await refuse(value, id), item.title).toBe(row.messages.unchanged);
        const l = await local(id), captured = capture(row, l, zoneIndex);
        expect(() => produce(row, captured, l, item.value), item.title).toThrow(exactly(row.messages.unchanged));
      }
    });
    if (row.invalid.length) it('refuses a value the saved zone or its peers do not allow, in Main and in the draft with its own message', async () => {
      for (const item of row.invalid) {
        reset(item.setup); const zoneIndex = item.zoneIndex ?? 0, id = await prepared(), value = await request(row, id, item.value, zoneIndex);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true);
        expect(await refuse(value, id), item.title).toBe(row.messages.invalid);
        const l = await local(id), captured = capture(row, l, zoneIndex);
        expect(() => produce(row, captured, l, item.value), item.title).toThrow(exactly(row.messages.invalid));
      }
    });
    it('refuses a stale comparison, a changed original, a stale draft and changed content with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), stale = structuredClone(value), original = (await projects.getBranch(id))!.devices[deviceId];
      stale.expectedComparison.projectRevision += 1; expect(await refuse(stale, id), 'stale comparison').toBe(row.messages.stale);
      const altered = structuredClone(value); altered.expectedZone = row.stored(altered.expectedZone, value[row.key], original);
      expect(await refuse(altered, id), 'changed original').toBe(SLOT);
      const l = await local(id), captured = capture(row, l);
      // Shallow copies: the draft also checks that its review still observes this very project.
      expect(() => produce(row, { ...captured, projectName: 'Another project' }, l, value[row.key]), 'renamed project').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, zone: row.stored(structuredClone(captured.zone), value[row.key], original) }, l, value[row.key]), 'changed draft original').toThrow(exactly(row.messages.modelStale));
      // The branch already holds exactly the proposed value: drift is still reported as drift, before the unchanged check.
      changeBranch(id, project => { const device = project.devices[deviceId]; device.sampler!.keyZones![0] = row.stored(device.sampler!.keyZones![0], value[row.key], device); });
      expect(await refuse(value, id), 'changed content').toBe(row.messages.changed);
    });
    it('refuses caller-owned keys and requires every captured field', async () => {
      const id = await prepared(), value = await request(row, id);
      const keys = EXTRA_KEYS.filter(field => field !== row.key && field !== row.contextKey);
      const extras = Object.fromEntries(keys.map(field => [field, field === 'actor' ? { kind: 'ai', id: 'fixture-ai' } : field === 'operations' ? [{ kind: 'device.delete', deviceId }] : { rootNote: 0 }]));
      const injected = withRejectedAuthority(value, extras);
      expect(await refuse(injected, id)).toBe(INVALID_REQUEST);
      for (const field of ['expectedProject', 'expectedVariant', 'expectedComparison', row.contextKey, 'expectedDevice', 'zoneIndex', 'expectedZone']) {
        const packet = { ...value }; delete packet[field];
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, field).toBe(false); expect(await refuse(packet, id), field).toBe(INVALID_REQUEST);
      }
    });
    it('refuses an ineligible owner and a missing slot in Main and in the draft', async () => {
      const folder = await prepared(); changeBranch(folder, project => { project.tracks[ownerId].kind = 'folder'; });
      expect(await refuse(await request(row, folder), folder), 'folder owner').toBe(SLOT);
      const l = await local(folder); expect(() => capture(row, l), 'folder owner').toThrow(exactly(CAPTURE_SLOT));
      const midi = await prepared(); changeBranch(midi, project => { project.tracks[ownerId].kind = 'midi'; });
      expect(await refuse(await request(row, midi), midi), 'midi owner').toBe(SLOT);
      const d = await local(midi); expect(() => capture(row, d), 'midi owner').toThrow(exactly(CAPTURE_SLOT));
      const missing = await prepared(); expect(await refuse(await request(row, missing, undefined, 1), missing), 'missing slot').toBe(SLOT);
      const m = await local(missing); expect(() => capture(row, m, 1), 'missing slot').toThrow(exactly(CAPTURE_SLOT));
      // A device that keeps its Sampler settings is still refused when it is not the built-in Sampler.
      for (const [label, change] of [['wrong built-in kind', (device: Any) => { device.builtinKind = 'utility'; }], ['plug-in format', (device: Any) => { device.format = 'vst3'; delete device.builtinKind; }]] as const) {
        const other = await prepared(); changeBranch(other, project => change(project.devices[deviceId]));
        expect(await refuse(await request(row, other), other), label).toBe(SLOT);
        const o = await local(other); expect(() => capture(row, o), label).toThrow(exactly(CAPTURE_SLOT));
      }
    });
    it('edits a configured Sampler on captured audio, aux and master owners', async () => {
      for (const kind of ['audio', 'aux', 'master'] as const) {
        reset(project => { if (kind === 'master') { project.tracks[ownerId].deviceIds = project.tracks[ownerId].deviceIds.filter(id => id !== deviceId); project.tracks[masterId].deviceIds.push(deviceId); project.devices[deviceId].trackId = masterId; } else project.tracks[ownerId].kind = kind; });
        const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id);
        expect(await projects.manageHumanVariants(value), kind).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, row, value[row.key]);
      }
    });
  });

  describe('shared steps, once through the gain edit', () => {
    const row = GAIN;
    it('captures detached settings and emits independent complete packets', async () => {
      const id = await prepared(), { project, variant, review } = await local(id), captured = capture(row, { project, variant, review }), before = structuredClone(captured), a = produce(row, captured, { project, variant }, .75), b = produce(row, captured, { project, variant }, .75);
      expect(captured.context).toEqual(review.comparison.variantDeviceBypassEditContext); expect(captured.device.sampler).toEqual(captured.context.devices.find(device => device.id === deviceId)!.sampler); expect(captured.zoneIndex).toBe(0); expect(captured.zone).toEqual(captured.device.sampler!.keyZones![0]);
      for (const key of [row.contextKey, 'expectedDevice', 'expectedZone', 'expectedProject', 'expectedVariant', 'expectedComparison']) expect(a[key]).not.toBe(b[key]);
      a.expectedZone.name = 'caller detached zone'; a.expectedDevice.sampler.keyZones[0].name = 'caller zone'; a[row.contextKey].devices[0].sampler.assetId = 'caller reference'; a[row.contextKey].tracks[0].deviceIds.reverse();
      review.comparison.variantDeviceBypassEditContext!.devices[0].sampler!.rootNote = 0; expect(captured).toEqual(before); expect(b[row.contextKey]).toEqual(before.context); expect(b.expectedDevice).toEqual(before.device); expect(b.expectedZone).toEqual(before.zone);
    });
    it('keeps all sixteen key zones and saved parameters beyond one hundred', async () => {
      changeStoredMain(project => { sixteenZones(project); for (let n = 0; n < 137; n++) { const key = 'complete_parameter_' + n; project.devices[deviceId].parameters[key] = { id: key, name: key, value: .25, defaultValue: 0, min: 0, max: 1, automatable: true }; } });
      const id = await prepared(), l = await local(id), captured = capture(row, l); expect(captured.device.sampler!.keyZones).toHaveLength(16); expect(Object.keys(captured.device.parameters)).toHaveLength(139);
      const before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(produce(row, captured, l, .75))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, row, .75);
    });
    it.each(['audio', 'instrument', 'aux', 'master'] as const)('edits a configured Sampler on a captured %s owner', async kind => {
      changeStoredMain(project => { if (kind === 'master') { project.tracks[ownerId].deviceIds = project.tracks[ownerId].deviceIds.filter(id => id !== deviceId); project.tracks[masterId].deviceIds.push(deviceId); project.devices[deviceId].trackId = masterId; } else project.tracks[ownerId].kind = kind; });
      const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(row, id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, row, .75);
    });
    it.each(['folder', 'midi'] as const)('refuses a configured Sampler on an ineligible %s owner in Main and in the draft', async kind => {
      const id = await prepared(); changeBranch(id, project => { project.tracks[ownerId].kind = kind; }); await refuse(await request(row, id), id); const l = await local(id); expect(() => capture(row, l)).toThrow();
    });
    it.each(['missing settings', 'wrong builtin kind', ...common.HumanVariantDeviceOriginalSchema.shape.format.options.filter(format => format !== 'builtin')])('refuses %s as a configured Sampler without creating settings', async mode => {
      const id = await prepared(); changeBranch(id, project => { const device = project.devices[deviceId]; delete device.sampler; if (mode === 'wrong builtin kind') device.builtinKind = 'utility'; else if (mode !== 'missing settings') { device.format = mode as typeof device.format; delete device.builtinKind; } });
      await refuse(await request(row, id), id); const l = await local(id); expect(() => capture(row, l)).toThrow();
    });
    it('refuses an absent captured device identity', async () => { const id = await prepared(), value = await request(row, id); value.expectedDevice.id = 'absent-device'; await refuse(value, id); });
    it.each(['device descriptor', 'base root MIDI note', 'base reference', 'zone reference', 'zone envelope', 'owner metadata'] as const)('refuses an altered expected %s', async subject => {
      const id = await prepared(), value = await request(row, id);
      if (subject === 'device descriptor') value.expectedDevice.parameters.gain.unit = 'caller unit'; else if (subject === 'base root MIDI note') value.expectedDevice.sampler.rootNote = 0; else if (subject === 'base reference') value.expectedDevice.sampler.assetId = 'caller-base';
      else if (subject === 'zone reference') value.expectedDevice.sampler.keyZones[0].assetId = 'caller-zone'; else if (subject === 'zone envelope') value.expectedDevice.sampler.keyZones[0].envelope.attackSeconds = .2; else value[row.contextKey].tracks[0].createdBy = 'caller owner';
      await refuse(value, id);
    });
    it.each(['base root MIDI note', 'base loop', 'base range', 'base reverse', 'base reference', 'zone root MIDI note', 'zone envelope', 'device creator', 'saved parameter', 'owner chain', 'owner creator', 'root order', 'asset metadata', 'automation point', 'sidechain'] as const)('refuses captured %s drift', async drift => {
      const id = await prepared(), value = await request(row, id); changeBranch(id, project => {
        const device = project.devices[deviceId], sample = device.sampler!;
        if (drift === 'base root MIDI note') sample.rootNote = 0; else if (drift === 'base loop') sample.loopEnabled = !sample.loopEnabled; else if (drift === 'base range') sample.sourceStartSample!++; else if (drift === 'base reverse') sample.reverse = false; else if (drift === 'base reference') sample.assetId = sample.keyZones![0].assetId;
        else if (drift === 'zone root MIDI note') sample.keyZones![0].rootNote++; else if (drift === 'zone envelope') sample.keyZones![0].envelope!.releaseSeconds = .3; else if (drift === 'device creator') device.createdBy = 'changed creator'; else if (drift === 'saved parameter') device.parameters.gain.defaultValue = 1;
        else if (drift === 'owner chain') project.tracks[ownerId].deviceIds.reverse(); else if (drift === 'owner creator') project.tracks[ownerId].createdBy = 'changed owner'; else if (drift === 'root order') project.trackOrder.reverse();
        else if (drift === 'asset metadata') project.assets[sample.assetId].createdBy = 'changed source'; else if (drift === 'automation point') project.automationLanes[deviceLaneId].points[devicePointId].value = 3; else project.sidechains[routeId].enabled = true;
      }); await refuse(value, id);
    });
    it.each(['device settings', 'context settings', 'context owner', 'project name', 'variant name'] as const)('refuses an altered captured %s before the draft emits a packet', async subject => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), calls = journal.appendTransaction.mock.calls.length;
      if (subject === 'device settings') captured.device.sampler!.keyZones![0].name = 'altered'; else if (subject === 'context settings') captured.context.devices[0].sampler!.reverse = false; else if (subject === 'context owner') captured.context.tracks[0].name = 'altered'; else if (subject === 'project name') captured.projectName = 'another project'; else captured.variantName = 'another variant';
      expect(() => produce(row, captured, l, .75)).toThrow(); expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
    });
    it.each(['project revision', 'variant revision', 'project creation', 'variant creation', 'variant status', 'project name', 'variant name'] as const)('refuses a changed active %s before the draft emits a packet', async field => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), project = structuredClone(l.project), variant = structuredClone(l.variant);
      if (field === 'project revision') project.revision++; else if (field === 'variant revision') variant.revision++; else if (field === 'project creation') project.createdAt = '2026-09-02T03:00:00.000Z'; else if (field === 'variant creation') variant.createdAt = '2026-09-02T03:00:00.000Z'; else if (field === 'variant status') variant.status = 'discarded'; else if (field === 'project name') project.name = 'changed active project'; else variant.name = 'changed active variant';
      expect(() => produce(row, captured, { project, variant }, .75)).toThrow();
    });
    it.each(['context', 'sampler base reference', 'sampler base root', 'device creator', 'owner membership', 'master identity', 'zone root', 'zone mapping', 'zone source'] as const)('refuses an incomplete %s comparison before capture', async missing => {
      const id = await prepared(), l = await local(id), context = l.review.comparison.variantDeviceBypassEditContext! as Any;
      if (missing === 'context') delete l.review.comparison.variantDeviceBypassEditContext; else if (missing === 'sampler base reference') delete context.devices[0].sampler.assetId; else if (missing === 'sampler base root') delete context.devices[0].sampler.rootNote;
      else if (missing === 'zone root') delete context.devices[0].sampler.keyZones[0].rootNote; else if (missing === 'zone mapping') delete context.devices[0].sampler.keyZones[0].upperKey; else if (missing === 'zone source') delete context.devices[0].sampler.keyZones[0].assetId;
      else if (missing === 'device creator') delete context.devices[0].createdBy; else if (missing === 'owner membership') context.tracks.find((owner: Any) => owner.id === ownerId).deviceIds.pop(); else context.masterId = 'absent-master';
      expect(() => capture(row, l)).toThrow();
    });
    it.each(['project revision', 'variant revision', 'variant snapshot', 'comparison hash'] as const)('refuses a stale %s request without effects', async subject => {
      const id = await prepared(), value = await request(row, id);
      if (subject === 'project revision') value.expectedProject.revision++; else if (subject === 'variant revision') value.expectedVariant.revision++; else if (subject === 'variant snapshot') value.expectedVariant.snapshotAssetId = 'another-snapshot'; else value.expectedComparison.stateSha256 = 'c'.repeat(64);
      await refuse(value, id);
    });
    it.each(['main', 'branch'] as const)('refuses queued %s drift before installation', async boundary => {
      const id = await prepared(), value = await request(row, id), queue = projects as unknown as { mutateProject: (key: string, action: () => Promise<void>) => Promise<void> };
      let release!: () => void, start!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { start = resolve; });
      const blocker = queue.mutateProject('branch:' + id, async () => { start(); await gate; }); await entered;
      const pending = projects.manageHumanVariants(value); if (boundary === 'main') changeStoredMain(project => { project.lyrics += ' queued change'; }); else changeBranch(id, project => { project.devices[deviceId].sampler!.keyZones![0].name = 'queued zone change'; });
      const before = structuredClone(privateBranch(id).current), calls = journal.appendTransaction.mock.calls.length, written = writes.mock.calls.length, prepares = audio.prepareProject.mock.calls.length; release(); await blocker;
      expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
      expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(written); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
    });
    it('serializes duplicate captured edits so exactly one commits', async () => {
      const id = await prepared(), value = await request(row, id), before = (await projects.getBranch(id))!, responses = await Promise.all([projects.manageHumanVariants(value), projects.manageHumanVariants(structuredClone(value))]);
      expect(responses.filter(response => response.kind === 'edit' && response.result.status === 'committed')).toHaveLength(1); expect(responses.filter(response => response.kind === 'edit' && response.result.status === 'conflict')).toHaveLength(1); preserved(before, (await projects.getBranch(id))!, row, .75);
    });
    it.each([0, 1])('edits explicitly selected recorded slot %i with every other setting exact', async zoneIndex => {
      changeStoredMain(twoRecordedZones); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(row, l, zoneIndex), next = zoneIndex === 0 ? .75 : 1.25, value = produce(row, captured, l, next);
      expect(value.zoneIndex).toBe(zoneIndex); expect(value.expectedZone).toEqual(before.devices[deviceId].sampler!.keyZones![zoneIndex]); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, row, next, zoneIndex);
    });
    it('edits the final sixteenth recorded slot without replacing any other zone', async () => {
      changeStoredMain(sixteenZones); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(row, l, 15), value = produce(row, captured, l, -.125);
      expect(value.zoneIndex).toBe(15); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, row, -.125, 15);
    });
    it('refuses invalid zoneIndex values without effects or fallback', async () => {
      const id = await prepared(), original = await request(row, id), review = await local(id);
      for (const [label, zoneIndex] of [['undefined', undefined], ['null', null], ['string', '0'], ['negative', -1], ['sixteen', 16], ['fraction', .5], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['infinity', Infinity]] as const) {
        const value = structuredClone(original), l = structuredClone(review);
        await refuse({ ...value, zoneIndex }, id);
        const captured = capture(row, l); expect(() => captureSamplerZoneDraft(row.action, l.review, l.project, l.variant, deviceId, zoneIndex as number), label).toThrow(); captured.zoneIndex = zoneIndex as number; expect(() => produce(row, captured, l, .75), label).toThrow();
      }
    });
    it.each(['absent zones', 'empty zones', 'missing selected slot'] as const)('refuses %s without creating or substituting a recorded zone', async mode => {
      const id = await prepared(), zoneIndex = mode === 'missing selected slot' ? 1 : 0; changeBranch(id, project => { const sample = project.devices[deviceId].sampler!; if (mode === 'absent zones') delete sample.keyZones; else if (mode === 'empty zones') sample.keyZones = []; });
      await refuse(await request(row, id, .75, zoneIndex), id); const l = await local(id); expect(() => capture(row, l, zoneIndex)).toThrow();
    });
    it.each(['name', 'reference', 'root', 'key bounds', 'velocity', 'envelope'] as const)('refuses an altered full expected zone %s in Main and in the draft', async field => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      const alter = (zone: Zone) => { if (field === 'name') zone.name = 'Changed original name'; else if (field === 'reference') zone.assetId = 'changed_original_reference'; else if (field === 'root') zone.rootNote++; else if (field === 'key bounds') zone.lowerKey++; else if (field === 'velocity') zone.lowerVelocity = .1; else zone.envelope!.attackSeconds = .02; };
      alter(value.expectedZone); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); await refuse(value, id); alter(captured.zone); expect(() => produce(row, captured, l, .75)).toThrow();
    });
    it.each(['zone order', 'zone name', 'zone keys', 'zone velocity', 'zone tuning', 'zone gain', 'zone reverse', 'zone loop', 'other zone root'] as const)('refuses captured recorded mapping %s drift without retargeting a slot', async drift => {
      changeStoredMain(twoRecordedZones); const id = await prepared(), value = await request(row, id); changeBranch(id, project => {
        const zones = project.devices[deviceId].sampler!.keyZones!, first = zones[0];
        if (drift === 'zone order') zones.reverse(); else if (drift === 'zone name') first.name = 'Changed saved zone'; else if (drift === 'zone keys') first.lowerKey++; else if (drift === 'zone velocity') first.lowerVelocity = .1; else if (drift === 'zone tuning') first.tuneSemitones = .75; else if (drift === 'zone gain') first.gainDb = .75; else if (drift === 'zone reverse') first.reverse = !first.reverse; else if (drift === 'zone loop') first.loopEnabled = !first.loopEnabled; else zones[1].rootNote++;
      }); await refuse(value, id);
    });
    it('refuses unknown fields inside a supplied full zone original', async () => {
      const id = await prepared(), value = await request(row, id); await refuse({ ...value, expectedZone: { ...value.expectedZone, injected: true } }, id);
      const l = await local(id), captured = capture(row, l); Object.assign(captured.zone, { injected: true }); expect(() => produce(row, captured, l, .75)).toThrow();
    });
  });

  describe('property rules the per-property files pinned', () => {
    describe('gain', () => {
      it('keeps an absent optional gain absent in captures and restores its absence through history', async () => {
        changeStoredMain(zone({ gainDb: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(GAIN, l), value = produce(GAIN, captured, l, -.25);
        expect(Object.hasOwn(captured.zone, 'gainDb')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'gainDb')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'gainDb')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, GAIN, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'gainDb')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses the effective zero of an absent gain without inserting a field', async () => {
        changeStoredMain(zone({ gainDb: undefined })); const id = await prepared(), value = await request(GAIN, id, 0); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); await refuse(value, id);
        const l = await local(id), captured = capture(GAIN, l); expect(Object.hasOwn(captured.zone, 'gainDb')).toBe(false); expect(() => produce(GAIN, captured, l, 0)).toThrow(exactly(GAIN.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'gainDb')).toBe(false);
      });
      it('holds gain to -48..12 dB whatever the zone, as its editor and its unreachable invalid guard read it', () => {
        for (const [gainDb, valid] of [[-48, true], [12, true], [0, true], [-48.01, false], [12.01, false], [NaN, false], [Infinity, false]] as const) expect(common.isHumanVariantSamplerZoneGainValid(originalZone, gainDb), String(gainDb)).toBe(valid);
        expect(common.isHumanVariantSamplerZoneGainValid({ ...originalZone, upperKey: 80, tuneSemitones: 28 }, -48)).toBe(true);
      });
    });
    describe('tune', () => {
      it('keeps an absent optional tuning absent in captures and restores its absence through history', async () => {
        changeStoredMain(zone({ tuneSemitones: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(TUNE, l), value = produce(TUNE, captured, l, -.25);
        expect(Object.hasOwn(captured.zone, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'tuneSemitones')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, TUNE, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'tuneSemitones')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses the effective zero of an absent tuning without inserting a field', async () => {
        changeStoredMain(zone({ tuneSemitones: undefined })); const id = await prepared(), value = await request(TUNE, id, 0); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(TUNE.messages.unchanged);
        const l = await local(id), captured = capture(TUNE, l); expect(Object.hasOwn(captured.zone, 'tuneSemitones')).toBe(false); expect(() => produce(TUNE, captured, l, 0)).toThrow(exactly(TUNE.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'tuneSemitones')).toBe(false);
      });
    });
    describe('root-note', () => {
      it('keeps an absent tuning absent while reading it as 0 for the root range', async () => {
        changeStoredMain(zone({ tuneSemitones: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(ROOT_NOTE, l), value = produce(ROOT_NOTE, captured, l, 22);
        expect(Object.hasOwn(captured.zone, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'tuneSemitones')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, ROOT_NOTE, 22); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'tuneSemitones')).toBe(false);
      });
      it('refuses a stale comparison hash with its own observation message', async () => {
        const id = await prepared(), value = await request(ROOT_NOTE, id); value.expectedComparison.stateSha256 = 'c'.repeat(64);
        expect(await refuse(value, id)).toBe('Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and root MIDI note.');
      });
    });
    describe('lower-key', () => {
    it('refuses a missing required lower key at every stage without filling in a default', async () => {
    const id = await prepared(), value = await request(LOWER_KEY, id), zoneless = structuredClone(value), deviceless = structuredClone(value);
    delete zoneless.expectedZone.lowerKey; expect(await refuse(zoneless, id), 'expected zone').toBe(INVALID_REQUEST); delete deviceless.expectedDevice.sampler.keyZones[0].lowerKey; expect(await refuse(deviceless, id), 'expected device').toBe(INVALID_REQUEST);
    const l = await local(id); delete (l.review.comparison.variantDeviceBypassEditContext!.devices.find(device => device.id === deviceId)!.sampler!.keyZones![0] as Any).lowerKey;
    expect(() => capture(LOWER_KEY, l), 'captured comparison').toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
    const m = await local(id), captured = capture(LOWER_KEY, m); delete (captured.zone as Any).lowerKey; expect(() => produce(LOWER_KEY, captured, m, 51), 'captured draft').toThrow(exactly(LOWER_KEY.messages.modelStale));
    });
    it('refuses a changed lower-side peer as changed content even when the proposal stays valid against it', async () => {
    changeStoredMain(lowerKeyPair()); const id = await prepared(), value = await request(LOWER_KEY, id, 57); changeBranch(id, zone({ upperKey: 56 }, 1));
    expect(common.isHumanVariantSamplerZoneLowerKeyValid((await request(LOWER_KEY, id, 57)).expectedDevice, 0, 57)).toBe(true); expect(await refuse(value, id)).toBe(LOWER_KEY.messages.changed);
    });
    it('keeps every absent optional zone field absent in captures, packets and the stored zone', async () => {
    for (const [field, next] of [['lowerVelocity', 51], ['upperVelocity', 51], ['tuneSemitones', 61], ['gainDb', 61], ['reverse', 61], ['loopEnabled', 61]] as const) {
      reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LOWER_KEY, l), value = produce(LOWER_KEY, captured, l, next);
      expect(Object.hasOwn(captured.zone, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], field), field).toBe(false);
      expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, LOWER_KEY, next, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
    }
    });
    });
    describe('upper-key', () => {
      it('refuses a missing required upper key in the expected zone, the expected device, the capture and the comparison, without a fallback', async () => {
        const id = await prepared(), value = await request(UPPER_KEY, id), l = await local(id), captured = capture(UPPER_KEY, l), zoneless = structuredClone(value), deviceless = structuredClone(value);
        delete zoneless.expectedZone.upperKey; expect(await refuse(zoneless, id), 'expected zone').toBe(INVALID_REQUEST); delete deviceless.expectedDevice.sampler.keyZones[0].upperKey; expect(await refuse(deviceless, id), 'expected device').toBe(INVALID_REQUEST);
        delete (captured.zone as Any).upperKey; expect(() => produce(UPPER_KEY, captured, l, 51), 'draft capture').toThrow(exactly(UPPER_KEY.messages.modelStale));
        delete (l.review.comparison.variantDeviceBypassEditContext! as Any).devices.find((device: Any) => device.id === deviceId).sampler.keyZones[0].upperKey;
        expect(() => capture(UPPER_KEY, l), 'comparison context').toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
      });
      it('keeps an absent optional velocity bound absent in captures, packets and the stored zone', async () => {
        for (const field of ['lowerVelocity', 'upperVelocity'] as const) {
          reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(UPPER_KEY, l), value = produce(UPPER_KEY, captured, l, 51);
          expect(Object.hasOwn(captured.zone, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, UPPER_KEY, 51, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
        }
      });
      it('refuses captured drift of the peer lower key that bounds it, though the proposal stays valid against the drifted peer', async () => {
        changeStoredMain(upperKeyBandPair()); const id = await prepared(), value = await request(UPPER_KEY, id, 63), drifted = structuredClone(value.expectedDevice);
        drifted.sampler.keyZones[1].lowerKey = 64; expect(common.isHumanVariantSamplerZoneUpperKeyValid(drifted, 0, 63)).toBe(true);
        changeBranch(id, project => { project.devices[deviceId].sampler!.keyZones![1].lowerKey = 64; }); expect(await refuse(value, id)).toBe(UPPER_KEY.messages.changed);
      });
    });
    describe('lower-velocity', () => {
      it('keeps an absent optional lower velocity absent in captures and restores its absence through history', async () => {
        changeStoredMain(zone({ lowerVelocity: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LOWER_VELOCITY, l), value = produce(LOWER_VELOCITY, captured, l, .25);
        expect(Object.hasOwn(captured.zone, 'lowerVelocity')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'lowerVelocity')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'lowerVelocity')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, LOWER_VELOCITY, .25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'lowerVelocity')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses the effective zero of an absent lower velocity without inserting a field', async () => {
        changeStoredMain(zone({ lowerVelocity: undefined })); const id = await prepared(), value = await request(LOWER_VELOCITY, id, 0); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(LOWER_VELOCITY.messages.unchanged);
        const l = await local(id), captured = capture(LOWER_VELOCITY, l); expect(Object.hasOwn(captured.zone, 'lowerVelocity')).toBe(false); expect(() => produce(LOWER_VELOCITY, captured, l, 0)).toThrow(exactly(LOWER_VELOCITY.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'lowerVelocity')).toBe(false);
      });
      it.each(['absent', 'one'] as const)('preserves %s upper velocity exactly while saving the lower bound just below its effective 1', async upper => {
        changeStoredMain(zone({ upperVelocity: upper === 'one' ? 1 : undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, value = produce(LOWER_VELOCITY, capture(LOWER_VELOCITY, l), l, .9999999999999999);
        expect(Object.hasOwn(value.expectedZone, 'upperVelocity')).toBe(upper === 'one'); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
        const after = (await projects.getBranch(id))!; preserved(before, after, LOWER_VELOCITY, .9999999999999999); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'upperVelocity')).toBe(upper === 'one');
      });
      it('refuses changed peer velocity originals with its own message even when the proposed lower bound stays valid', async () => {
        changeStoredMain(lowerVelocityBandPair()); const id = await prepared(), value = await request(LOWER_VELOCITY, id, .75);
        changeBranch(id, zone({ upperVelocity: .55 }, 1)); expect(await refuse(value, id)).toBe(LOWER_VELOCITY.messages.changed);
      });
    });
    describe('upper-velocity', () => {
    it('keeps an absent optional upper velocity absent in captures and restores its absence through history', async () => {
    changeStoredMain(zone({ upperVelocity: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(UPPER_VELOCITY, l), value = produce(UPPER_VELOCITY, captured, l, .25);
    expect(Object.hasOwn(captured.zone, 'upperVelocity')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'upperVelocity')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'upperVelocity')).toBe(false);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, UPPER_VELOCITY, .25);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'upperVelocity')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
    });
    it('refuses the effective one of an absent upper velocity without inserting a field', async () => {
    changeStoredMain(zone({ upperVelocity: undefined })); const id = await prepared(), value = await request(UPPER_VELOCITY, id, 1); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(UPPER_VELOCITY.messages.unchanged);
    const l = await local(id), captured = capture(UPPER_VELOCITY, l); expect(Object.hasOwn(captured.zone, 'upperVelocity')).toBe(false); expect(() => produce(UPPER_VELOCITY, captured, l, 1)).toThrow(exactly(UPPER_VELOCITY.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'upperVelocity')).toBe(false);
    });
    it.each(['absent', 'zero'] as const)('keeps the %s lower velocity exactly while saving an upper bound just above it', async lower => {
    changeStoredMain(zone({ lowerVelocity: lower === 'zero' ? 0 : undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, value = produce(UPPER_VELOCITY, capture(UPPER_VELOCITY, l), l, .0000000000000001);
    expect(Object.hasOwn(value.expectedZone, 'lowerVelocity')).toBe(lower === 'zero'); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, UPPER_VELOCITY, .0000000000000001);
    expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'lowerVelocity')).toBe(lower === 'zero');
    });
    it('refuses a drifted peer velocity band in Main even when the proposal still fits the new peer', async () => {
    changeStoredMain(upperVelocityPair()); const id = await prepared(), value = await request(UPPER_VELOCITY, id, .45);
    changeBranch(id, zone({ lowerVelocity: .55 }, 1)); expect(await refuse(value, id)).toBe(UPPER_VELOCITY.messages.changed);
    });
    });
    describe('name', () => {
    it('keeps an absent optional name absent in captures, adds exact text, and restores its absence through history', async () => {
    changeStoredMain(zone({ name: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(NAME, l), value = produce(NAME, captured, l, ' Added name ');
    expect(Object.hasOwn(captured.zone, 'name')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'name')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'name')).toBe(false);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, NAME, ' Added name ');
    await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'name')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
    });
    it('refuses the empty text of an absent name as unchanged without inserting a field', async () => {
    changeStoredMain(zone({ name: undefined })); const id = await prepared(), value = await request(NAME, id, ''); expect(Object.hasOwn(value.expectedZone, 'name')).toBe(false); expect(await refuse(value, id)).toBe(NAME.messages.unchanged);
    const l = await local(id), captured = capture(NAME, l); expect(Object.hasOwn(captured.zone, 'name')).toBe(false); expect(() => produce(NAME, captured, l, '')).toThrow(exactly(NAME.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'name')).toBe(false);
    });
    it.each([0, 1])('clears only the recorded name of slot %i, deleting its key, and history restores it and deletes it again', async zoneIndex => {
    changeStoredMain(twoRecordedZones); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(NAME, id, '', zoneIndex), l = await local(id), captured = capture(NAME, l, zoneIndex);
    expect(produce(NAME, captured, l, '').name).toBe(''); expect(Object.hasOwn(value.expectedZone, 'name')).toBe(true); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const after = (await projects.getBranch(id))!; preserved(before, after, NAME, '', zoneIndex); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![zoneIndex], 'name')).toBe(false);
    await projects.undo(projectId); const restored = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId); const redone = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(redone[key]).toEqual(after[key]); expect(Object.hasOwn(redone.devices[deviceId].sampler!.keyZones![zoneIndex], 'name')).toBe(false);
    });
    it('keeps every absent optional zone field absent when it changes the name', async () => {
    for (const field of ['tuneSemitones', 'gainDb', 'lowerVelocity', 'upperVelocity', 'reverse', 'loopEnabled', 'envelope', 'sourceStartSample', 'sourceDurationSamples', 'loopCrossfadeSamples'] as const) {
      reset(project => { delete (zoneAt(project) as Any)[field]; }); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(NAME, id); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false);
      expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, NAME, value.name, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
    }
    });
    it('refuses an invalid saved name before capture and in a supplied original instead of repairing it', async () => {
    const id = await prepared();
    for (const original of ['', '   ', 'x'.repeat(81)]) {
      const l = await local(id); l.review.comparison.variantDeviceBypassEditContext!.devices.find(device => device.id === deviceId)!.sampler!.keyZones![0].name = original;
      expect(() => capture(NAME, l), JSON.stringify(original)).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
      const value = await request(NAME, id); value.expectedZone.name = original; expect(await refuse(value, id), JSON.stringify(original)).toBe(INVALID_REQUEST);
    }
    });
    it('refuses an invented original for an absent name in the captured context, device and zone', async () => {
    changeStoredMain(zone({ name: undefined })); const id = await prepared();
    for (const [subject, message] of [['context', NAME.messages.changed], ['device', SLOT], ['zone', SLOT]] as const) {
      const value = await request(NAME, id), target = subject === 'context' ? value[NAME.contextKey].devices.find((device: Any) => device.id === deviceId).sampler.keyZones[0] : subject === 'device' ? value.expectedDevice.sampler.keyZones[0] : value.expectedZone;
      expect(Object.hasOwn(target, 'name'), subject).toBe(false); target.name = 'invented original'; expect(await refuse(value, id), subject).toBe(message);
    }
    });
    it('refuses a supplied zone original missing a required field in Main and in the draft', async () => {
    const id = await prepared();
    for (const missing of ['lowerKey', 'upperKey', 'rootNote', 'assetId'] as const) {
      const value = await request(NAME, id); delete value.expectedZone[missing]; expect(await refuse(value, id), missing).toBe(INVALID_REQUEST);
      const l = await local(id), captured = capture(NAME, l); delete (captured.zone as Any)[missing]; expect(() => produce(NAME, captured, l, 'Edited recorded zone'), missing).toThrow(exactly(NAME.messages.modelStale));
    }
    });
    it('refuses late drift of the saved name itself after preparation, keeping the drift and the written candidate without installing the edit', async () => {
    const id = await prepared(), value = await request(NAME, id), before = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, written = writes.mock.calls.length, bytes = await snapshotBytes();
    audio.prepareProject.mockImplementationOnce(async () => { changeBranch(id, project => { project.devices[deviceId].sampler!.keyZones![0].name = 'Late saved name'; }); return undefined; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and name.' } });
    const after = (await projects.getBranch(id))!, drifted = structuredClone(before.devices); drifted[deviceId].sampler!.keyZones![0].name = 'Late saved name'; expect(after.devices).toEqual(drifted); expect(after.tracks).toEqual(before.tracks);
    expect(writes.mock.calls.length).toBeGreaterThan(written); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    });
    });
    describe('envelope-mode', () => {
      it('seeds a Zone envelope from exactly the captured shared attack and release, adds no parameter and restores the absent envelope through history', async () => {
        for (const [label, attack, release] of envelopeModeSeeds) {
          reset(envelopeModeShared(attack, release)); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(ENVELOPE_MODE, l), value = produce(ENVELOPE_MODE, captured, l, 'zone');
          expect(Object.hasOwn(captured.zone, 'envelope'), label).toBe(false); expect(Object.hasOwn(value.expectedZone, 'envelope'), label).toBe(false); expect(common.isHumanVariantSamplerZoneEnvelopeModeValid(value.expectedDevice, 0, 'zone'), label).toBe(true);
          expect(await projects.manageHumanVariants(value), label).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, envelope = after.devices[deviceId].sampler!.keyZones![0].envelope!; preserved(before, after, ENVELOPE_MODE, 'zone', 0, label);
          expect(envelope, label).toEqual({ attackSeconds: attack ?? .005, releaseSeconds: release ?? .2 }); expect(Object.keys(envelope), label).toEqual(['attackSeconds', 'releaseSeconds']); expect(after.devices[deviceId].parameters, label).toEqual(before.devices[deviceId].parameters);
          await projects.undo(projectId); const restored = (await projects.getBranch(id))!; expect(restored.devices, label).toEqual(before.devices); expect(Object.hasOwn(restored.devices[deviceId].sampler!.keyZones![0], 'envelope'), label).toBe(false);
          await projects.redo(projectId); expect((await projects.getBranch(id))!.devices, label).toEqual(after.devices);
        }
      });
      it('refuses either unchanged mode without seeding, inserting or removing an envelope', async () => {
        for (const [mode, setup] of [['zone', undefined], ['shared', zone({ envelope: undefined })]] as const) {
          reset(setup); const id = await prepared(), l = await local(id), captured = capture(ENVELOPE_MODE, l), value = await request(ENVELOPE_MODE, id, mode);
          expect(() => produce(ENVELOPE_MODE, captured, l, mode), mode).toThrow(exactly(ENVELOPE_MODE.messages.unchanged)); expect(await refuse(value, id), mode).toBe(ENVELOPE_MODE.messages.unchanged); expect(captured.zone, mode).toEqual(value.expectedZone);
          expect(Object.hasOwn(captured.zone, 'envelope'), mode).toBe(mode === 'zone'); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'envelope'), mode).toBe(mode === 'zone');
        }
      });
      it('refuses Zone from an out-of-range captured shared time in the draft without clamping the capture', async () => {
        for (const [field, time] of envelopeModeOutOfRange) {
          reset(envelopeModeShared(field === 'attack' ? time : .1, field === 'release' ? time : .2)); const id = await prepared(), l = await local(id), captured = capture(ENVELOPE_MODE, l), title = field + '=' + time;
          expect(common.isHumanVariantSamplerZoneEnvelopeModeValid(captured.device, 0, 'zone'), title).toBe(false); expect(() => produce(ENVELOPE_MODE, captured, l, 'zone'), title).toThrow(exactly(ENVELOPE_MODE.messages.invalid)); expect(captured.device.parameters[field].value, title).toBe(time);
        }
      });
      it('removes the whole saved Zone envelope of each shape and restores that exact shape through history', async () => {
        for (const [shape, envelope] of envelopeModeShapes) {
          reset(envelopeModeSaved(envelope)); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(ENVELOPE_MODE, id, 'shared');
          expect(value.expectedZone.envelope, shape).toEqual(envelope); expect(await projects.manageHumanVariants(value), shape).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!;
          preserved(before, after, ENVELOPE_MODE, 'shared', 0, shape); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'envelope'), shape).toBe(false);
          await projects.undo(projectId); const restored = (await projects.getBranch(id))!; expect(restored.devices, shape).toEqual(before.devices); expect(Object.keys(restored.devices[deviceId].sampler!.keyZones![0].envelope!), shape).toEqual(Object.keys(envelope));
          await projects.redo(projectId); expect((await projects.getBranch(id))!.devices, shape).toEqual(after.devices);
        }
      });
      it('keeps every absent optional zone field absent in the capture, the packet and the stored zone', async () => {
        for (const field of envelopeModeOptional) {
          reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(ENVELOPE_MODE, l), value = produce(ENVELOPE_MODE, captured, l, 'shared');
          expect(Object.hasOwn(captured.zone, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, ENVELOPE_MODE, 'shared', 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
        }
      });
      it('guards the captured shared attack and release that seed a Zone envelope, in the draft, in Main and against drift', async () => {
        for (const subject of ['attack', 'release'] as const) {
          reset(envelopeModeShared(.125, .375)); const id = await prepared(), l = await local(id), captured = capture(ENVELOPE_MODE, l), value = await request(ENVELOPE_MODE, id, 'zone'), altered = structuredClone(value);
          captured.device.parameters[subject].value += .1; expect(() => produce(ENVELOPE_MODE, captured, l, 'zone'), subject).toThrow(exactly(ENVELOPE_MODE.messages.modelStale));
          altered.expectedDevice.parameters[subject].value += .1; expect(common.HumanVariantRequestSchema.safeParse(altered).success, subject).toBe(true); expect(await refuse(altered, id), subject).toBe(SLOT);
          changeBranch(id, project => { project.devices[deviceId].parameters[subject].value += .1; }); expect(await refuse(value, id), subject).toBe(ENVELOPE_MODE.messages.changed);
        }
      });
      it('refuses a malformed saved Zone envelope in the draft, before capture and in Main, without removing or repairing it', async () => {
        for (const [defect, field, broken] of envelopeModeDefects) {
          const corrupt = (envelope: Any) => { if (broken === undefined) delete envelope[field]; else envelope[field] = broken; };
          reset(); const id = await prepared(), value = await request(ENVELOPE_MODE, id), l = await local(id), captured = capture(ENVELOPE_MODE, l);
          corrupt(captured.zone.envelope!); corrupt(captured.device.sampler!.keyZones![0].envelope!); expect(() => produce(ENVELOPE_MODE, captured, l, 'shared'), defect).toThrow(exactly(ENVELOPE_MODE.messages.modelStale));
          changeBranch(id, project => corrupt(project.devices[deviceId].sampler!.keyZones![0].envelope!)); const fresh = await local(id); expect(() => capture(ENVELOPE_MODE, fresh), defect).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
          expect(await refuse(value, id), defect).toBe(ENVELOPE_MODE.messages.changed);
        }
      });
      it('refuses late drift of the selected Zone envelope after preparation, keeping that drift and the candidate bytes already written', async () => {
        const id = await prepared(), value = await request(ENVELOPE_MODE, id), before = (await projects.getBranch(id))!, bytes = await snapshotBytes(), written = writes.mock.calls.length;
        journal.appendTransaction.mockClear(); audio.prepareProject.mockClear(); audio.commitPreparedProject.mockClear(); audio.abortPreparedProject.mockClear();
        audio.prepareProject.mockImplementationOnce(async () => { privateBranch(id).current.devices[deviceId].sampler!.keyZones![0].envelope!.attackSeconds = .375; });
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and envelope mode.' } });
        const observed = structuredClone(before); observed.devices[deviceId].sampler!.keyZones![0].envelope!.attackSeconds = .375; expect((await projects.getBranch(id))!.devices).toEqual(observed.devices); expect(writes.mock.calls.length).toBeGreaterThan(written);
        expect(audio.prepareProject).toHaveBeenCalledTimes(1); expect(audio.commitPreparedProject).not.toHaveBeenCalled(); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(journal.appendTransaction).not.toHaveBeenCalled();
        for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
      });
    });
    describe('attack', () => {
      it('refuses a slot whose envelope is Shared in Main and in the draft, without initializing it', async () => {
        for (const zoneIndex of [0, 1]) {
          const title = 'slot ' + zoneIndex; reset(all(twoRecordedZones, zone({ envelope: undefined }, zoneIndex))); const id = await prepared(), value = await request(ATTACK, id, .2, zoneIndex), l = await local(id);
          expect(Object.hasOwn(value.expectedZone, 'envelope'), title).toBe(false); expect(common.HumanVariantRequestSchema.safeParse(value).success, title).toBe(true); expect(common.isHumanVariantSamplerZoneAttackValid(value.expectedDevice, zoneIndex, .2), title).toBe(false);
          expect(await refuse(value, id), title).toBe(SLOT); expect(() => capture(ATTACK, l, zoneIndex), title).toThrow(exactly(CAPTURE_SLOT));
          expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![zoneIndex], 'envelope'), title).toBe(false);
        }
      });
      it('keeps an absent optional decay, sustain or zone field absent in captures, packets and the stored zone', async () => {
        for (const [field, inEnvelope] of [['decaySeconds', true], ['sustainLevel', true], ...envelopeModeOptional.map(name => [name, false] as const)] as const) {
          const holder = (record: Any) => inEnvelope ? record.envelope : record;
          reset(project => { delete holder(zoneAt(project))[field]; }); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(ATTACK, l), value = produce(ATTACK, captured, l, .2);
          expect(Object.hasOwn(holder(captured.zone), field), field).toBe(false); expect(Object.hasOwn(holder(value.expectedZone), field), field).toBe(false); expect(Object.hasOwn(holder(value.expectedDevice.sampler.keyZones[0]), field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, ATTACK, .2, 0, field);
          expect(Object.hasOwn(holder(after.devices[deviceId].sampler!.keyZones![0]), field), field).toBe(false);
        }
      });
      it('keeps a Shared peer slot without an envelope while editing the selected Zone slot', async () => {
        changeStoredMain(all(twoRecordedZones, zone({ envelope: undefined }, 1))); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(ATTACK, id, .2);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, ATTACK, .2);
        expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![1], 'envelope')).toBe(false);
      });
      it('refuses a malformed saved Zone envelope before capture and in Main, without repairing it through an attack proposal', async () => {
        for (const [defect, field, broken] of envelopeModeDefects) {
          const corrupt = (envelope: Any) => { if (broken === undefined) delete envelope[field]; else envelope[field] = broken; };
          reset(); const id = await prepared(), value = await request(ATTACK, id, .2), l = await local(id), device = structuredClone(value.expectedDevice);
          corrupt(device.sampler.keyZones[0].envelope); expect(common.isHumanVariantSamplerZoneAttackValid(device, 0, .2), defect).toBe(false);
          corrupt(l.review.comparison.variantDeviceBypassEditContext!.devices.find(candidate => candidate.id === deviceId)!.sampler!.keyZones![0].envelope!);
          expect(() => capture(ATTACK, l), defect).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
          changeBranch(id, project => corrupt(project.devices[deviceId].sampler!.keyZones![0].envelope!)); expect(await refuse(value, id), defect).toBe(ATTACK.messages.changed);
        }
      });
      it('refuses late drift of the selected Zone envelope release or mode after preparation, keeping that drift and the candidate bytes already written', async () => {
        for (const drift of ['release', 'mode'] as const) {
          const drifted: Setup = project => { const target = zoneAt(project); if (drift === 'mode') delete target.envelope; else target.envelope!.releaseSeconds = .4; };
          reset(); const id = await prepared(), value = await request(ATTACK, id, .2), before = (await projects.getBranch(id))!, bytes = await snapshotBytes(), written = writes.mock.calls.length;
          const calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
          audio.prepareProject.mockImplementationOnce(async () => { changeBranch(id, drifted); });
          expect(await projects.manageHumanVariants(value), drift).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and attack seconds.' } });
          const observed = structuredClone(before); drifted(observed); expect((await projects.getBranch(id))!.devices, drift).toEqual(observed.devices); expect(writes.mock.calls.length, drift).toBeGreaterThan(written);
          expect(journal.appendTransaction.mock.calls, drift).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls, drift).toHaveLength(commits); expect(audio.abortPreparedProject.mock.calls, drift).toHaveLength(aborts + 1);
          for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path], drift).toBe(sha);
        }
      });
    });
    describe('release', () => {
      it.each([0, 1])('refuses recorded slot %i with a Shared envelope in Main with the slot message and before capture, without initializing an envelope', async zoneIndex => {
        changeStoredMain(all(twoRecordedZones, zone({ envelope: undefined }, zoneIndex))); const id = await prepared(), value = await request(RELEASE, id, .3, zoneIndex), l = await local(id);
        expect(Object.hasOwn(value.expectedZone, 'envelope')).toBe(false); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(common.isHumanVariantSamplerZoneReleaseValid(value.expectedDevice, zoneIndex, .3)).toBe(false);
        expect(await refuse(value, id)).toBe(SLOT); expect(() => capture(RELEASE, l, zoneIndex)).toThrow(exactly(CAPTURE_SLOT)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![zoneIndex], 'envelope')).toBe(false);
      });
      it('edits slot 0 beside a Shared peer without giving the peer an envelope', async () => {
        changeStoredMain(all(twoRecordedZones, zone({ envelope: undefined }, 1))); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(RELEASE, id, .3);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, RELEASE, .3); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![1], 'envelope')).toBe(false);
      });
      it('keeps an absent optional decay or sustain absent in the capture, the packet and the stored envelope', async () => {
        for (const field of ['decaySeconds', 'sustainLevel'] as const) {
          reset(releaseWithout(field)); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(RELEASE, l), value = produce(RELEASE, captured, l, .3);
          expect(Object.hasOwn(captured.zone.envelope!, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone.envelope, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0].envelope, field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, RELEASE, .3, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0].envelope!, field), field).toBe(false);
        }
      });
      it('keeps every absent optional zone field absent in the capture, the packet and the stored zone', async () => {
        for (const field of envelopeModeOptional) {
          reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(RELEASE, l), value = produce(RELEASE, captured, l, .3);
          expect(Object.hasOwn(captured.zone, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, RELEASE, .3, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
        }
      });
      it('refuses a malformed saved Zone envelope in its validity, before capture and in Main, without repairing it through a release proposal', async () => {
        for (const [defect, field, broken] of envelopeModeDefects) {
          const corrupt = (envelope: Any) => { if (broken === undefined) delete envelope[field]; else envelope[field] = broken; };
          reset(); const id = await prepared(), value = await request(RELEASE, id, .3), l = await local(id), device = structuredClone(value.expectedDevice);
          corrupt(device.sampler.keyZones[0].envelope); expect(common.isHumanVariantSamplerZoneReleaseValid(device, 0, .3), defect).toBe(false);
          corrupt(l.review.comparison.variantDeviceBypassEditContext!.devices.find(original => original.id === deviceId)!.sampler!.keyZones![0].envelope!); expect(() => capture(RELEASE, l), defect).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
          changeBranch(id, project => corrupt(zoneAt(project).envelope!)); expect(await refuse(value, id), defect).toBe(RELEASE.messages.changed);
        }
      });
      it('refuses captured drift of the other envelope settings and of the envelope mode with its own message', async () => {
        for (const drift of ['attack', 'decay', 'sustain', 'mode'] as const) {
          reset(); const id = await prepared(), value = await request(RELEASE, id, .3);
          changeBranch(id, project => { const saved = zoneAt(project); if (drift === 'mode') delete saved.envelope; else if (drift === 'attack') saved.envelope!.attackSeconds = .03; else if (drift === 'decay') saved.envelope!.decaySeconds = .3; else saved.envelope!.sustainLevel = .7; });
          expect(await refuse(value, id), drift).toBe(RELEASE.messages.changed);
        }
      });
      it.each(['attack', 'mode'] as const)('refuses late envelope %s drift after preparation, keeping that drift and the candidate bytes without installing the release', async drift => {
        const id = await prepared(), value = await request(RELEASE, id, .3), before = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, written = writes.mock.calls.length, bytes = await snapshotBytes();
        const late: Setup = project => { const saved = zoneAt(project); if (drift === 'mode') delete saved.envelope; else saved.envelope!.attackSeconds = .4; };
        audio.prepareProject.mockImplementationOnce(async () => { changeBranch(id, late); return undefined; });
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and release seconds.' } });
        const drifted = structuredClone(before); late(drifted); expect((await projects.getBranch(id))!.devices).toEqual(drifted.devices);
        expect(writes.mock.calls.length).toBeGreaterThan(written); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
        for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
      });
    });
    describe('decay', () => {
      it('refuses decay on a Shared slot in Main with the slot message, in the capture and as invalid, and edits the Zone slot beside it without giving the Shared slot an envelope', async () => {
        for (const shared of [0, 1]) {
          const peer = 1 - shared, title = 'Shared slot ' + shared;
          reset(all(twoRecordedZones, zone({ envelope: undefined }, shared))); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(DECAY, id, .3, shared), l = await local(id);
          expect(Object.hasOwn(value.expectedZone, 'envelope'), title).toBe(false); expect(common.HumanVariantRequestSchema.safeParse(value).success, title).toBe(true); expect(common.isHumanVariantSamplerZoneDecayValid(value.expectedDevice, shared, .3), title).toBe(false);
          expect(await refuse(value, id), title).toBe(SLOT); expect(() => capture(DECAY, l, shared), title).toThrow(exactly(CAPTURE_SLOT));
          expect(await projects.manageHumanVariants(await request(DECAY, id, .3, peer)), title).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!;
          preserved(before, after, DECAY, .3, peer, title); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![shared], 'envelope'), title).toBe(false);
        }
      });
      it('keeps a missing decay or sustain absent in the capture and the packet, stores only the proposed decay, and restores the saved shape through history', async () => {
        for (const [missing, fields, proposals] of decayAbsentShapes) for (const decaySeconds of proposals) {
          const title = decaySeconds + ' without ' + missing, absent = Object.keys(fields), present = (envelope: object) => absent.filter(field => Object.hasOwn(envelope, field));
          reset(decayEnvelope(fields)); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(DECAY, l);
          for (const envelope of [captured.zone.envelope!, captured.device.sampler!.keyZones![0].envelope!, captured.context.devices.find(device => device.id === deviceId)!.sampler!.keyZones![0].envelope!]) expect(present(envelope), title).toEqual([]);
          const value = produce(DECAY, captured, l, decaySeconds); expect(Object.is(value.decaySeconds, decaySeconds), title).toBe(true); expect(present(value.expectedZone.envelope), title).toEqual([]); expect(present(value.expectedDevice.sampler.keyZones[0].envelope), title).toEqual([]);
          expect(await projects.manageHumanVariants(value), title).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, stored = after.devices[deviceId].sampler!.keyZones![0].envelope!; preserved(before, after, DECAY, decaySeconds, 0, title);
          expect(Object.hasOwn(stored, 'decaySeconds'), title).toBe(true); expect(stored.decaySeconds, title).toBe(decaySeconds); expect(Object.hasOwn(stored, 'sustainLevel'), title).toBe(!absent.includes('sustainLevel'));
          await projects.undo(projectId); const restored = (await projects.getBranch(id))!; expect(restored.devices, title).toEqual(before.devices); expect(present(restored.devices[deviceId].sampler!.keyZones![0].envelope!), title).toEqual([]);
          await projects.redo(projectId); expect((await projects.getBranch(id))!.devices, title).toEqual(after.devices);
        }
      });
      it('keeps every absent unrelated zone field absent in the capture, the packet and the stored zone', async () => {
        for (const field of envelopeModeOptional) {
          reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(DECAY, l), value = produce(DECAY, captured, l, .3);
          expect(Object.hasOwn(captured.zone, field), field).toBe(false); expect(Object.hasOwn(value.expectedZone, field), field).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, DECAY, .3, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
        }
      });
      it('refuses a malformed saved Zone envelope as invalid, before capture and in Main, without repairing it through a decay proposal', async () => {
        for (const [defect, field, broken] of envelopeModeDefects) {
          const corrupt = (envelope: Any) => { if (broken === undefined) delete envelope[field]; else envelope[field] = broken; };
          const id = await prepared(), value = await request(DECAY, id, .3), l = await local(id), device = structuredClone(value.expectedDevice);
          corrupt(device.sampler.keyZones[0].envelope); expect(common.isHumanVariantSamplerZoneDecayValid(device, 0, .3), defect).toBe(false);
          corrupt(l.review.comparison.variantDeviceBypassEditContext!.devices.find(original => original.id === deviceId)!.sampler!.keyZones![0].envelope!);
          expect(() => capture(DECAY, l), defect).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
          changeBranch(id, project => corrupt(zoneAt(project).envelope!)); expect(await refuse(value, id), defect).toBe(DECAY.messages.changed);
        }
      });
      it('refuses late drift of the selected Zone envelope after preparation with its own observation message, keeping that drift and the written candidate without installing the decay', async () => {
        for (const drift of ['attack', 'mode'] as const) {
          const late: Setup = project => { const target = zoneAt(project); if (drift === 'mode') delete target.envelope; else target.envelope!.attackSeconds = .4; };
          const id = await prepared(), value = await request(DECAY, id, .3), before = (await projects.getBranch(id))!, bytes = await snapshotBytes();
          const calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length, written = writes.mock.calls.length;
          audio.prepareProject.mockImplementationOnce(async () => { changeBranch(id, late); return undefined; });
          expect(await projects.manageHumanVariants(value), drift).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and decay seconds.' } });
          const drifted = structuredClone(before); late(drifted); expect((await projects.getBranch(id))!.devices, drift).toEqual(drifted.devices);
          expect(journal.appendTransaction.mock.calls, drift).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls, drift).toHaveLength(commits); expect(audio.abortPreparedProject.mock.calls, drift).toHaveLength(aborts + 1); expect(writes.mock.calls.length, drift).toBeGreaterThan(written);
          for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path], drift).toBe(sha);
        }
      });
    });
    describe('sustain', () => {
      it.each([0, 1])('refuses a sustain edit of Shared slot %i in Main, in the draft and in its validity check, without initializing an envelope', async zoneIndex => {
        changeStoredMain(all(twoRecordedZones, zone({ envelope: undefined }, zoneIndex))); const id = await prepared(), value = await request(SUSTAIN, id, .3, zoneIndex), l = await local(id);
        expect(Object.hasOwn(value.expectedZone, 'envelope')).toBe(false); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(common.isHumanVariantSamplerZoneSustainValid(value.expectedDevice, zoneIndex, .3)).toBe(false);
        expect(await refuse(value, id)).toBe(SLOT); expect(() => capture(SUSTAIN, l, zoneIndex)).toThrow(exactly(CAPTURE_SLOT));
        expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![zoneIndex], 'envelope')).toBe(false);
      });
      it('keeps a Shared peer without an envelope while editing sustain on the selected Zone slot', async () => {
        changeStoredMain(all(twoRecordedZones, zone({ envelope: undefined }, 1))); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(SUSTAIN, id, .3);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, SUSTAIN, .3);
        expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![1], 'envelope')).toBe(false);
      });
      it('keeps an absent sustain absent in captures and packets, takes even 1 as a change, stores the proposal explicitly and restores the absence through history', async () => {
        for (const [shape, envelope] of sustainAbsentShapes) for (const sustainLevel of [1, .4]) {
          const title = shape + ' to ' + sustainLevel; reset(envelopeModeSaved(envelope)); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(SUSTAIN, l), value = produce(SUSTAIN, captured, l, sustainLevel);
          for (const original of [captured.zone, captured.device.sampler!.keyZones![0], captured.context.devices.find(device => device.id === deviceId)!.sampler!.keyZones![0], value.expectedZone, value.expectedDevice.sampler.keyZones[0]]) expect(Object.hasOwn(original.envelope, 'sustainLevel'), title).toBe(false);
          expect(await projects.manageHumanVariants(value), title).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, storedEnvelope = after.devices[deviceId].sampler!.keyZones![0].envelope!; preserved(before, after, SUSTAIN, sustainLevel, 0, title);
          expect(storedEnvelope, title).toEqual({ ...envelope, sustainLevel }); expect(Object.hasOwn(storedEnvelope, 'decaySeconds'), title).toBe(Object.hasOwn(envelope, 'decaySeconds'));
          await projects.undo(projectId); const restored = (await projects.getBranch(id))!; expect(restored.devices, title).toEqual(before.devices); expect(Object.hasOwn(restored.devices[deviceId].sampler!.keyZones![0].envelope!, 'sustainLevel'), title).toBe(false);
          await projects.redo(projectId); expect((await projects.getBranch(id))!.devices, title).toEqual(after.devices);
        }
      });
      it('keeps an absent decay absent in the packet, the capture and the stored envelope', async () => {
        changeStoredMain(envelopeModeSaved({ attackSeconds: .01, releaseSeconds: .2, sustainLevel: .6 })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(SUSTAIN, l), value = produce(SUSTAIN, captured, l, .3);
        for (const original of [(await request(SUSTAIN, id, .3)).expectedZone, captured.zone, value.expectedZone, value.expectedDevice.sampler.keyZones[0]]) expect(Object.hasOwn(original.envelope, 'decaySeconds')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, SUSTAIN, .3);
        expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0].envelope!, 'decaySeconds')).toBe(false);
      });
      it('keeps every absent optional zone field absent in the packet, the capture and the stored zone', async () => {
        for (const field of envelopeModeOptional) {
          reset(zone({ [field]: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(SUSTAIN, l), value = produce(SUSTAIN, captured, l, .3);
          for (const original of [(await request(SUSTAIN, id, .3)).expectedZone, captured.zone, value.expectedZone, value.expectedDevice.sampler.keyZones[0]]) expect(Object.hasOwn(original, field), field).toBe(false);
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, SUSTAIN, .3, 0, field); expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], field), field).toBe(false);
        }
      });
      it('refuses a malformed saved Zone envelope in its validity check, before capture and in Main, without repairing it through a sustain proposal', async () => {
        for (const [defect, field, broken] of envelopeModeDefects) {
          const corrupt = (target: Any) => { if (broken === undefined) delete target.envelope[field]; else target.envelope[field] = broken; };
          reset(); const id = await prepared(), value = await request(SUSTAIN, id, .3), l = await local(id), device = structuredClone(value.expectedDevice);
          corrupt(device.sampler.keyZones[0]); expect(common.isHumanVariantSamplerZoneSustainValid(device, 0, .3), defect).toBe(false);
          corrupt(l.review.comparison.variantDeviceBypassEditContext!.devices.find(original => original.id === deviceId)!.sampler!.keyZones![0]); expect(() => capture(SUSTAIN, l), defect).toThrow(exactly('Compare again to obtain complete recorded devices and owner originals.'));
          changeBranch(id, project => corrupt(project.devices[deviceId].sampler!.keyZones![0])); expect(await refuse(value, id), defect).toBe(SUSTAIN.messages.changed);
        }
      });
      it.each(['attack', 'mode'] as const)('refuses late Zone envelope %s drift after preparation, keeping that drift and the candidate bytes already written without installing the sustain', async drift => {
        const id = await prepared(), value = await request(SUSTAIN, id, .3), before = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, written = writes.mock.calls.length, bytes = await snapshotBytes();
        const shift = (device: Device) => { const target = device.sampler!.keyZones![0]; if (drift === 'mode') delete target.envelope; else target.envelope!.attackSeconds = .4; };
        audio.prepareProject.mockImplementationOnce(async () => { changeBranch(id, project => shift(project.devices[deviceId])); return undefined; });
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured configured Sampler key-zone slot and sustain level.' } });
        const drifted = structuredClone(before.devices); shift(drifted[deviceId]); expect((await projects.getBranch(id))!.devices).toEqual(drifted); expect(writes.mock.calls.length).toBeGreaterThan(written);
        expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
        for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
      });
    });
    describe('reverse', () => {
      it('checks the WAV source of the selected slot, not the first slot\'s', async () => {
        const ownSource = (mimeType: string): Setup => project => { const zones = samplerOf(project).sampler!.keyZones!, id = createId('asset'); project.assets[id] = { ...structuredClone(project.assets[zones[0].assetId]), id, mimeType }; zones[1].assetId = id; };
        reset(all(twoRecordedZones, ownSource('audio/mpeg')));
        const refused = await prepared(); expect(await refuse(await request(REVERSE, refused, undefined, 1), refused)).toBe(reverseWavSource);
        reset(all(twoRecordedZones, ownSource('audio/wav'), wavSourceAsset({ mimeType: 'audio/mpeg' })));
        const committed = await prepared(); expect(await projects.manageHumanVariants(await request(REVERSE, committed, undefined, 1))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      });
      it('keeps an absent optional reverse absent in captures and restores its absence through history', async () => {
        changeStoredMain(zone({ reverse: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(REVERSE, l), value = produce(REVERSE, captured, l, true);
        expect(Object.hasOwn(captured.zone, 'reverse')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'reverse')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'reverse')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, REVERSE, true);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'reverse')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses the effective false of an absent reverse without inserting a field', async () => {
        changeStoredMain(zone({ reverse: undefined })); const id = await prepared(), value = await request(REVERSE, id, false); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(REVERSE.messages.unchanged);
        const l = await local(id), captured = capture(REVERSE, l); expect(Object.hasOwn(captured.zone, 'reverse')).toBe(false); expect(() => produce(REVERSE, captured, l, false)).toThrow(exactly(REVERSE.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'reverse')).toBe(false);
      });
      it('reverses a Shared slot through the draft without giving it an envelope', async () => {
        changeStoredMain(zone({ envelope: undefined })); const id = await prepared(), before = (await projects.getBranch(id))!, l = await local(id), value = produce(REVERSE, capture(REVERSE, l), l, true);
        expect(Object.hasOwn(value.expectedZone, 'envelope')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, REVERSE, true);
        expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'envelope')).toBe(false);
      });
      it('records in its one operation the exact source it checked, for every WAV kind and mime type', async () => {
        const dispatcher = projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
        for (const [kind, mimeType] of wavSourceTypes) {
          const title = kind + ' ' + mimeType; reset(wavSourceAsset({ kind, mimeType })); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(REVERSE, id), calls = applied.mock.calls.length;
          expect(await projects.manageHumanVariants(value), title).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(applied.mock.calls, title).toHaveLength(calls + 1);
          expect(applied.mock.calls[calls][1].operations, title).toEqual([expect.objectContaining({ kind: 'device.update', deviceId, expectedSamplerSource: wavSourceReference(before) })]); preserved(before, (await projects.getBranch(id))!, REVERSE, true, 0, title);
        }
      });
      it('refuses a missing or non-WAV source, in the comparison or changed after it, with its own message and without effects', async () => {
        for (const [defect, change] of wavSourceDefects) {
          reset(); const compared = await prepared(); changeBranch(compared, change); expect(await refuse(await request(REVERSE, compared), compared), 'compared ' + defect).toBe(reverseWavSource);
          const later = await prepared(), value = await request(REVERSE, later); changeBranch(later, change); expect(await refuse(value, later), defect + ' after capture').toBe(reverseWavSource);
        }
      });
      it('refuses drift of each recorded source field after capture through the comparison, without effects', async () => {
        for (const field of wavSourceFields) {
          reset(); const id = await prepared(), value = await request(REVERSE, id); changeBranch(id, wavSourceDrift(value.expectedZone.assetId, field)); expect(await refuse(value, id), field).toBe(reverseObserved);
        }
      });
      it.each(['main', 'branch'] as const)('keeps late %s drift of each recorded source field and the written candidate without installing the reverse', async boundary => {
        for (const field of wavSourceFields) {
          reset(); const id = await prepared(), value = await request(REVERSE, id), before = (await projects.getBranch(id))!, assetId = value.expectedZone.assetId, bytes = await snapshotBytes();
          const written = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
          audio.prepareProject.mockImplementationOnce(async () => { if (boundary === 'main') changeStoredMain(wavSourceDrift(assetId, field)); else changeBranch(id, wavSourceDrift(assetId, field)); return undefined; });
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: reverseObserved } });
          const after = (await projects.getBranch(id))!, drifted = structuredClone(before); wavSourceDrift(assetId, field)(drifted);
          expect(after.devices, field).toEqual(before.devices); expect((boundary === 'branch' ? after : main()).assets[assetId], field).toEqual(drifted.assets[assetId]);
          expect(journal.appendTransaction.mock.calls, field).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls, field).toHaveLength(commits); expect(audio.abortPreparedProject.mock.calls, field).toHaveLength(aborts + 1);
          const added = writes.mock.calls.slice(written); expect(added, field).toHaveLength(1); const candidate = JSON.parse((await readFile(added[0][0])).toString()) as AIMuseProject;
          expect(candidate.devices[deviceId].sampler!.keyZones![0].reverse, field).toBe(true); expect(candidate.assets[assetId], field).toEqual(before.assets[assetId]); expect(await snapshotBytes(), field).toMatchObject(bytes);
        }
      });
      it('refuses a malformed complete original in its validity, in Main and in the draft, without repairing it', async () => {
        for (const [defect, corrupt] of wavSourceMalformedOriginals('reverse')) {
          reset(); const id = await prepared(), value = await request(REVERSE, id), l = await local(id), captured = capture(REVERSE, l), malformed = structuredClone(value.expectedDevice);
          corrupt(malformed); expect(common.isHumanVariantSamplerZoneReverseValid(malformed, 0, true), defect).toBe(false);
          value.expectedDevice = malformed; value.expectedZone = structuredClone(malformed.sampler.keyZones[0]); value[REVERSE.contextKey].devices = value[REVERSE.contextKey].devices.map((device: Any) => device.id === deviceId ? structuredClone(malformed) : device);
          expect(common.HumanVariantRequestSchema.safeParse(value).success, defect).toBe(false); expect(await refuse(value, id), defect).toBe(INVALID_REQUEST);
          captured.device = structuredClone(malformed); expect(() => produce(REVERSE, captured, l, true), defect).toThrow(exactly(REVERSE.messages.modelStale));
        }
      });
    });
    describe('loop', () => {
      it('keeps an absent optional loopEnabled absent in captures and restores its absence through history', async () => {
        changeStoredMain(zone({ loopEnabled: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LOOP, l), value = produce(LOOP, captured, l, true);
        expect(Object.hasOwn(captured.zone, 'loopEnabled')).toBe(false); expect(Object.hasOwn(value.expectedZone, 'loopEnabled')).toBe(false); expect(Object.hasOwn(value.expectedDevice.sampler.keyZones[0], 'loopEnabled')).toBe(false);
        expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, LOOP, true);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'loopEnabled')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses the effective false of an absent loopEnabled without inserting a field', async () => {
        changeStoredMain(zone({ loopEnabled: undefined })); const id = await prepared(), value = await request(LOOP, id, false); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(LOOP.messages.unchanged);
        const l = await local(id), captured = capture(LOOP, l); expect(Object.hasOwn(captured.zone, 'loopEnabled')).toBe(false); expect(() => produce(LOOP, captured, l, false)).toThrow(exactly(LOOP.messages.unchanged)); expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![0], 'loopEnabled')).toBe(false);
      });
      it('loops a Shared slot through the draft without giving it an envelope', async () => {
        changeStoredMain(zone({ envelope: undefined })); const id = await prepared(), before = (await projects.getBranch(id))!, l = await local(id), value = produce(LOOP, capture(LOOP, l), l, true);
        expect(Object.hasOwn(value.expectedZone, 'envelope')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, LOOP, true);
        expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0], 'envelope')).toBe(false);
      });
      it('records in its one operation the exact source it checked, for every WAV kind and mime type', async () => {
        const dispatcher = projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
        for (const [kind, mimeType] of wavSourceTypes) {
          const title = kind + ' ' + mimeType; reset(wavSourceAsset({ kind, mimeType })); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(LOOP, id), calls = applied.mock.calls.length;
          expect(await projects.manageHumanVariants(value), title).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(applied.mock.calls, title).toHaveLength(calls + 1);
          expect(applied.mock.calls[calls][1].operations, title).toEqual([expect.objectContaining({ kind: 'device.update', deviceId, expectedSamplerSource: wavSourceReference(before) })]); preserved(before, (await projects.getBranch(id))!, LOOP, true, 0, title);
        }
      });
      it('refuses a missing or non-WAV source, in the comparison or changed after it, with its own message and without effects', async () => {
        for (const [defect, change] of wavSourceDefects) {
          reset(); const compared = await prepared(); changeBranch(compared, change); expect(await refuse(await request(LOOP, compared), compared), 'compared ' + defect).toBe(loopWavSource);
          const later = await prepared(), value = await request(LOOP, later); changeBranch(later, change); expect(await refuse(value, later), defect + ' after capture').toBe(loopWavSource);
        }
      });
      it('refuses drift of each recorded source field after capture through the comparison, without effects', async () => {
        for (const field of wavSourceFields) {
          reset(); const id = await prepared(), value = await request(LOOP, id); changeBranch(id, wavSourceDrift(value.expectedZone.assetId, field)); expect(await refuse(value, id), field).toBe(loopObserved);
        }
      });
      it.each(['main', 'branch'] as const)('keeps late %s drift of each recorded source field and the written candidate without installing the loop flag', async boundary => {
        for (const field of wavSourceFields) {
          reset(); const id = await prepared(), value = await request(LOOP, id), before = (await projects.getBranch(id))!, assetId = value.expectedZone.assetId, bytes = await snapshotBytes();
          const written = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
          audio.prepareProject.mockImplementationOnce(async () => { if (boundary === 'main') changeStoredMain(wavSourceDrift(assetId, field)); else changeBranch(id, wavSourceDrift(assetId, field)); return undefined; });
          expect(await projects.manageHumanVariants(value), field).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: loopObserved } });
          const after = (await projects.getBranch(id))!, drifted = structuredClone(before); wavSourceDrift(assetId, field)(drifted);
          expect(after.devices, field).toEqual(before.devices); expect((boundary === 'branch' ? after : main()).assets[assetId], field).toEqual(drifted.assets[assetId]);
          expect(journal.appendTransaction.mock.calls, field).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls, field).toHaveLength(commits); expect(audio.abortPreparedProject.mock.calls, field).toHaveLength(aborts + 1);
          const added = writes.mock.calls.slice(written); expect(added, field).toHaveLength(1); const candidate = JSON.parse((await readFile(added[0][0])).toString()) as AIMuseProject;
          expect(candidate.devices[deviceId].sampler!.keyZones![0].loopEnabled, field).toBe(true); expect(candidate.assets[assetId], field).toEqual(before.assets[assetId]); expect(await snapshotBytes(), field).toMatchObject(bytes);
        }
      });
      it('refuses a malformed complete original in its validity, in Main and in the draft, without repairing it', async () => {
        for (const [defect, corrupt] of wavSourceMalformedOriginals('loopEnabled')) {
          reset(); const id = await prepared(), value = await request(LOOP, id), l = await local(id), captured = capture(LOOP, l), malformed = structuredClone(value.expectedDevice);
          corrupt(malformed); expect(common.isHumanVariantSamplerZoneLoopValid(malformed, 0, true), defect).toBe(false);
          value.expectedDevice = malformed; value.expectedZone = structuredClone(malformed.sampler.keyZones[0]); value[LOOP.contextKey].devices = value[LOOP.contextKey].devices.map((device: Any) => device.id === deviceId ? structuredClone(malformed) : device);
          expect(common.HumanVariantRequestSchema.safeParse(value).success, defect).toBe(false); expect(await refuse(value, id), defect).toBe(INVALID_REQUEST);
          captured.device = structuredClone(malformed); expect(() => produce(LOOP, captured, l, true), defect).toThrow(exactly(LOOP.messages.modelStale));
        }
      });
    });
  });
});
