// The recorded Sampler key-zone properties edited with SamplerZoneDraft, keyed by action. Each entry replaces one copied
// editor component: its wording follows from the noun, and its scope rows and input are the original markup. Reload
// keeps the typed value.
import { isHumanVariantSamplerZoneAttackEditEligible, isHumanVariantSamplerZoneAttackValid, isHumanVariantSamplerZoneDecayEditEligible, isHumanVariantSamplerZoneDecayValid, isHumanVariantSamplerZoneEnvelopeModeEditEligible, isHumanVariantSamplerZoneEnvelopeModeValid, isHumanVariantSamplerZoneGainEditEligible, isHumanVariantSamplerZoneGainValid, isHumanVariantSamplerZoneLoopEditEligible, isHumanVariantSamplerZoneLoopValid, isHumanVariantSamplerZoneLowerKeyEditEligible, isHumanVariantSamplerZoneLowerKeyValid, isHumanVariantSamplerZoneLowerVelocityEditEligible, isHumanVariantSamplerZoneLowerVelocityValid, isHumanVariantSamplerZoneNameEditEligible, isHumanVariantSamplerZoneNameValid, isHumanVariantSamplerZoneReleaseEditEligible, isHumanVariantSamplerZoneReleaseValid, isHumanVariantSamplerZoneReverseEditEligible, isHumanVariantSamplerZoneReverseValid, isHumanVariantSamplerZoneRootNoteEditEligible, isHumanVariantSamplerZoneRootNoteValid, isHumanVariantSamplerZoneSustainEditEligible, isHumanVariantSamplerZoneSustainValid, isHumanVariantSamplerZoneTuneEditEligible, isHumanVariantSamplerZoneTuneValid, isHumanVariantSamplerZoneUpperKeyEditEligible, isHumanVariantSamplerZoneUpperKeyValid, isHumanVariantSamplerZoneUpperVelocityEditEligible, isHumanVariantSamplerZoneUpperVelocityValid } from '../common/human-variants';
import type { SamplerZoneEditor } from './SamplerZoneDraft';
import { optionalText } from './variant-draft-values';
import type { SamplerZoneDraftAction, SamplerZoneDraftCapture } from './variant-sampler-zone-drafts';

function lowerKeyBounds(capture: SamplerZoneDraftCapture | undefined) {
  if (!capture) return undefined;
  const zone = capture.zone, root = zone.rootNote, tune = zone.tuneSemitones ?? 0;
  const minimum = capture.device.sampler!.keyZones!.reduce((bound, peer, index) => index !== capture.zoneIndex
    && peer.upperKey < zone.lowerKey && (peer.upperVelocity ?? 1) > (zone.lowerVelocity ?? 0)
    && (zone.upperVelocity ?? 1) > (peer.lowerVelocity ?? 0)
    ? Math.max(bound, peer.upperKey + 1) : bound, Math.max(0, root - 48, root - tune - 48));
  return { minimum: Math.ceil(minimum), maximum: Math.floor(Math.min(127, zone.upperKey, root + 48, root - tune + 48)) };
}

function upperKeyBounds(capture: SamplerZoneDraftCapture | undefined) {
  if (!capture) return undefined;
  const zone = capture.zone, root = zone.rootNote, tune = zone.tuneSemitones ?? 0;
  const maximum = capture.device.sampler!.keyZones!.reduce((bound, peer, index) => index !== capture.zoneIndex
    && peer.lowerKey > zone.upperKey && (peer.upperVelocity ?? 1) > (zone.lowerVelocity ?? 0)
    && (zone.upperVelocity ?? 1) > (peer.lowerVelocity ?? 0)
    ? Math.min(bound, peer.lowerKey - 1) : bound, Math.min(127, root + 48, root - tune + 48));
  return { minimum: Math.ceil(Math.max(0, zone.lowerKey, root - 48, root - tune - 48)), maximum: Math.floor(maximum) };
}

function lowerVelocityBounds(capture: SamplerZoneDraftCapture | undefined) {
  if (!capture) return undefined;
  const zone = capture.zone, maximum = zone.upperVelocity ?? 1;
  const minimum = capture.device.sampler!.keyZones!.reduce((bound, peer, index) => index !== capture.zoneIndex
    && zone.lowerKey <= peer.upperKey && peer.lowerKey <= zone.upperKey && (peer.lowerVelocity ?? 0) < maximum
    ? Math.max(bound, peer.upperVelocity ?? 1) : bound, 0);
  return { minimum, maximum };
}

function upperVelocityBounds(capture: SamplerZoneDraftCapture | undefined) {
  if (!capture) return undefined;
  const zone = capture.zone, minimum = zone.lowerVelocity ?? 0;
  const maximum = capture.device.sampler!.keyZones!.reduce((bound, peer, index) => index !== capture.zoneIndex
    && zone.lowerKey <= peer.upperKey && peer.lowerKey <= zone.upperKey && (peer.upperVelocity ?? 1) > minimum
    ? Math.min(bound, peer.lowerVelocity ?? 0) : bound, 1);
  return { minimum, maximum };
}

export const SAMPLER_ZONE_EDITORS = {
  'edit-sampler-zone-gain': { action: 'edit-sampler-zone-gain', noun: 'gain',
    help: 'Change gain in dB for one existing saved Sampler key-zone slot. Its root, tuning, keys, velocity and source settings stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered gain, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different finite gain value from -48 through 12 dB before saving and compare again after editing.',
    field: 'gainDb', numeric: true, initial: zone => String(zone.gainDb ?? 0),
    original: zone => (zone.gainDb ?? 0),
    valid: (capture, value) => isHumanVariantSamplerZoneGainValid(capture.zone, value),
    eligible: isHumanVariantSamplerZoneGainEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Allowed zone gain dB</dt><dd>-48 to 12</dd></div><div><dt>Original zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Proposed zone gain dB</dt><dd>{draft.gainDb.trim() === '' ? 'Empty' : draft.gainDb}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: gainDbField }) => <>
      <label>Variant Sampler zone gain dB<input ref={gainDbField} aria-label="Variant Sampler zone gain dB" type="text" inputMode="decimal" value={draft.gainDb} disabled={busy} onChange={event => { const gainDb = event.target.value; setDraft(previous => previous ? { ...previous, gainDb } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone gain edit input validity">Enter a finite number from -48 through 12 dB.</small>}
    </>,
  },
  'edit-sampler-zone-tune': { action: 'edit-sampler-zone-tune', noun: 'tuning',
    help: 'Change tuning in semitones for one existing saved Sampler key-zone slot. Its root, keys, velocity and source settings stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered tuning, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different finite tuning value in semitones within the shown limits before saving and compare again after editing.',
    field: 'tuneSemitones', numeric: true, initial: zone => String(zone.tuneSemitones ?? 0),
    original: zone => (zone.tuneSemitones ?? 0),
    valid: (capture, value) => isHumanVariantSamplerZoneTuneValid(capture.zone, value),
    eligible: isHumanVariantSamplerZoneTuneEditEligible,
    limits: capture => { const capturedZone = capture?.zone; return capturedZone ? { min: Math.max(-48, capturedZone.rootNote - capturedZone.lowerKey - 48), max: Math.min(48, capturedZone.rootNote - capturedZone.upperKey + 48) } : undefined; },
    scope: ({ draft, limits: tuneBounds }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Allowed tuning semitones</dt><dd>{tuneBounds?.min} to {tuneBounds?.max}</dd></div><div><dt>Original zone tuning</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Proposed zone tuning</dt><dd>{draft.tuneSemitones.trim() === '' ? 'Empty' : draft.tuneSemitones}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: tuneSemitonesField, limits: tuneBounds }) => <>
      <label>Variant Sampler zone tuning<input ref={tuneSemitonesField} aria-label="Variant Sampler zone tuning" type="text" inputMode="decimal" value={draft.tuneSemitones} disabled={busy} onChange={event => { const tuneSemitones = event.target.value; setDraft(previous => previous ? { ...previous, tuneSemitones } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone tuning edit input validity">Enter a finite number from {tuneBounds?.min} through {tuneBounds?.max} semitones to keep the saved root and keys valid.</small>}
    </>,
  },
  'edit-sampler-zone-root-note': { action: 'edit-sampler-zone-root-note', noun: 'root MIDI note',
    help: 'Change the root MIDI note for one existing saved Sampler key-zone slot. Its keys, velocity, tuning and source settings stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered root note, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different whole MIDI note within the shown limits before saving and compare again after editing.',
    field: 'rootNote', numeric: true, initial: zone => String(zone.rootNote),
    original: zone => zone.rootNote,
    valid: (capture, value) => isHumanVariantSamplerZoneRootNoteValid(capture.zone, value),
    eligible: isHumanVariantSamplerZoneRootNoteEditEligible,
    limits: capture => { const capturedZone = capture?.zone; return capturedZone ? Array.from({ length: 128 }, (_, note) => note).filter(note => isHumanVariantSamplerZoneRootNoteValid(capturedZone, note)) : []; },
    scope: ({ draft, limits: validRoots }) => <>
      <div><dt>Saved zone tuning</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Allowed root MIDI notes</dt><dd>{validRoots[0]} to {validRoots.at(-1)}</dd></div><div><dt>Original zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Proposed zone root MIDI note</dt><dd>{draft.rootNote.trim() === '' ? 'Empty' : draft.rootNote}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: rootNoteField, limits: validRoots }) => <>
      <label>Variant Sampler zone root MIDI note<input ref={rootNoteField} aria-label="Variant Sampler zone root MIDI note" type="text" inputMode="numeric" value={draft.rootNote} disabled={busy} onChange={event => { const rootNote = event.target.value; setDraft(previous => previous ? { ...previous, rootNote } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone root MIDI note edit input validity">Enter a whole MIDI note from {validRoots[0]} through {validRoots.at(-1)} to keep the saved key range and tuning valid.</small>}
    </>,
  },
  'edit-sampler-zone-lower-key': { action: 'edit-sampler-zone-lower-key', noun: 'lower MIDI key',
    help: 'Change the lower MIDI key (0–127) for one saved Sampler key-zone slot. Stay within its saved upper key and root/tuning limits, and keep key and velocity bands separate. Its upper key, roots, tuning, gain, velocities and source settings stay, along with the base sample, other zones and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered lower MIDI key, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different integer lower MIDI key within the shown range before saving and compare again after editing.',
    field: 'lowerKey', numeric: true, initial: zone => String(zone.lowerKey),
    original: zone => zone.lowerKey,
    valid: (capture, value) => isHumanVariantSamplerZoneLowerKeyValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneLowerKeyEditEligible,
    limits: capture => lowerKeyBounds(capture),
    scope: ({ draft, limits: keyBounds }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone lower MIDI key</dt><dd>{keyBounds!.minimum} to {keyBounds!.maximum} inclusive</dd></div><div><dt>Original zone lower MIDI key</dt><dd>{draft.capture.zone.lowerKey}</dd></div><div><dt>Proposed zone lower MIDI key</dt><dd>{draft.lowerKey.trim() === '' ? 'Empty' : draft.lowerKey}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: lowerKeyField }) => <>
      <label>Variant Sampler zone lower MIDI key<input ref={lowerKeyField} aria-label="Variant Sampler zone lower MIDI key" type="text" inputMode="numeric" value={draft.lowerKey} disabled={busy} onChange={event => { const lowerKey = event.target.value; setDraft(previous => previous ? { ...previous, lowerKey } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone lower MIDI key edit input validity">Enter an integer MIDI key within the shown range. Keep the saved upper key and root/tuning limits, and avoid overlapping key and velocity bands.</small>}
    </>,
  },
  'edit-sampler-zone-upper-key': { action: 'edit-sampler-zone-upper-key', noun: 'upper MIDI key',
    help: 'Change the upper MIDI key (0–127) for one saved Sampler key-zone slot. Stay within its saved lower key and root/tuning limits, and keep key and velocity bands separate. Its lower key, roots, tuning, gain, velocities and source settings stay, along with the base sample, other zones and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered upper MIDI key, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different integer upper MIDI key within the shown range before saving and compare again after editing.',
    field: 'upperKey', numeric: true, initial: zone => String(zone.upperKey),
    original: zone => zone.upperKey,
    valid: (capture, value) => isHumanVariantSamplerZoneUpperKeyValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneUpperKeyEditEligible,
    limits: capture => upperKeyBounds(capture),
    scope: ({ draft, limits: keyBounds }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone upper MIDI key</dt><dd>{keyBounds!.minimum} to {keyBounds!.maximum} inclusive</dd></div><div><dt>Original zone upper MIDI key</dt><dd>{draft.capture.zone.upperKey}</dd></div><div><dt>Proposed zone upper MIDI key</dt><dd>{draft.upperKey.trim() === '' ? 'Empty' : draft.upperKey}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: upperKeyField }) => <>
      <label>Variant Sampler zone upper MIDI key<input ref={upperKeyField} aria-label="Variant Sampler zone upper MIDI key" type="text" inputMode="numeric" value={draft.upperKey} disabled={busy} onChange={event => { const upperKey = event.target.value; setDraft(previous => previous ? { ...previous, upperKey } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone upper MIDI key edit input validity">Enter an integer MIDI key within the shown range. Keep the saved lower key and root/tuning limits, and avoid overlapping key and velocity bands.</small>}
    </>,
  },
  'edit-sampler-zone-lower-velocity': { action: 'edit-sampler-zone-lower-velocity', noun: 'lower velocity',
    help: 'Change the lower velocity bound (0–1) for one saved Sampler key-zone slot. Keep it below its saved upper bound and keep velocity bands separate for zones sharing MIDI keys. Its upper bound, gain, root, tuning, keys and source settings stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered lower velocity, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different finite lower velocity within the shown range before saving and compare again after editing.',
    field: 'lowerVelocity', numeric: true, initial: zone => String(zone.lowerVelocity ?? 0),
    original: zone => (zone.lowerVelocity ?? 0),
    valid: (capture, value) => isHumanVariantSamplerZoneLowerVelocityValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneLowerVelocityEditEligible,
    limits: capture => lowerVelocityBounds(capture),
    scope: ({ draft, limits: velocityBounds }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone lower velocity</dt><dd>{velocityBounds!.minimum} to below {velocityBounds!.maximum}</dd></div><div><dt>Original zone lower velocity</dt><dd>{draft.capture.zone.lowerVelocity === undefined ? 'Not set (0)' : draft.capture.zone.lowerVelocity}</dd></div><div><dt>Proposed zone lower velocity</dt><dd>{draft.lowerVelocity.trim() === '' ? 'Empty' : draft.lowerVelocity}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: lowerVelocityField }) => <>
      <label>Variant Sampler zone lower velocity<input ref={lowerVelocityField} aria-label="Variant Sampler zone lower velocity" type="text" inputMode="decimal" value={draft.lowerVelocity} disabled={busy} onChange={event => { const lowerVelocity = event.target.value; setDraft(previous => previous ? { ...previous, lowerVelocity } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone lower velocity edit input validity">Enter a finite number within the shown range, below the saved upper velocity. Keep velocity bands disjoint for zones sharing MIDI keys.</small>}
    </>,
  },
  'edit-sampler-zone-upper-velocity': { action: 'edit-sampler-zone-upper-velocity', noun: 'upper velocity',
    help: 'Change the upper velocity bound (0–1) for one saved Sampler key-zone slot. Keep it above its saved lower bound and keep velocity bands separate for zones sharing MIDI keys. Its lower bound, gain, root, tuning, keys and source settings stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered upper velocity, including an invalid value. Review the new originals after Reload. Cancel to choose another slot. Enter a different finite upper velocity within the shown range before saving and compare again after editing.',
    field: 'upperVelocity', numeric: true, initial: zone => String(zone.upperVelocity ?? 1),
    original: zone => (zone.upperVelocity ?? 1),
    valid: (capture, value) => isHumanVariantSamplerZoneUpperVelocityValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneUpperVelocityEditEligible,
    limits: capture => upperVelocityBounds(capture),
    scope: ({ draft, limits: velocityBounds }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone upper velocity</dt><dd>above {velocityBounds!.minimum} to {velocityBounds!.maximum}</dd></div><div><dt>Original zone upper velocity</dt><dd>{draft.capture.zone.upperVelocity === undefined ? 'Not set (1)' : draft.capture.zone.upperVelocity}</dd></div><div><dt>Proposed zone upper velocity</dt><dd>{draft.upperVelocity.trim() === '' ? 'Empty' : draft.upperVelocity}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: upperVelocityField }) => <>
      <label>Variant Sampler zone upper velocity<input ref={upperVelocityField} aria-label="Variant Sampler zone upper velocity" type="text" inputMode="decimal" value={draft.upperVelocity} disabled={busy} onChange={event => { const upperVelocity = event.target.value; setDraft(previous => previous ? { ...previous, upperVelocity } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone upper velocity edit input validity">Enter a finite number within the shown range, above the saved lower velocity. Keep velocity bands disjoint for zones sharing MIDI keys.</small>}
    </>,
  },
  'edit-sampler-zone-name': { action: 'edit-sampler-zone-name', noun: 'name',
    help: 'Rename or clear one saved Sampler key-zone name. Use the existing 80-character limit with some non-whitespace text, or leave the name empty to clear it. Keys, roots, tuning, gain, velocities, source settings, the base sample, other zones and owner chains stay. Compare again after saving; Undo restores the original name.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered name, including invalid text. Review the new originals after Reload. Cancel to choose another slot. Enter a different name or clear the saved name before saving, then compare again.',
    field: 'name', initial: zone => zone.name ?? '',
    original: zone => (zone.name ?? ''),
    valid: (capture, value) => isHumanVariantSamplerZoneNameValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneNameEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Original zone name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{optionalText(draft.capture.zone.name)}</dd></div><div><dt>Proposed zone name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.name === '' ? 'Clear name' : draft.name.trim() === '' ? 'Whitespace only' : draft.name}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: nameField }) => <>
      <label>Variant Sampler zone name<textarea ref={nameField} aria-label="Variant Sampler zone name" rows={2} value={draft.name} disabled={busy} onChange={event => { const name = event.target.value; setDraft(previous => previous ? { ...previous, name } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone name edit input validity">Enter a name of at most 80 characters with some non-whitespace text, or leave it empty to clear the saved name.</small>}
    </>,
  },
  'edit-sampler-zone-envelope-mode': { action: 'edit-sampler-zone-envelope-mode', noun: 'envelope mode',
    help: 'Switch one saved Sampler key-zone between Shared and Zone note envelope. Shared removes its saved envelope and follows shared Attack/Release. Zone starts with the captured shared times, or the displayed defaults when they are absent. Zone uses static times and ignores shared Attack/Release automation. Compare again after saving; Undo restores the original envelope.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the chosen envelope mode. Review the new saved envelope and shared times after Reload. Cancel to choose another slot. Choose a different mode before saving, then compare again.',
    field: 'mode', initial: zone => zone.envelope ? 'zone' : 'shared',
    original: zone => (zone.envelope ? 'zone' : 'shared'),
    valid: (capture, value) => isHumanVariantSamplerZoneEnvelopeModeValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneEnvelopeModeEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Original zone envelope mode</dt><dd>{draft.capture.zone.envelope ? 'Zone' : 'Shared'}</dd></div><div><dt>Proposed zone envelope mode</dt><dd>{draft.mode === 'zone' ? 'Zone' : draft.mode === 'shared' ? 'Shared' : 'Invalid mode'}</dd></div>
      <div><dt>Saved zone attack seconds</dt><dd>{draft.capture.zone.envelope?.attackSeconds ?? 'Not set'}</dd></div><div><dt>Saved zone release seconds</dt><dd>{draft.capture.zone.envelope?.releaseSeconds ?? 'Not set'}</dd></div><div><dt>Saved zone decay seconds</dt><dd>{draft.capture.zone.envelope?.decaySeconds ?? 'Not set'}</dd></div><div><dt>Saved zone sustain level</dt><dd>{draft.capture.zone.envelope?.sustainLevel ?? 'Not set'}</dd></div>
      <div><dt>Saved shared attack seconds</dt><dd>{draft.capture.device.parameters.attack?.value ?? 'Not set (0.005)'}</dd></div><div><dt>Saved shared release seconds</dt><dd>{draft.capture.device.parameters.release?.value ?? 'Not set (0.2)'}</dd></div>
      <div><dt>Proposed zone attack seconds</dt><dd>{draft.mode === 'zone' ? draft.capture.device.parameters.attack?.value ?? 0.005 : 'Not set'}</dd></div><div><dt>Proposed zone release seconds</dt><dd>{draft.mode === 'zone' ? draft.capture.device.parameters.release?.value ?? 0.2 : 'Not set'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: modeField }) => <>
      <label>Variant Sampler zone envelope mode<select ref={modeField} aria-label="Variant Sampler zone envelope mode" value={draft.mode} disabled={busy} onChange={event => { const mode = event.target.value; setDraft(previous => previous ? { ...previous, mode } : previous); setMessage(''); }}>
        {draft.mode !== 'shared' && draft.mode !== 'zone' && <option value={draft.mode} disabled>Invalid mode: {draft.mode || 'Empty'}</option>}
        <option value="shared">Shared</option><option value="zone">Zone</option>
      </select></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone envelope mode edit input validity">Choose Shared or Zone. Zone needs captured shared attack from 0 to 5 seconds and release from 0 to 10 seconds.</small>}
    </>,
  },
  'edit-sampler-zone-attack': { action: 'edit-sampler-zone-attack', noun: 'attack seconds',
    help: 'Change attack from 0 to 5 seconds for one saved Sampler key-zone with a Zone envelope. Shared slots need a Zone envelope before their attack can be edited. Release, decay, sustain, shared parameters and every other zone setting stay. Zone uses static times and ignores shared Attack/Release automation. Compare again after saving; Undo restores the original attack.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping entered attack seconds, including an invalid value. Review the new envelope originals after Reload. Cancel to choose another slot. Enter a different attack from 0 to 5 seconds before saving and compare again after editing.',
    field: 'attackSeconds', numeric: true, initial: zone => String(zone.envelope!.attackSeconds),
    original: zone => zone.envelope!.attackSeconds,
    valid: (capture, value) => isHumanVariantSamplerZoneAttackValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneAttackEditEligible, needsZoneEnvelope: true,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone attack seconds</dt><dd>0 to 5 inclusive</dd></div><div><dt>Original zone attack seconds</dt><dd>{draft.capture.zone.envelope!.attackSeconds}</dd></div><div><dt>Proposed zone attack seconds</dt><dd>{draft.attackSeconds.trim() === '' ? 'Empty' : draft.attackSeconds}</dd></div>
      <div><dt>Saved envelope mode</dt><dd>Zone</dd></div><div><dt>Saved zone release seconds</dt><dd>{draft.capture.zone.envelope!.releaseSeconds}</dd></div><div><dt>Saved zone decay seconds</dt><dd>{draft.capture.zone.envelope!.decaySeconds ?? 'Not set'}</dd></div><div><dt>Saved zone sustain level</dt><dd>{draft.capture.zone.envelope!.sustainLevel ?? 'Not set'}</dd></div><div><dt>Saved shared attack seconds</dt><dd>{draft.capture.device.parameters.attack?.value ?? 'Not set (0.005)'}</dd></div><div><dt>Saved shared release seconds</dt><dd>{draft.capture.device.parameters.release?.value ?? 'Not set (0.2)'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: attackField }) => <>
      <label>Variant Sampler zone attack seconds<input ref={attackField} aria-label="Variant Sampler zone attack seconds" type="text" inputMode="decimal" value={draft.attackSeconds} disabled={busy} onChange={event => { const attackSeconds = event.target.value; setDraft(previous => previous ? { ...previous, attackSeconds } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone attack seconds edit input validity">Enter finite attack seconds from 0 to 5. The recorded slot must already have a Zone envelope.</small>}
    </>,
  },
  'edit-sampler-zone-release': { action: 'edit-sampler-zone-release', noun: 'release seconds',
    help: 'Change release from 0 to 10 seconds for one saved Sampler key-zone with a Zone envelope. Shared slots need a Zone envelope before their release can be edited. Attack, decay, sustain, shared parameters and every other zone setting stay. Zone uses static times and ignores shared Attack/Release automation. Compare again after saving; Undo restores the original release.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping entered release seconds, including an invalid value. Review the new envelope originals after Reload. Cancel to choose another slot. Enter a different release from 0 to 10 seconds before saving and compare again after editing.',
    field: 'releaseSeconds', numeric: true, initial: zone => String(zone.envelope!.releaseSeconds),
    original: zone => zone.envelope!.releaseSeconds,
    valid: (capture, value) => isHumanVariantSamplerZoneReleaseValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneReleaseEditEligible, needsZoneEnvelope: true,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone release seconds</dt><dd>0 to 10 inclusive</dd></div><div><dt>Original zone release seconds</dt><dd>{draft.capture.zone.envelope!.releaseSeconds}</dd></div><div><dt>Proposed zone release seconds</dt><dd>{draft.releaseSeconds.trim() === '' ? 'Empty' : draft.releaseSeconds}</dd></div>
      <div><dt>Saved envelope mode</dt><dd>Zone</dd></div><div><dt>Saved zone attack seconds</dt><dd>{draft.capture.zone.envelope!.attackSeconds}</dd></div><div><dt>Saved zone decay seconds</dt><dd>{draft.capture.zone.envelope!.decaySeconds ?? 'Not set'}</dd></div><div><dt>Saved zone sustain level</dt><dd>{draft.capture.zone.envelope!.sustainLevel ?? 'Not set'}</dd></div><div><dt>Saved shared attack seconds</dt><dd>{draft.capture.device.parameters.attack?.value ?? 'Not set (0.005)'}</dd></div><div><dt>Saved shared release seconds</dt><dd>{draft.capture.device.parameters.release?.value ?? 'Not set (0.2)'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: releaseField }) => <>
      <label>Variant Sampler zone release seconds<input ref={releaseField} aria-label="Variant Sampler zone release seconds" type="text" inputMode="decimal" value={draft.releaseSeconds} disabled={busy} onChange={event => { const releaseSeconds = event.target.value; setDraft(previous => previous ? { ...previous, releaseSeconds } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone release seconds edit input validity">Enter finite release seconds from 0 to 10. The recorded slot must already have a Zone envelope.</small>}
    </>,
  },
  'edit-sampler-zone-decay': { action: 'edit-sampler-zone-decay', noun: 'decay seconds',
    help: 'Change decay from 0 to 10 seconds for one saved Sampler key-zone with a Zone envelope. An unset decay uses zero; saving zero records it explicitly. Shared slots need a Zone envelope before their decay can be edited. Attack, release, sustain, shared parameters and every other zone setting stay. Zone uses static times and ignores shared Attack/Release automation. Compare again after saving; Undo restores the original decay or its unset state.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping entered decay seconds, including an invalid value. Review the new envelope originals after Reload. Cancel to choose another slot. Enter a different decay from 0 to 10 seconds before saving and compare again after editing.',
    field: 'decaySeconds', numeric: true, initial: zone => String(zone.envelope!.decaySeconds ?? 0),
    original: zone => zone.envelope!.decaySeconds,
    valid: (capture, value) => isHumanVariantSamplerZoneDecayValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneDecayEditEligible, needsZoneEnvelope: true,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone decay seconds</dt><dd>0 to 10 inclusive</dd></div><div><dt>Original zone decay seconds</dt><dd>{draft.capture.zone.envelope!.decaySeconds ?? 'Not set (0)'}</dd></div><div><dt>Proposed zone decay seconds</dt><dd>{draft.decaySeconds.trim() === '' ? 'Empty' : draft.decaySeconds}</dd></div>
      <div><dt>Saved envelope mode</dt><dd>Zone</dd></div><div><dt>Saved zone attack seconds</dt><dd>{draft.capture.zone.envelope!.attackSeconds}</dd></div><div><dt>Saved zone release seconds</dt><dd>{draft.capture.zone.envelope!.releaseSeconds}</dd></div><div><dt>Saved zone sustain level</dt><dd>{draft.capture.zone.envelope!.sustainLevel ?? 'Not set'}</dd></div><div><dt>Saved shared attack seconds</dt><dd>{draft.capture.device.parameters.attack?.value ?? 'Not set (0.005)'}</dd></div><div><dt>Saved shared release seconds</dt><dd>{draft.capture.device.parameters.release?.value ?? 'Not set (0.2)'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: decayField }) => <>
      <label>Variant Sampler zone decay seconds<input ref={decayField} aria-label="Variant Sampler zone decay seconds" type="text" inputMode="decimal" value={draft.decaySeconds} disabled={busy} onChange={event => { const decaySeconds = event.target.value; setDraft(previous => previous ? { ...previous, decaySeconds } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone decay seconds edit input validity">Enter finite decay seconds from 0 to 10. The recorded slot must already have a Zone envelope.</small>}
    </>,
  },
  'edit-sampler-zone-sustain': { action: 'edit-sampler-zone-sustain', noun: 'sustain level',
    help: 'Change sustain from 0 to 1 for one saved Sampler key-zone with a Zone envelope. An unset sustain uses one; saving one records it explicitly. Shared slots need a Zone envelope before their sustain can be edited. Attack, release, decay, shared parameters and every other zone setting stay. Zone uses static times and ignores shared Attack/Release automation. Compare again after saving; Undo restores the original sustain or its unset state.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping entered sustain level, including an invalid value. Review the new envelope originals after Reload. Cancel to choose another slot. Enter a different sustain level from 0 to 1 before saving and compare again after editing.',
    field: 'sustainLevel', numeric: true, initial: zone => String(zone.envelope!.sustainLevel ?? 1),
    original: zone => zone.envelope!.sustainLevel,
    valid: (capture, value) => isHumanVariantSamplerZoneSustainValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneSustainEditEligible, needsZoneEnvelope: true,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Allowed zone sustain level</dt><dd>0 to 1 inclusive</dd></div><div><dt>Original zone sustain level</dt><dd>{draft.capture.zone.envelope!.sustainLevel ?? 'Not set (1)'}</dd></div><div><dt>Proposed zone sustain level</dt><dd>{draft.sustainLevel.trim() === '' ? 'Empty' : draft.sustainLevel}</dd></div>
      <div><dt>Saved envelope mode</dt><dd>Zone</dd></div><div><dt>Saved zone attack seconds</dt><dd>{draft.capture.zone.envelope!.attackSeconds}</dd></div><div><dt>Saved zone release seconds</dt><dd>{draft.capture.zone.envelope!.releaseSeconds}</dd></div><div><dt>Saved zone decay seconds</dt><dd>{draft.capture.zone.envelope!.decaySeconds ?? 'Not set'}</dd></div><div><dt>Saved shared attack seconds</dt><dd>{draft.capture.device.parameters.attack?.value ?? 'Not set (0.005)'}</dd></div><div><dt>Saved shared release seconds</dt><dd>{draft.capture.device.parameters.release?.value ?? 'Not set (0.2)'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: sustainField }) => <>
      <label>Variant Sampler zone sustain level<input ref={sustainField} aria-label="Variant Sampler zone sustain level" type="text" inputMode="decimal" value={draft.sustainLevel} disabled={busy} onChange={event => { const sustainLevel = event.target.value; setDraft(previous => previous ? { ...previous, sustainLevel } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Sampler key-zone sustain level edit input validity">Enter finite sustain level from 0 to 1. The recorded slot must already have a Zone envelope.</small>}
    </>,
  },
  'edit-sampler-zone-reverse': { action: 'edit-sampler-zone-reverse', noun: 'reverse',
    help: 'Change reverse for one existing saved Sampler key-zone slot. Its source, range, loop, envelope, mapping, gain and tuning stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered Reverse choice. Review the new originals after Reload. Cancel to choose another slot. Change the saved choice before saving and compare again after editing.',
    field: 'reverse', focusOnLoad: true, initial: zone => (zone.reverse ?? false),
    original: zone => (zone.reverse ?? false),
    valid: (capture, value) => isHumanVariantSamplerZoneReverseValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneReverseEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Saved zone envelope mode</dt><dd>{draft.capture.zone.envelope ? 'Zone' : 'Shared'}</dd></div><div><dt>Original zone reverse</dt><dd>{draft.capture.zone.reverse === undefined ? 'Not set (forward)' : draft.capture.zone.reverse ? 'Yes' : 'No'}</dd></div><div><dt>Proposed zone reverse</dt><dd>{draft.reverse ? 'Yes' : 'No'}</dd></div>
    </>,
    input: ({ draft, busy, setDraft, setMessage, field: reverseField }) => <>
      <label>Variant Sampler zone reverse<input ref={reverseField} aria-label="Variant Sampler zone reverse" type="checkbox" checked={draft.reverse} disabled={busy} onChange={event => { const reverse = event.target.checked; setDraft(previous => previous ? { ...previous, reverse } : previous); setMessage(''); }} /></label>
    </>,
  },
  'edit-sampler-zone-loop': { action: 'edit-sampler-zone-loop', noun: 'loop',
    help: 'Change loop for one existing saved Sampler key-zone slot. Its source, range, reverse, envelope, mapping, gain and tuning stay, along with the base sample, other zones, parameters and owner chains. Compare again after saving; Undo restores the original zone setting.',
    reloadHelp: 'Reload refreshes the selected device and recorded slot, keeping the entered Loop choice. Review the new originals after Reload. Cancel to choose another slot. Change the saved choice before saving and compare again after editing.',
    field: 'loopEnabled', focusOnLoad: true, initial: zone => (zone.loopEnabled ?? false),
    original: zone => (zone.loopEnabled ?? false),
    valid: (capture, value) => isHumanVariantSamplerZoneLoopValid(capture.device, capture.zoneIndex, value),
    eligible: isHumanVariantSamplerZoneLoopEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Saved zone envelope mode</dt><dd>{draft.capture.zone.envelope ? 'Zone' : 'Shared'}</dd></div><div><dt>Original zone loop</dt><dd>{draft.capture.zone.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.zone.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Proposed zone loop</dt><dd>{draft.loopEnabled ? 'Yes' : 'No'}</dd></div>
    </>,
    input: ({ draft, busy, setDraft, setMessage, field: loopField }) => <>
      <label>Variant Sampler zone loop<input ref={loopField} aria-label="Variant Sampler zone loop" type="checkbox" checked={draft.loopEnabled} disabled={busy} onChange={event => { const loopEnabled = event.target.checked; setDraft(previous => previous ? { ...previous, loopEnabled } : previous); setMessage(''); }} /></label>
    </>,
  },
} satisfies Record<SamplerZoneDraftAction, SamplerZoneEditor>;
