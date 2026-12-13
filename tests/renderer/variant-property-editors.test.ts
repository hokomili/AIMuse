import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ListPropertyEditor } from '../../src/renderer/ListPropertyDraft';
import { LIST_PROPERTY_EDITORS } from '../../src/renderer/variant-list-property-editors';
import { RECORD_PROPERTY_EDITORS } from '../../src/renderer/variant-record-property-editors';
import { SAMPLER_ZONE_EDITORS } from '../../src/renderer/variant-sampler-zone-editors';
import type { SamplerZoneEditor } from '../../src/renderer/SamplerZoneDraft';
import { SAMPLER_ZONE_PROPERTY_DRAFTS, type SamplerZoneDraftCapture } from '../../src/renderer/variant-sampler-zone-drafts';
import { SAMPLER_ZONE_PROPERTY_EDITS } from '../../src/main/human-variant-sampler-zone-edits';
import { DRUM_LAYER_EDITORS, DRUM_PAD_EDITORS } from '../../src/renderer/variant-drum-rack-editors';
import type { DrumLayerEditor } from '../../src/renderer/DrumLayerDraft';
import type { DrumPadEditor } from '../../src/renderer/DrumPadDraft';
import { DRUM_LAYER_PROPERTY_DRAFTS, DRUM_PAD_PROPERTY_DRAFTS } from '../../src/renderer/variant-drum-rack-drafts';
import { DRUM_LAYER_PROPERTY_EDITS, DRUM_PAD_PROPERTY_EDITS } from '../../src/main/human-variant-drum-rack-edits';
import { MIDI_NOTE_GROUP_EDITORS } from '../../src/renderer/variant-midi-note-group-editors';

// What each track, clip, section and marker property editor chooses for itself. ListPropertyDraft renders and checks
// every entry the same way, and the browser tests cover that through a few entries. The expected values come from the
// per-property components and browser tests these entries replaced (d46f94a for tracks and clips, 5aa4e48^ and 35b20cb
// for sections and markers), so a typo, or a value copied from another entry, fails here.
const ENTRIES: Record<string, ListPropertyEditor> = { ...Object.fromEntries(LIST_PROPERTY_EDITORS.map(entry => [entry.action, entry])), ...RECORD_PROPERTY_EDITORS };

const OWN: Record<string, { choice: string; noChoices: string; incomplete: string; compared?: string; reload?: 'replace'; rule?: string }> = {
  'edit-track-name': { choice: 'Compared variant track to rename', noChoices: 'Compared variant has no track-name choices.', incomplete: 'Compare to obtain complete variant track names.', rule: 'name' },
  'edit-track-color': { choice: 'Compared variant track to recolor', noChoices: 'Compared variant has no track-color choices.', incomplete: 'Compare to obtain complete variant track colors.', compared: 'Compared color', rule: 'color' },
  'edit-track-gain': { choice: 'Compared variant track to set gain', noChoices: 'Compared variant has no track-gain choices.', incomplete: 'Compare to obtain complete variant track gains.', compared: 'Compared gain (dB)' },
  'edit-track-pan': { choice: 'Compared variant track to set pan', noChoices: 'Compared variant has no track-pan choices.', incomplete: 'Compare to obtain complete variant track pans.', compared: 'Compared pan' },
  'edit-track-mute': { choice: 'Compared variant track to set mute', noChoices: 'Compared variant has no track-mute choices.', incomplete: 'Compare to obtain complete variant track mutes.', compared: 'Compared mute' },
  'edit-track-solo': { choice: 'Compared variant track to set solo', noChoices: 'Compared variant has no track-solo choices.', incomplete: 'Compare to obtain complete variant track solos.', compared: 'Compared solo' },
  'edit-clip-name': { choice: 'Compared variant clip to rename', noChoices: 'Compared variant has no clip-name choices.', incomplete: 'Compare to obtain complete variant clip names.', rule: 'name' },
  'edit-clip-color': { choice: 'Compared variant clip to recolor', noChoices: 'Compared variant has no clip-color choices.', incomplete: 'Compare to obtain complete variant clip colors.', compared: 'Compared color', rule: 'color' },
  'edit-clip-gain': { choice: 'Compared variant clip to set gain', noChoices: 'Compared variant has no clip-gain choices.', incomplete: 'Compare to obtain complete variant clip gains.', compared: 'Compared gain (dB)' },
  'edit-clip-mute': { choice: 'Compared variant clip to set mute', noChoices: 'Compared variant has no clip-mute choices.', incomplete: 'Compare to obtain complete variant clip mutes.', compared: 'Compared mute' },
  'edit-clip-start': { choice: 'Compared variant clip to set start', noChoices: 'Compared variant has no clip-start choices.', incomplete: 'Compare to obtain complete variant clip starts.', compared: 'Compared start (ticks)' },
  'edit-clip-duration': { choice: 'Compared variant clip to set duration', noChoices: 'Compared variant has no clip-duration choices.', incomplete: 'Compare to obtain complete variant clip durations.', compared: 'Compared duration (ticks)' },
  'edit-clip-loop': { choice: 'Compared variant clip to set loop', noChoices: 'Compared variant has no clip loop choices.', incomplete: 'Compare to obtain complete variant clip loops.', compared: 'Compared loop' },
  'edit-clip-reverse': { choice: 'Compared variant audio clip to reverse', noChoices: 'Compared variant has no audio clip reverse choices.', incomplete: 'Compare to obtain complete variant audio clip reverse values.', compared: 'Compared reverse' },
  'edit-clip-transpose': { choice: 'Compared variant audio clip to transpose', noChoices: 'Compared variant has no audio clip transpose choices.', incomplete: 'Compare to obtain complete variant audio clip transpose values.', compared: 'Compared transpose (semitones)' },
  'edit-clip-stretch-mode': { choice: 'Compared variant audio clip to set stretch mode', noChoices: 'Compared variant has no audio clip stretch mode choices.', incomplete: 'Compare to obtain complete variant audio clip stretch mode values.', compared: 'Compared stretch mode' },
  'edit-clip-source-start': { choice: 'Compared variant audio clip to set source start', noChoices: 'Compared variant has no audio source-start choices.', incomplete: 'Compare to obtain complete variant audio source-start values.', compared: 'Compared source start (samples)' },
  'edit-clip-source-duration': { choice: 'Compared variant audio clip to set source duration', noChoices: 'Compared variant has no audio source-duration choices.', incomplete: 'Compare to obtain complete variant audio source-duration values.', compared: 'Compared source duration (samples)' },
  'edit-clip-loop-length': { choice: 'Compared variant clip to set loop length', noChoices: 'Compared variant has no clip-loop-length choices.', incomplete: 'Compare to obtain complete variant clip loop lengths.', compared: 'Compared loop length (ticks)' },
  'edit-clip-fade-in': { choice: 'Compared variant clip to set fade-in duration', noChoices: 'Compared variant has no fade-in choices.', incomplete: 'Compare to obtain complete variant clip fade-in durations.', compared: 'Compared fade-in duration (ticks)' },
  'edit-clip-fade-out': { choice: 'Compared variant clip to set fade-out duration', noChoices: 'Compared variant has no fade-out choices.', incomplete: 'Compare to obtain complete variant clip fade-out durations.', compared: 'Compared fade-out duration (ticks)' },
  'edit-clip-fade-out-curve': { choice: 'Compared variant clip to set fade-out curve', noChoices: 'Compared variant has no clip fade-out curve choices.', incomplete: 'Compare to obtain complete variant clip fade-out curves.', compared: 'Compared fade-out curve' },
  'edit-clip-fade-in-curve': { choice: 'Compared variant clip to set fade-in curve', noChoices: 'Compared variant has no clip fade-in curve choices.', incomplete: 'Compare to obtain complete variant clip fade-in curves.', compared: 'Compared fade-in curve' },
  'edit-section-name': { choice: 'Compared variant section to rename', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.', reload: 'replace', rule: 'name' },
  'edit-section-color': { choice: 'Compared variant section to recolor', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.', reload: 'replace', rule: 'color' },
  'edit-section-prompt': { choice: 'Compared variant section to edit prompt', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.', reload: 'replace', rule: 'prompt' },
  'edit-section-energy': { choice: 'Compared variant section to set energy', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.', reload: 'replace' },
  'edit-section-range': { choice: 'Compared variant section to move', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.', reload: 'replace' },
  'edit-marker-name': { choice: 'Compared variant marker to rename', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.', reload: 'replace', rule: 'name' },
  'edit-marker-style': { choice: 'Compared variant marker to restyle', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.', reload: 'replace' },
  'edit-marker-range': { choice: 'Compared variant marker to move', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.', reload: 'replace' },
};

const NUMBERS: [string, { admits: [string, number][]; refuses: string[]; longest: string; originals: [number, string][]; unset?: [string, string] }][] = [
  ['edit-track-gain', {
    admits: [['-120', -120], ['+24', 24], ['0', 0], ['-0', -0], ['-0.1234567890123456', -0.1234567890123456], ['5e-324', Number.MIN_VALUE], ['-1.2000e+1', -12], ['0.' + '0'.repeat(97) + '1', 1e-98]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '1dB', 'NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '25', '-121', '0x10', '0b1', '1_0', '1e-999', '-1e-999', '24.000000000000000000001', '-120.000000000000000000001'],
    longest: '0'.repeat(100) + '1', originals: [[-120, '-120'], [0, '0'], [24, '24'], [-0.1234567890123456, '-0.1234567890123456'], [Number.MIN_VALUE, '5e-324']] }],
  ['edit-track-pan', {
    admits: [['-1', -1], ['+1', 1], ['0', 0], ['-0', -0], ['-0.1234567890123456', -0.1234567890123456], ['5e-324', Number.MIN_VALUE], ['-1.2000e-1', -0.12], ['0.' + '0'.repeat(97) + '1', 1e-98]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '1dB', 'NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '2', '-2', '0x10', '0b1', '1_0', '1e-999', '-1e-999', '1.000000000000000000001', '-1.000000000000000000001'],
    longest: '0'.repeat(100) + '1', originals: [[-1, '-1'], [0, '0'], [1, '1'], [-0.1234567890123456, '-0.1234567890123456'], [Number.MIN_VALUE, '5e-324']] }],
  ['edit-clip-gain', {
    admits: [['-120', -120], ['+24', 24], ['0', 0], ['-0', -0], ['-0.1234567890123456', -0.1234567890123456], ['5e-324', Number.MIN_VALUE], ['-1.2000e+1', -12], ['0.' + '0'.repeat(97) + '1', 1e-98]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '1dB', 'NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '25', '-121', '0x10', '0b1', '1_0', '1e-999', '-1e-999', '24.000000000000000000001', '-120.000000000000000000001'],
    longest: '0'.repeat(100) + '1', originals: [[-120, '-120'], [0, '0'], [24, '24'], [-0.1234567890123456, '-0.1234567890123456'], [Number.MIN_VALUE, '5e-324']] }],
  ['edit-clip-start', {
    admits: [['0', 0], ['1', 1], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999'],
    longest: '0'.repeat(100) + '1', originals: [[0, '0'], [-0, '-0'], [1, '1'], [123, '123'], [2 ** 40, '1099511627776'], [Number.MAX_SAFE_INTEGER - 1, '9007199254740990'], [Number.MAX_SAFE_INTEGER, '9007199254740991']] }],
  ['edit-clip-duration', {
    admits: [['1', 1], ['2', 2], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]],
    refuses: ['0', '', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999'],
    longest: '0'.repeat(100) + '1', originals: [[1, '1'], [2, '2'], [3, '3'], [123, '123'], [2 ** 40, '1099511627776'], [Number.MAX_SAFE_INTEGER - 1, '9007199254740990'], [Number.MAX_SAFE_INTEGER, '9007199254740991']] }],
  ['edit-clip-transpose', {
    admits: [['-48', -48], ['+48', 48], ['0', 0], ['-0', -0], ['-0.1234567890123456', -0.1234567890123456], ['5e-324', Number.MIN_VALUE], ['-1.2000e+1', -12], ['0.' + '0'.repeat(97) + '1', 1e-98]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '1semitone', 'NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '49', '-49', '0x10', '0b1', '1_0', '1e-999', '-1e-999', '48.000000000000000000001', '-48.000000000000000000001'],
    longest: '0'.repeat(100) + '1', originals: [[-48, '-48'], [0, '0'], [-0, '-0'], [48, '48'], [-0.1234567890123456, '-0.1234567890123456'], [Number.MIN_VALUE, '5e-324']] }],
  ['edit-clip-source-start', {
    admits: [['0', 0], ['1', 1], ['00002048', 2048], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['0'.repeat(90) + '17', 17]],
    refuses: ['', ' ', ' 2048', '2048 ', '+1', '-1', '-0', '0.5', '1e3', '0x10', 'NaN', 'Infinity', '１', '9007199254740992', '9007199254740993'],
    longest: '0'.repeat(100) + '1', originals: [[0, '0'], [1, '1'], [Number.MAX_SAFE_INTEGER, '9007199254740991'], [-0, '-0']] }],
  ['edit-clip-source-duration', {
    admits: [['2', 2], ['1', 1], ['00002048', 2048], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['0'.repeat(90) + '17', 17]],
    refuses: ['0', '', ' ', ' 2048', '2048 ', '+1', '-1', '-0', '0.5', '1e3', '0x10', 'NaN', 'Infinity', '１', '9007199254740992', '9007199254740993'],
    longest: '0'.repeat(100) + '1', originals: [[1, '1'], [2, '2'], [Number.MAX_SAFE_INTEGER, '9007199254740991']] }],
  ['edit-clip-loop-length', {
    admits: [['1', 1], ['2', 2], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]],
    refuses: ['0', '', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999'],
    longest: '0'.repeat(100) + '1', originals: [[1, '1'], [2, '2'], [3, '3'], [123, '123'], [2 ** 40, '1099511627776'], [Number.MAX_SAFE_INTEGER - 1, '9007199254740990'], [Number.MAX_SAFE_INTEGER, '9007199254740991']], unset: ['', 'No explicit loop length'] }],
  ['edit-clip-fade-in', {
    admits: [['0', 0], ['1', 1], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999'],
    longest: '0'.repeat(100) + '1', originals: [[0, '0'], [-0, '-0'], [1, '1'], [123, '123'], [2 ** 40, '1099511627776'], [Number.MAX_SAFE_INTEGER - 1, '9007199254740990'], [Number.MAX_SAFE_INTEGER, '9007199254740991']] }],
  ['edit-clip-fade-out', {
    admits: [['0', 0], ['1', 1], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]],
    refuses: ['', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999'],
    longest: '0'.repeat(100) + '1', originals: [[0, '0'], [-0, '-0'], [1, '1'], [123, '123'], [2 ** 40, '1099511627776'], [Number.MAX_SAFE_INTEGER - 1, '9007199254740990'], [Number.MAX_SAFE_INTEGER, '9007199254740991']] }],
  ['edit-section-energy', {
    admits: [['0', 0], ['1', 1], ['.5', 0.5], ['0.9876543210987654', 0.9876543210987654], ['5e-324', Number.MIN_VALUE], ['1e-1', 0.1]],
    refuses: ['', ' ', '\t0.5', '0.5 ', '+0.5', '-0', '-0.1', '1.01', 'NaN', 'Infinity', '1e309', '1e-999', '0x0', '0.5tail', '.', '1e', '1e-', '1.000000000000000000000001', '10.000000000000000000001e-1'],
    longest: '0.' + '1'.repeat(101), originals: [] }],
];

const CHOICES: [string, { key: string; label: string; value: string | boolean }[], [string | boolean, string][]][] = [
  ['edit-track-mute', [{ key: 'unmuted', label: 'Unmuted', value: false }, { key: 'muted', label: 'Muted', value: true }], [[true, 'Muted'], [false, 'Unmuted']]],
  ['edit-track-solo', [{ key: 'normal', label: 'Not solo', value: false }, { key: 'solo', label: 'Solo', value: true }], [[true, 'Solo'], [false, 'Not solo']]],
  ['edit-clip-mute', [{ key: 'unmuted', label: 'Unmuted', value: false }, { key: 'muted', label: 'Muted', value: true }], [[true, 'Muted'], [false, 'Unmuted']]],
  ['edit-clip-loop', [{ key: 'disabled', label: 'Not looping', value: false }, { key: 'enabled', label: 'Looping', value: true }], [[true, 'Looping'], [false, 'Not looping']]],
  ['edit-clip-reverse', [{ key: 'disabled', label: 'Forward', value: false }, { key: 'enabled', label: 'Reversed', value: true }], [[true, 'Reversed'], [false, 'Forward']]],
  ['edit-clip-stretch-mode', [{ key: 'repitch', label: 'Repitch', value: 'repitch' }, { key: 'stretch', label: 'Stretch', value: 'stretch' }], [['stretch', 'stretch'], ['repitch', 'repitch']]],
  ['edit-clip-fade-out-curve', [{ key: 'linear', label: 'Linear', value: 'linear' }, { key: 'equal-power', label: 'Equal power', value: 'equal-power' }, { key: 's-curve', label: 'S-curve', value: 's-curve' }], [['linear', 'Linear'], ['equal-power', 'Equal power'], ['s-curve', 'S-curve']]],
  ['edit-clip-fade-in-curve', [{ key: 'linear', label: 'Linear', value: 'linear' }, { key: 'equal-power', label: 'Equal power', value: 'equal-power' }, { key: 's-curve', label: 'S-curve', value: 's-curve' }], [['linear', 'Linear'], ['equal-power', 'Equal power'], ['s-curve', 'S-curve']]],
];

describe('variant property editor entries', () => {
  it('each entry keeps its own picker texts, compared label, text rule and Reload behaviour', () => {
    expect(Object.fromEntries(Object.entries(ENTRIES).map(([action, entry]) => [action, { choice: entry.choice, noChoices: entry.noChoices, incomplete: entry.incomplete, compared: entry.compared, reload: entry.reload, rule: entry.value.kind === 'text' ? entry.value.rule : undefined }]))).toEqual(OWN);
  });
  it.each(NUMBERS)('%s reads and refuses the spellings its own tests typed, and shows its originals exactly', (action, { admits, refuses, longest, originals, unset }) => {
    const spec = ENTRIES[action].value;
    if (spec.kind !== 'number') throw new Error(action + ' is not a number entry.');
    for (const [text, value] of admits) expect(Object.is(spec.parse(text), value), text).toBe(true);
    for (const text of [...refuses, longest]) expect(spec.parse(text), text).toBeUndefined();
    // The field starts from, and the scope shows, the compared value; -0 stays visible where the property allows it.
    for (const [value, shown] of originals) { expect(spec.display(value), String(value)).toBe(shown); expect(spec.initial ? spec.initial(value) : spec.display(value), String(value)).toBe(shown); }
    if (unset) { expect(spec.initial!(undefined)).toBe(unset[0]); expect(spec.display(undefined as unknown as number)).toBe(unset[1]); }
  });
  it.each(CHOICES)('%s offers exactly its own options and shows each compared value as before', (action, options, shown) => {
    const spec = ENTRIES[action].value;
    if (spec.kind !== 'choice') throw new Error(action + ' is not a choice entry.');
    expect(spec.options).toEqual(options);
    for (const [value, text] of shown) expect(spec.show ? spec.show(value) : spec.options.find(option => option.value === value)?.label, String(value)).toBe(text);
  });
});

// A Sampler key-zone editor reads its own eligibility only to say why a chosen device offers no slot; it must be the
// very function its draft and Main use, which tests/main/human-variant-sampler-zone-edits.test.ts exercises for every edit.
describe('variant Sampler key-zone editor entries', () => {
  it.each(Object.keys(SAMPLER_ZONE_EDITORS) as (keyof typeof SAMPLER_ZONE_EDITORS)[])('%s offers a slot exactly when its draft and Main accept it', action => {
    expect(SAMPLER_ZONE_EDITORS[action].action).toBe(action);
    expect(SAMPLER_ZONE_EDITORS[action].eligible).toBe(SAMPLER_ZONE_PROPERTY_DRAFTS[action].eligible);
    expect(SAMPLER_ZONE_EDITORS[action].eligible).toBe(SAMPLER_ZONE_PROPERTY_EDITS[action].eligible);
  });
  // The edits of a slot's own envelope need one there: their editors say so in each slot choice and judge the chosen slot.
  const envelopeEdits: string[] = ['edit-sampler-zone-attack', 'edit-sampler-zone-release', 'edit-sampler-zone-decay', 'edit-sampler-zone-sustain'];
  it.each(Object.keys(SAMPLER_ZONE_EDITORS) as (keyof typeof SAMPLER_ZONE_EDITORS)[])('%s needs a Zone envelope exactly when it edits one', action => {
    expect((SAMPLER_ZONE_EDITORS[action] as SamplerZoneEditor).needsZoneEnvelope).toBe(envelopeEdits.includes(action) ? true : undefined);
  });
  // The checkbox editors move focus back to their field on Begin and Reload, as their components did.
  const checkboxEdits: string[] = ['edit-sampler-zone-reverse', 'edit-sampler-zone-loop'];
  it.each(Object.keys(SAMPLER_ZONE_EDITORS) as (keyof typeof SAMPLER_ZONE_EDITORS)[])('%s refocuses its field on Begin and Reload exactly when it is a checkbox', action => {
    expect((SAMPLER_ZONE_EDITORS[action] as SamplerZoneEditor).focusOnLoad).toBe(checkboxEdits.includes(action) ? true : undefined);
  });
});

// Each envelope editor shows the other envelope settings and the Sampler's shared attack and release in its own copy of
// the scope rows. The browser tests render them with the fixture, which sets every shape setting and no shared time,
// so the unset and recorded branches are checked here, for each editor's own markup.
describe('variant Sampler key-zone envelope editor scope rows', () => {
  const ROWS = { attackSeconds: 'Saved zone attack seconds', releaseSeconds: 'Saved zone release seconds', decaySeconds: 'Saved zone decay seconds', sustainLevel: 'Saved zone sustain level' } as const;
  const SAVED = { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 };
  const rowsOf = (action: keyof typeof SAMPLER_ZONE_EDITORS, envelope: Partial<typeof SAVED>, shared: { attack?: number; release?: number }) => {
    const editor = SAMPLER_ZONE_EDITORS[action] as SamplerZoneEditor;
    const zone = { assetId: 'zone', rootNote: 60, lowerKey: 50, upperKey: 70, gainDb: .5, tuneSemitones: .5, envelope };
    const parameters = Object.fromEntries(Object.entries(shared).map(([key, value]) => [key, { id: key, name: 'Shared ' + key, value, defaultValue: .1, min: -1, max: 12, unit: 's', automatable: true }]));
    const capture = { zone, zoneIndex: 0, device: { parameters, sampler: { rootNote: 60, assetId: 'base', keyZones: [zone] } } } as unknown as SamplerZoneDraftCapture;
    const markup = renderToStaticMarkup(createElement(Fragment, null, editor.scope({ draft: { capture, [editor.field]: '0.3' }, busy: false, validValue: true, limits: editor.limits?.(capture), field: { current: null }, setDraft: () => undefined, setMessage: () => undefined })));
    return Object.fromEntries([...markup.matchAll(/<div><dt>([^<]*)<\/dt><dd>([^<]*)<\/dd><\/div>/g)].map(match => [match[1], match[2]]));
  };
  const EDITORS = [['edit-sampler-zone-attack', 'attackSeconds'], ['edit-sampler-zone-release', 'releaseSeconds'], ['edit-sampler-zone-decay', 'decaySeconds'], ['edit-sampler-zone-sustain', 'sustainLevel']] as const;
  it.each(EDITORS)('%s shows the other saved envelope settings, and Not set for an unset decay or sustain', (action, own) => {
    const saved = rowsOf(action, SAVED, {}), unset = rowsOf(action, { attackSeconds: .01, releaseSeconds: .2 }, {});
    expect(saved['Saved envelope mode']).toBe('Zone');
    for (const [key, label] of Object.entries(ROWS) as [keyof typeof SAVED, string][]) {
      if (key === own) { expect(saved[label], label).toBeUndefined(); continue; }
      expect(saved[label], label).toBe(String(SAVED[key]));
      expect(unset[label], label).toBe(key === 'decaySeconds' || key === 'sustainLevel' ? 'Not set' : String(SAVED[key]));
    }
  });
  it.each(EDITORS)('%s shows the recorded shared attack and release, zero included, and their defaults when unset', action => {
    expect(rowsOf(action, SAVED, { attack: .123, release: .456 })).toMatchObject({ 'Saved shared attack seconds': '0.123', 'Saved shared release seconds': '0.456' });
    expect(rowsOf(action, SAVED, { attack: 0, release: 0 })).toMatchObject({ 'Saved shared attack seconds': '0', 'Saved shared release seconds': '0' });
    expect(rowsOf(action, SAVED, { attack: 6 })).toMatchObject({ 'Saved shared attack seconds': '6', 'Saved shared release seconds': 'Not set (0.2)' });
    expect(rowsOf(action, SAVED, { release: 11 })).toMatchObject({ 'Saved shared attack seconds': 'Not set (0.005)', 'Saved shared release seconds': '11' });
  });
});

// The checkbox editors show the slot's own flag and the settings beside it in their own copy of the scope rows. The
// browser keeps reverse's suite whole but only a few of loop's tests, so every branch of both editors' rows is rendered here.
describe('variant Sampler key-zone checkbox editor scope rows', () => {
  const rowsOf = (action: keyof typeof SAMPLER_ZONE_EDITORS, fields: Record<string, unknown>, proposed: boolean) => {
    const editor = SAMPLER_ZONE_EDITORS[action] as SamplerZoneEditor, zone = { assetId: 'zone', rootNote: 60, lowerKey: 50, upperKey: 70, ...fields };
    const capture = { zone, zoneIndex: 0, device: { parameters: {}, sampler: { rootNote: 60, assetId: 'base', keyZones: [zone] } } } as unknown as SamplerZoneDraftCapture;
    const markup = renderToStaticMarkup(createElement(Fragment, null, editor.scope({ draft: { capture, [editor.field]: proposed }, busy: false, validValue: true, limits: editor.limits?.(capture), field: { current: null }, setDraft: () => undefined, setMessage: () => undefined })));
    return Object.fromEntries([...markup.matchAll(/<div><dt>([^<]*)<\/dt><dd>([^<]*)<\/dd><\/div>/g)].map(match => [match[1], match[2]]));
  };
  it.each([['edit-sampler-zone-reverse', 'reverse', 'Original zone reverse', 'Proposed zone reverse', 'Not set (forward)'], ['edit-sampler-zone-loop', 'loopEnabled', 'Original zone loop', 'Proposed zone loop', 'Not set (loop off)']] as const)('%s shows its own flag and the settings beside it in every state', (action, key, original, proposed, unset) => {
    expect(rowsOf(action, {}, true)).toMatchObject({ 'Saved zone root MIDI note': '60', 'Saved zone tuning semitones': 'Not set (0)', 'Saved zone gain dB': 'Not set (0)', 'Saved zone envelope mode': 'Shared', [original]: unset, [proposed]: 'Yes' });
    expect(rowsOf(action, { tuneSemitones: -.5, gainDb: -3, envelope: { attackSeconds: .01, releaseSeconds: .2 }, [key]: true }, false)).toMatchObject({ 'Saved zone tuning semitones': '-0.5', 'Saved zone gain dB': '-3', 'Saved zone envelope mode': 'Zone', [original]: 'Yes', [proposed]: 'No' });
    expect(rowsOf(action, { [key]: false }, true)).toMatchObject({ [original]: 'No', [proposed]: 'Yes' });
  });
});

describe('variant Drum Rack editor entries', () => {
  it('lists every table-driven pad and velocity-layer edit once', () => {
    expect(Object.keys(DRUM_PAD_EDITORS).sort()).toEqual(Object.keys(DRUM_PAD_PROPERTY_EDITS).sort());
    expect(Object.keys(DRUM_LAYER_EDITORS).sort()).toEqual(Object.keys(DRUM_LAYER_PROPERTY_EDITS).sort());
  });
  it.each(Object.keys(DRUM_PAD_EDITORS) as (keyof typeof DRUM_PAD_EDITORS)[])('%s offers a pad exactly when its draft and Main accept it', action => {
    expect(DRUM_PAD_EDITORS[action].action).toBe(action);
    expect(DRUM_PAD_EDITORS[action].eligible).toBe(DRUM_PAD_PROPERTY_DRAFTS[action].eligible);
    expect(DRUM_PAD_EDITORS[action].eligible).toBe(DRUM_PAD_PROPERTY_EDITS[action].eligible);
  });
  it.each(Object.keys(DRUM_LAYER_EDITORS) as (keyof typeof DRUM_LAYER_EDITORS)[])('%s offers a velocity layer exactly when its draft and Main accept it', action => {
    expect(DRUM_LAYER_EDITORS[action].action).toBe(action);
    expect(DRUM_LAYER_EDITORS[action].eligible).toBe(DRUM_LAYER_PROPERTY_DRAFTS[action].eligible);
    expect(DRUM_LAYER_EDITORS[action].eligible).toBe(DRUM_LAYER_PROPERTY_EDITS[action].eligible);
  });
});

// The Drum Rack editors keep their own scope rows and input as table markup. The browser keeps the tuning editors' suites
// whole but only a few of the others' tests, and renders them all with the fixture's values, so each entry's unset and
// boundary rows, its field and its validity text are rendered here.
describe('variant Drum Rack editor scope rows and inputs', () => {
  type Editor = DrumPadEditor | DrumLayerEditor;
  const ENTRIES = [...Object.entries(DRUM_PAD_EDITORS), ...Object.entries(DRUM_LAYER_EDITORS)] as [string, Editor][];
  const layerOf = (fields: object) => ({ assetId: 'layer', lower: .875, upper: 1, ...fields });
  const viewOf = (editor: Editor, capture: unknown, entered: string, state: { busy?: boolean; validValue?: boolean } = {}) => ({ draft: { capture, [editor.field]: entered }, busy: state.busy ?? false, validValue: state.validValue ?? true,
    value: editor.numeric ? (entered.trim() === '' ? NaN : Number(entered)) : entered, field: { current: null }, setDraft: () => undefined, setMessage: () => undefined }) as never;
  /** A capture of pad 36 recorded with the given fields, and of its second velocity layer when the edit is a layer edit. */
  const captureOf = (action: string, padFields: object, recordedLayer: object) => {
    const pad = { note: 36, assetId: 'base', ...padFields, ...(action.includes('-layer-') ? { velocityLayers: [layerOf({}), recordedLayer] } : {}) };
    return { padNote: 36, pad, layerIndex: 1, layer: recordedLayer, device: { drumRack: { pads: [pad] } } };
  };
  const html = (node: ReactNode) => renderToStaticMarkup(createElement(Fragment, null, node));
  const rowsOf = (action: string, editor: Editor, padFields: object, recordedLayer: object, entered: string): Record<string, string> =>
    Object.fromEntries([...html(editor.scope(viewOf(editor, captureOf(action, padFields, recordedLayer), entered))).matchAll(/<div><dt>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd><\/div>/g)].map(match => [match[1], match[2]]));
  const UNSET: Record<string, Record<string, string>> = {
    'edit-drum-pad-tune': { 'Saved pad gain dB': 'Not set (0)', 'Saved pad choke group': 'Not set (off)', 'Saved velocity layers': 'Not set (base source)', 'Original pad tuning semitones': 'Not set (0)', 'Proposed pad tuning semitones': 'Empty' },
    'edit-drum-pad-choke': { 'Saved pad tuning semitones': 'Not set (0)', 'Saved pad gain dB': 'Not set (0)', 'Saved velocity layers': 'Not set (base source)', 'Original pad choke group': 'Not set (off)', 'Proposed pad choke group': 'Empty' },
    'edit-drum-pad-gain': { 'Saved pad tuning semitones': 'Not set (0)', 'Saved pad choke group': 'Not set (off)', 'Saved velocity layers': 'Not set (base source)', 'Original pad gain dB': 'Not set (0)', 'Proposed pad gain dB': 'Empty' },
    'edit-drum-layer-tune': { 'Layer name': 'Not set', 'Saved layer gain dB': 'Not set (0)', 'Saved pad gain dB': 'Not set (0)', 'Saved pad tuning semitones': 'Not set (0)', 'Saved pad choke group': 'Not set (off)',
      'Allowed velocity-layer tuning semitones': '-48 to 48', 'Original velocity-layer tuning semitones': 'Not set (0)', 'Proposed velocity-layer tuning semitones': 'Empty', 'Pad plus proposed layer tuning semitones': 'Enter valid tuning' },
    'edit-drum-layer-gain': { 'Layer name': 'Not set', 'Saved layer tuning semitones': 'Not set (0)', 'Saved pad gain dB': 'Not set (0)', 'Saved pad tuning semitones': 'Not set (0)', 'Saved pad choke group': 'Not set (off)', 'Original velocity-layer gain dB': 'Not set (0)', 'Proposed velocity-layer gain dB': 'Empty' },
    'edit-drum-layer-name': { 'Layer name': 'Not set', 'Saved layer gain dB': 'Not set (0)', 'Saved layer tuning semitones': 'Not set (0)', 'Saved pad gain dB': 'Not set (0)', 'Saved pad tuning semitones': 'Not set (0)', 'Saved pad choke group': 'Not set (off)', 'Original velocity-layer name': 'Not set', 'Proposed velocity-layer name': 'Clear name' },
  };
  it.each(ENTRIES)('%s shows Not set for each unset field in its own rows', (action, editor) => {
    expect(rowsOf(action, editor, {}, layerOf({}), '')).toMatchObject(UNSET[action]);
  });
  it.each(ENTRIES)('%s shows a recorded choke group 0 as off, and a velocity band that reaches 1 as closed', (action, editor) => {
    const rows = rowsOf(action, editor, { gainDb: .5, tuneSemitones: 12, chokeGroup: 0 }, layerOf({ name: 'L', gainDb: -3, tuneSemitones: .5 }), '1.5');
    expect(rows[action === 'edit-drum-pad-choke' ? 'Original pad choke group' : 'Saved pad choke group']).toBe('0 (off)');
    if (!action.includes('-layer-')) return;
    expect(rows['Layer velocity band']).toBe('[0.875, 1]'); expect(rowsOf(action, editor, {}, { assetId: 'layer', lower: .125, upper: .25 }, '')['Layer velocity band']).toBe('[0.125, 0.25)');
    if (action === 'edit-drum-layer-tune') expect(rows).toMatchObject({ 'Allowed velocity-layer tuning semitones': '-48 to 36', 'Pad plus proposed layer tuning semitones': '13.5' });
  });
  const FIELDS: Record<string, [tag: string, attribute: string, validity: string]> = {
    'edit-drum-pad-tune': ['input', 'inputmode="decimal"', 'Enter a finite tuning from -48 through 48 semitones and keep every pad plus layer tuning within that range.'],
    'edit-drum-pad-choke': ['input', 'inputmode="numeric"', 'Enter an integer group from 0 through 16; 0 is off.'],
    'edit-drum-pad-gain': ['input', 'inputmode="decimal"', 'Enter a finite number from -48 through 12 dB.'],
    'edit-drum-layer-tune': ['input', 'inputmode="decimal"', 'Enter a finite number from -48 through 48 semitones, keeping pad plus every layer within ±48.'],
    'edit-drum-layer-gain': ['input', 'inputmode="decimal"', 'Enter a finite number from -48 through 12 dB.'],
    'edit-drum-layer-name': ['textarea', 'rows="2"', 'Enter a name of at most 80 characters with some non-whitespace text, or leave it empty to clear the saved name.'],
  };
  it.each(ENTRIES)('%s renders its own field, disabled while saving, and its validity text only for an invalid value', (action, editor) => {
    const [tag, attribute, validity] = FIELDS[action], capture = captureOf(action, {}, layerOf({}));
    const idle = html(editor.input(viewOf(editor, capture, '1'))), saving = html(editor.input(viewOf(editor, capture, 'x', { busy: true, validValue: false })));
    const field = (markup: string) => (new RegExp('<' + tag + ' [^>]*>').exec(markup)?.[0] ?? '').toLowerCase();
    expect(field(idle)).toContain(attribute); expect(field(idle)).not.toMatch(/\bdisabled=""/); expect(field(saving)).toMatch(/\bdisabled=""/);
    expect(idle).not.toContain(validity); expect(saving).toContain('>' + validity + '</small>');
  });
});

// The MIDI note group editors' stale-save messages. The browser checks only that a stale save names Reload, and after
// the trim no longer does so for the group resize and velocity shift, so each entry's whole message is pinned here, as
// the per-edit components (5444425) wrote it.
describe('variant MIDI note group editor entries', () => {
  it.each([
    ['transpose-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before transposing.'],
    ['quantize-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before quantizing.'],
    ['humanize-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before humanizing.'],
    ['arpeggiate-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before arpeggiating.'],
    ['legato-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before applying legato.'],
    ['move-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before moving the group.'],
    ['resize-midi-notes', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before resizing notes.'],
    ['shift-midi-note-velocities', 'The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before shifting velocities.'],
  ] as const)('%s asks for a Reload with its own stale-save message', (action, message) => {
    expect(MIDI_NOTE_GROUP_EDITORS[action].staleSave).toBe(message);
  });
});
