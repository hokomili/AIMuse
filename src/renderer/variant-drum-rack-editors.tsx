// The recorded Drum Rack pad and velocity-layer properties edited with DrumPadDraft and DrumLayerDraft, keyed by
// action. Each entry replaces one copied editor component: its wording follows from the noun, and its scope rows and
// input are the original markup. Reload keeps the typed value.
import { isHumanVariantDrumLayerGainEditEligible, isHumanVariantDrumLayerGainValid, isHumanVariantDrumLayerNameEditEligible, isHumanVariantDrumLayerNameValid, isHumanVariantDrumLayerTuneEditEligible, isHumanVariantDrumLayerTuneValid, isHumanVariantDrumPadChokeEditEligible, isHumanVariantDrumPadChokeValid, isHumanVariantDrumPadGainEditEligible, isHumanVariantDrumPadGainValid, isHumanVariantDrumPadTuneEditEligible, isHumanVariantDrumPadTuneValid } from '../common/human-variants';
import type { DrumLayerEditor } from './DrumLayerDraft';
import type { DrumPadEditor } from './DrumPadDraft';
import { optionalText } from './variant-draft-values';
import type { DrumLayerDraftAction, DrumPadDraftAction } from './variant-drum-rack-drafts';

export const DRUM_PAD_EDITORS = {
  'edit-drum-pad-tune': { action: 'edit-drum-pad-tune', noun: 'tuning',
    help: 'Change fractional tuning from -48 to 48 semitones for one existing recorded Drum Rack pad note. Tuning changes pitch and duration together. Each pad plus velocity-layer tuning must also stay within -48 to 48; layers keep their saved tuning. Sources, gain, choke group, other pads, parameters and owner chains stay. Compare again after saving; Undo restores the original tuning.',
    reloadHelp: 'Reload refreshes the selected device and recorded MIDI note, keeping the entered tuning, including an invalid value. Review the new originals after Reload. Cancel to choose another note. Enter a different finite tuning from -48 through 48 semitones, keeping every pad plus layer tuning within that range, before saving and compare again after editing.',
    field: 'tuneSemitones', numeric: true, initial: pad => String(pad.tuneSemitones ?? 0),
    original: pad => (pad.tuneSemitones ?? 0),
    valid: (capture, value) => isHumanVariantDrumPadTuneValid(capture.device, capture.padNote, value),
    eligible: isHumanVariantDrumPadTuneEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Allowed pad tuning semitones</dt><dd>-48 to 48</dd></div><div><dt>Allowed pad plus layer tuning semitones</dt><dd>-48 to 48</dd></div><div><dt>Original pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Proposed pad tuning semitones</dt><dd>{draft.tuneSemitones.trim() === '' ? 'Empty' : draft.tuneSemitones}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: tuneSemitonesField }) => <>
      <label>Variant Drum Rack pad tuning semitones<input ref={tuneSemitonesField} aria-label="Variant Drum Rack pad tuning semitones" type="text" inputMode="decimal" value={draft.tuneSemitones} disabled={busy} onChange={event => { const tuneSemitones = event.target.value; setDraft(previous => previous ? { ...previous, tuneSemitones } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack pad tuning edit input validity">Enter a finite tuning from -48 through 48 semitones and keep every pad plus layer tuning within that range.</small>}
    </>,
  },
  'edit-drum-pad-choke': { action: 'edit-drum-pad-choke', noun: 'choke group',
    help: 'Set choke group 0 through 16 for one existing recorded Drum Rack pad note. 0 or an unset group is off; groups 1–16 cut older voices on the same track when hit again. Hard cuts may click. Sources, gain, tuning, velocity layers, other pads, parameters and owner chains stay. Compare again after saving; Undo restores the original group.',
    reloadHelp: 'Reload refreshes the selected device and recorded MIDI note, keeping the entered group, including an invalid value. Review the new originals after Reload. Cancel to choose another note. Enter a different integer group from 0 through 16 before saving and compare again after editing.',
    field: 'chokeGroup', numeric: true, initial: pad => String(pad.chokeGroup ?? 0),
    original: pad => (pad.chokeGroup ?? 0),
    valid: (capture, value) => isHumanVariantDrumPadChokeValid(capture.device, capture.padNote, value),
    eligible: isHumanVariantDrumPadChokeEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Allowed pad choke group</dt><dd>0 to 16 (integer; 0 off)</dd></div><div><dt>Original pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Proposed pad choke group</dt><dd>{draft.chokeGroup.trim() === '' ? 'Empty' : draft.chokeGroup}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: chokeGroupField }) => <>
      <label>Variant Drum Rack pad choke group<input ref={chokeGroupField} aria-label="Variant Drum Rack pad choke group" type="text" inputMode="numeric" value={draft.chokeGroup} disabled={busy} onChange={event => { const chokeGroup = event.target.value; setDraft(previous => previous ? { ...previous, chokeGroup } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack pad choke group edit input validity">Enter an integer group from 0 through 16; 0 is off.</small>}
    </>,
  },
  'edit-drum-pad-gain': { action: 'edit-drum-pad-gain', noun: 'gain',
    help: 'Change gain from -48 to 12 dB for one existing recorded Drum Rack pad note. Its sources, tuning, choke group and velocity layers stay, along with every other pad, parameter and owner chain. Compare again after saving; Undo restores the original gain.',
    reloadHelp: 'Reload refreshes the selected device and recorded MIDI note, keeping the entered gain, including an invalid value. Review the new originals after Reload. Cancel to choose another note. Enter a different finite gain value from -48 through 12 dB before saving and compare again after editing.',
    field: 'gainDb', numeric: true, initial: pad => String(pad.gainDb ?? 0),
    original: pad => (pad.gainDb ?? 0),
    valid: (capture, value) => isHumanVariantDrumPadGainValid(capture.device, capture.padNote, value),
    eligible: isHumanVariantDrumPadGainEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Allowed pad gain dB</dt><dd>-48 to 12</dd></div><div><dt>Original pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div><div><dt>Proposed pad gain dB</dt><dd>{draft.gainDb.trim() === '' ? 'Empty' : draft.gainDb}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: gainDbField }) => <>
      <label>Variant Drum Rack pad gain dB<input ref={gainDbField} aria-label="Variant Drum Rack pad gain dB" type="text" inputMode="decimal" value={draft.gainDb} disabled={busy} onChange={event => { const gainDb = event.target.value; setDraft(previous => previous ? { ...previous, gainDb } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack pad gain edit input validity">Enter a finite number from -48 through 12 dB.</small>}
    </>,
  },
} satisfies Record<DrumPadDraftAction, DrumPadEditor>;

export const DRUM_LAYER_EDITORS = {
  'edit-drum-layer-tune': { action: 'edit-drum-layer-tune', noun: 'tuning',
    help: 'Change tuning from -48 to 48 semitones for one existing recorded Drum Rack pad note and velocity-layer position. Layer source, name, velocity band and gain, pad settings, peer layers/pads, parameters and owner chains stay. Compare again after saving; Undo restores the original tuning.',
    reloadHelp: 'Reload refreshes the selected device, recorded MIDI note and layer position, keeping the entered tuning, including an invalid value. Review the new originals after Reload. Cancel to choose another note or layer. Enter a different finite tuning value from -48 through 48 semitones, keeping pad plus every layer within ±48 before saving and compare again after editing.',
    field: 'tuneSemitones', numeric: true, initial: layer => String(layer.tuneSemitones ?? 0),
    original: layer => (layer.tuneSemitones ?? 0),
    valid: (capture, value) => isHumanVariantDrumLayerTuneValid(capture.device, capture.padNote, capture.layerIndex, value),
    eligible: isHumanVariantDrumLayerTuneEditEligible,
    scope: ({ draft, value: numeric }) => <>
      <div><dt>Layer name</dt><dd>{optionalText(draft.capture.layer.name)}</dd></div><div><dt>Layer velocity band</dt><dd>[{draft.capture.layer.lower}, {draft.capture.layer.upper}{draft.capture.layer.upper === 1 ? ']' : ')'}</dd></div>
      <div><dt>Saved layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
      <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Allowed velocity-layer tuning semitones</dt><dd>{Math.max(-48, -48 - (draft.capture.pad.tuneSemitones ?? 0))} to {Math.min(48, 48 - (draft.capture.pad.tuneSemitones ?? 0))}</dd></div><div><dt>Original velocity-layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div><div><dt>Proposed velocity-layer tuning semitones</dt><dd>{draft.tuneSemitones.trim() === '' ? 'Empty' : draft.tuneSemitones}</dd></div><div><dt>Pad plus proposed layer tuning semitones</dt><dd>{Number.isFinite(numeric) ? (draft.capture.pad.tuneSemitones ?? 0) + numeric : 'Enter valid tuning'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: tuneSemitonesField }) => <>
      <label>Variant Drum Rack velocity-layer tuning semitones<input ref={tuneSemitonesField} aria-label="Variant Drum Rack velocity-layer tuning semitones" type="text" inputMode="decimal" value={draft.tuneSemitones} disabled={busy} onChange={event => { const tuneSemitones = event.target.value; setDraft(previous => previous ? { ...previous, tuneSemitones } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack velocity-layer tuning edit input validity">Enter a finite number from -48 through 48 semitones, keeping pad plus every layer within ±48.</small>}
    </>,
  },
  'edit-drum-layer-gain': { action: 'edit-drum-layer-gain', noun: 'gain',
    help: 'Change gain from -48 to 12 dB for one existing recorded Drum Rack pad note and velocity-layer position. Layer source, name, velocity band and tuning, pad settings, peer layers/pads, parameters and owner chains stay. Compare again after saving; Undo restores the original gain.',
    reloadHelp: 'Reload refreshes the selected device, recorded MIDI note and layer position, keeping the entered gain, including an invalid value. Review the new originals after Reload. Cancel to choose another note or layer. Enter a different finite gain value from -48 through 12 dB before saving and compare again after editing.',
    field: 'gainDb', numeric: true, initial: layer => String(layer.gainDb ?? 0),
    original: layer => (layer.gainDb ?? 0),
    valid: (capture, value) => isHumanVariantDrumLayerGainValid(capture.device, capture.padNote, capture.layerIndex, value),
    eligible: isHumanVariantDrumLayerGainEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Layer name</dt><dd>{optionalText(draft.capture.layer.name)}</dd></div><div><dt>Layer velocity band</dt><dd>[{draft.capture.layer.lower}, {draft.capture.layer.upper}{draft.capture.layer.upper === 1 ? ']' : ')'}</dd></div>
      <div><dt>Saved layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
      <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Allowed velocity-layer gain dB</dt><dd>-48 to 12</dd></div><div><dt>Original velocity-layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Proposed velocity-layer gain dB</dt><dd>{draft.gainDb.trim() === '' ? 'Empty' : draft.gainDb}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: gainDbField }) => <>
      <label>Variant Drum Rack velocity-layer gain dB<input ref={gainDbField} aria-label="Variant Drum Rack velocity-layer gain dB" type="text" inputMode="decimal" value={draft.gainDb} disabled={busy} onChange={event => { const gainDb = event.target.value; setDraft(previous => previous ? { ...previous, gainDb } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack velocity-layer gain edit input validity">Enter a finite number from -48 through 12 dB.</small>}
    </>,
  },
  'edit-drum-layer-name': { action: 'edit-drum-layer-name', noun: 'name',
    help: 'Rename or clear one existing recorded Drum Rack velocity-layer name. Use at most 80 characters with some non-whitespace text, or leave it empty to clear it. Layer source, velocity band, gain and tuning, pad settings, peer layers/pads, parameters and owner chains stay. Compare again after saving; Undo restores the original name.',
    reloadHelp: 'Reload refreshes the selected device, recorded MIDI note and layer position, keeping the entered name, including invalid text. Review the new originals after Reload. Cancel to choose another note or layer. Enter a different name or clear the saved name before saving, then compare again.',
    field: 'name', initial: layer => layer.name ?? '',
    original: layer => (layer.name ?? ''),
    valid: (capture, value) => isHumanVariantDrumLayerNameValid(capture.device, capture.padNote, capture.layerIndex, value),
    eligible: isHumanVariantDrumLayerNameEditEligible,
    scope: ({ draft }) => <>
      <div><dt>Layer name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{optionalText(draft.capture.layer.name)}</dd></div><div><dt>Layer velocity band</dt><dd>[{draft.capture.layer.lower}, {draft.capture.layer.upper}{draft.capture.layer.upper === 1 ? ']' : ')'}</dd></div>
      <div><dt>Saved layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
      <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
      <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Saved layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div><div><dt>Original velocity-layer name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{optionalText(draft.capture.layer.name)}</dd></div><div><dt>Proposed velocity-layer name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.name === '' ? 'Clear name' : draft.name.trim() === '' ? 'Whitespace only' : draft.name}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: nameField }) => <>
      <label>Variant Drum Rack velocity-layer name<textarea ref={nameField} aria-label="Variant Drum Rack velocity-layer name" rows={2} value={draft.name} disabled={busy} onChange={event => { const name = event.target.value; setDraft(previous => previous ? { ...previous, name } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack velocity-layer name edit input validity">Enter a name of at most 80 characters with some non-whitespace text, or leave it empty to clear the saved name.</small>}
    </>,
  },
} satisfies Record<DrumLayerDraftAction, DrumLayerEditor>;
