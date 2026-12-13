// The recorded variant SFX deliverable properties edited with SfxDeliverableDraft, keyed by action. Each entry replaces
// one copied editor component: its wording follows from the noun unless listed, and its scope rows and input are the
// original markup. Reload keeps the typed value.
import { HumanVariantSfxDeliverableEndTickSchema, HumanVariantSfxDeliverableExportFormatSchema, HumanVariantSfxDeliverableGainRangeSchema, HumanVariantSfxDeliverableLoopEndSampleSchema, HumanVariantSfxDeliverableLoopStartSampleSchema, HumanVariantSfxDeliverableNameSchema, HumanVariantSfxDeliverableNamingTemplateSchema, HumanVariantSfxDeliverablePitchRangeSchema, HumanVariantSfxDeliverableSeamlessLoopSchema, HumanVariantSfxDeliverableSeedSchema, HumanVariantSfxDeliverableStartTickSchema, HumanVariantSfxDeliverableTagsInputSchema, HumanVariantSfxDeliverableTailSchema, HumanVariantSfxDeliverableTargetLufsSchema, HumanVariantSfxDeliverableTimingRangeSchema, HumanVariantSfxDeliverableVariantCountSchema, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { TagList, type SfxDeliverableEditor } from './SfxDeliverableDraft';
import { optional } from './variant-draft-values';
import type { SfxDeliverableDraftAction } from './variant-sfx-deliverable-drafts';

function customBoundsAvailable(row: HumanVariantSfxDeliverableOriginal | undefined) {
  return Boolean(row && Number.isSafeInteger(row.loopStartSample) && Number.isSafeInteger(row.loopEndSample) && row.loopStartSample !== undefined && row.loopEndSample !== undefined && row.loopStartSample < row.loopEndSample);
}

export const SFX_DELIVERABLE_EDITORS = {
  'edit-sfx-deliverable-name': { action: 'edit-sfx-deliverable-name', noun: 'name',
    wording: { summary: 'Rename variant SFX deliverable',
      choice: 'Compared variant SFX deliverable for renaming',
      unconfirmed: 'Variant SFX deliverable rename was not confirmed. Compare again before drafting another proposal.',
      changedMessage: 'The compared SFX deliverable originals or comparison changed. Reload the originals before renaming this deliverable.',
      stale: 'Compare this active variant again and reload its complete SFX deliverable originals before renaming it.',
      unavailableMessage: 'This comparison cannot recapture the complete SFX deliverable originals. Compare again before renaming this deliverable.' },
    help: 'Rename one existing recorded SFX deliverable. Leading and trailing whitespace is removed; use 1 to 500 characters after trimming. Review the normalized name before saving. Compare again after saving; Undo restores the original name.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered name, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'name', initial: deliverable => deliverable.name,
    schema: () => HumanVariantSfxDeliverableNameSchema,
    original: deliverable => deliverable.name,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div>
      <div><dt>Proposed normalized name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{proposed?.success ? proposed.data : draft.name.trim() === '' ? 'Empty after trimming' : 'Name exceeds 500 characters after trimming'}</dd></div>
      <div><dt>Normalized name length</dt><dd>{draft.name.trim().length}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: nameField }) => <>
      <label>Variant SFX deliverable name<textarea ref={nameField} aria-label="Variant SFX deliverable name" rows={2} value={draft.name} disabled={busy} onChange={event => { const name = event.target.value; setDraft(previous => previous ? { ...previous, name } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable name edit input validity">Enter 1 to 500 characters after trimming leading and trailing whitespace.</small>}
    </>,
  },
  'edit-sfx-deliverable-start-tick': { action: 'edit-sfx-deliverable-start-tick', noun: 'Start tick',
    help: 'Change the Start tick of one existing recorded SFX deliverable. Use a whole tick from 0 through 9007199254740990, below the recorded End tick. Review the proposed Start tick before saving. Compare again after saving; Undo restores the original Start tick.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered Start tick, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'startTick', initial: deliverable => String(deliverable.startTick), numeric: true,
    schema: bound => HumanVariantSfxDeliverableStartTickSchema.max(bound!),
    bound: deliverable => Math.min(Number.MAX_SAFE_INTEGER - 1, deliverable.endTick - 1),
    original: deliverable => deliverable.startTick,
    scope: ({ draft, proposed, bound: maximumStartTick }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original Start tick</dt><dd>{draft.capture.deliverable.startTick}</dd></div>
      <div><dt>Captured End tick</dt><dd>{draft.capture.deliverable.endTick}</dd></div><div><dt>Maximum Start tick</dt><dd>{maximumStartTick}</dd></div>
      <div><dt>Proposed Start tick</dt><dd>{proposed?.success ? proposed.data : 'Invalid Start tick'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, bound: maximumStartTick, field: startTickField }) => <>
      <label>Variant SFX deliverable Start tick<input ref={startTickField} aria-label="Variant SFX deliverable Start tick" type="text" inputMode="numeric" value={draft.startTick} disabled={busy} onChange={event => { const startTick = event.target.value; setDraft(previous => previous ? { ...previous, startTick } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable Start tick edit input validity">Enter a whole tick from 0 to {maximumStartTick}, below the captured End tick.</small>}
    </>,
  },
  'edit-sfx-deliverable-end-tick': { action: 'edit-sfx-deliverable-end-tick', noun: 'End tick',
    help: 'Change the End tick of one existing recorded SFX deliverable. Use a whole tick after the recorded Start tick, up to 9007199254740991. Review the proposed End tick before saving. Compare again after saving; Undo restores the original End tick.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered End tick, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'endTick', initial: deliverable => String(deliverable.endTick), numeric: true,
    schema: bound => HumanVariantSfxDeliverableEndTickSchema.min(bound!),
    bound: deliverable => deliverable.startTick + 1,
    original: deliverable => deliverable.endTick,
    scope: ({ draft, proposed, bound: minimumEndTick }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original End tick</dt><dd>{draft.capture.deliverable.endTick}</dd></div>
      <div><dt>Captured Start tick</dt><dd>{draft.capture.deliverable.startTick}</dd></div><div><dt>Minimum End tick</dt><dd>{minimumEndTick}</dd></div>
      <div><dt>Proposed End tick</dt><dd>{proposed?.success ? proposed.data : 'Invalid End tick'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, bound: minimumEndTick, field: endTickField }) => <>
      <label>Variant SFX deliverable End tick<input ref={endTickField} aria-label="Variant SFX deliverable End tick" type="text" inputMode="numeric" value={draft.endTick} disabled={busy} onChange={event => { const endTick = event.target.value; setDraft(previous => previous ? { ...previous, endTick } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable End tick edit input validity">Enter a whole tick from {minimumEndTick} to 9007199254740991, after the captured Start tick.</small>}
    </>,
  },
  'edit-sfx-deliverable-variant-count': { action: 'edit-sfx-deliverable-variant-count', noun: 'variation count',
    wording: { unconfirmed: 'Variant SFX deliverable variation-count edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the variation count of one existing recorded SFX deliverable. Use a whole number from 1 to 1000. Review the proposed count before saving. Compare again after saving; Undo restores the original count.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered count, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'variantCount', initial: deliverable => String(deliverable.variantCount), numeric: true,
    schema: () => HumanVariantSfxDeliverableVariantCountSchema,
    original: deliverable => deliverable.variantCount,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original variation count</dt><dd>{draft.capture.deliverable.variantCount}</dd></div>
      <div><dt>Proposed variation count</dt><dd>{proposed?.success ? proposed.data : 'Invalid count'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: countField }) => <>
      <label>Variant SFX deliverable variation count<input ref={countField} aria-label="Variant SFX deliverable variation count" type="text" inputMode="numeric" value={draft.variantCount} disabled={busy} onChange={event => { const variantCount = event.target.value; setDraft(previous => previous ? { ...previous, variantCount } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable variation count edit input validity">Enter a whole number from 1 to 1000.</small>}
    </>,
  },
  'edit-sfx-deliverable-seamless-loop': { action: 'edit-sfx-deliverable-seamless-loop', noun: 'Seamless loop',
    help: 'Change the Seamless loop setting of one existing recorded SFX deliverable. Review the proposed On or Off setting before saving. Stored Tail and custom loop points stay unchanged. Compare again after saving; Undo restores the original setting.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the proposed Seamless loop setting. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'seamlessLoop', initial: deliverable => deliverable.seamlessLoop,
    schema: () => HumanVariantSfxDeliverableSeamlessLoopSchema,
    original: deliverable => deliverable.seamlessLoop,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original Seamless loop</dt><dd>{draft.capture.deliverable.seamlessLoop ? 'On' : 'Off'}</dd></div>
      <div><dt>Proposed Seamless loop</dt><dd>{proposed?.success ? proposed.data ? 'On' : 'Off' : 'Invalid Seamless loop'}</dd></div>
    </>,
    input: ({ draft, busy, setDraft, setMessage, field: seamlessLoopField }) => <>
      <label>Variant SFX deliverable Seamless loop<input ref={seamlessLoopField} aria-label="Variant SFX deliverable Seamless loop" type="checkbox" style={{ width: 'auto', justifySelf: 'start', padding: 0 }} checked={draft.seamlessLoop} disabled={busy} onChange={event => { const seamlessLoop = event.target.checked; setDraft(previous => previous ? { ...previous, seamlessLoop } : previous); setMessage(''); }} /></label>
    </>,
  },
  'edit-sfx-deliverable-loop-start-sample': { action: 'edit-sfx-deliverable-loop-start-sample', noun: 'Loop start frame',
    help: 'Change the Loop start frame of one existing recorded SFX deliverable. Use a whole frame from 0 through 9007199254740990, below the recorded Loop end frame. Both custom loop bounds must be set. Bounds can be edited with Seamless loop On or Off. Review the proposed Loop start frame before saving. Compare again after saving; Undo restores the original Loop start frame.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered Loop start frame, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'loopStartSample', initial: deliverable => String(deliverable.loopStartSample ?? ''), numeric: true,
    schema: bound => HumanVariantSfxDeliverableLoopStartSampleSchema.max(bound!),
    bound: deliverable => deliverable.loopEndSample! - 1,
    parsable: customBoundsAvailable,
    original: deliverable => deliverable.loopStartSample,
    blocked: deliverable => !customBoundsAvailable(deliverable),
    blockedStatus: <small role="status" aria-label="SFX deliverable Loop start frame edit custom bounds availability">Loop start frame editing requires complete custom loop bounds with Start before End. Reload to review current bounds or Cancel to choose another deliverable.</small>,
    scope: ({ draft, proposed, bounded: capturedBounds, bound: maximumLoopStartSample }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original Loop start frame</dt><dd>{optional(draft.capture.deliverable.loopStartSample)}</dd></div>
      <div><dt>Captured Loop end frame</dt><dd>{optional(draft.capture.deliverable.loopEndSample)}</dd></div><div><dt>Maximum Loop start frame</dt><dd>{capturedBounds ? maximumLoopStartSample : 'Unavailable'}</dd></div>
      <div><dt>Proposed Loop start frame</dt><dd>{proposed?.success ? proposed.data : capturedBounds ? 'Invalid Loop start frame' : 'Unavailable'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, blocked: boundsUnavailable, bound: maximumLoopStartSample, field: loopStartSampleField }) => <>
      <label>Variant SFX deliverable Loop start frame<input ref={loopStartSampleField} aria-label="Variant SFX deliverable Loop start frame" type="text" inputMode="numeric" value={draft.loopStartSample} disabled={busy || boundsUnavailable} onChange={event => { const loopStartSample = event.target.value; setDraft(previous => previous ? { ...previous, loopStartSample } : previous); setMessage(''); }} /></label>
      {!boundsUnavailable && !validValue && <small role="status" aria-label="SFX deliverable Loop start frame edit input validity">Enter a whole frame from 0 to {maximumLoopStartSample}, below the captured Loop end frame.</small>}
    </>,
  },
  'edit-sfx-deliverable-loop-end-sample': { action: 'edit-sfx-deliverable-loop-end-sample', noun: 'Loop end frame',
    help: 'Change the Loop end frame of one existing recorded SFX deliverable. Use a whole frame from 1 through 9007199254740991, after the recorded Loop start frame. Both custom loop bounds must be set. Bounds can be edited with Seamless loop On or Off. Review the proposed Loop end frame before saving. Compare again after saving; Undo restores the original Loop end frame.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered Loop end frame, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'loopEndSample', initial: deliverable => String(deliverable.loopEndSample ?? ''), numeric: true,
    schema: bound => HumanVariantSfxDeliverableLoopEndSampleSchema.min(bound!),
    bound: deliverable => deliverable.loopStartSample! + 1,
    parsable: customBoundsAvailable,
    original: deliverable => deliverable.loopEndSample,
    blocked: deliverable => !customBoundsAvailable(deliverable),
    blockedStatus: <small role="status" aria-label="SFX deliverable Loop end frame edit custom bounds availability">Loop end frame editing requires complete custom loop bounds with Start before End. Reload to review current bounds or Cancel to choose another deliverable.</small>,
    scope: ({ draft, proposed, bounded: capturedBounds, bound: minimumLoopEndSample }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original Loop end frame</dt><dd>{optional(draft.capture.deliverable.loopEndSample)}</dd></div>
      <div><dt>Captured Loop start frame</dt><dd>{optional(draft.capture.deliverable.loopStartSample)}</dd></div><div><dt>Minimum Loop end frame</dt><dd>{capturedBounds ? minimumLoopEndSample : 'Unavailable'}</dd></div>
      <div><dt>Proposed Loop end frame</dt><dd>{proposed?.success ? proposed.data : capturedBounds ? 'Invalid Loop end frame' : 'Unavailable'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, blocked: boundsUnavailable, bound: minimumLoopEndSample, field: loopEndSampleField }) => <>
      <label>Variant SFX deliverable Loop end frame<input ref={loopEndSampleField} aria-label="Variant SFX deliverable Loop end frame" type="text" inputMode="numeric" value={draft.loopEndSample} disabled={busy || boundsUnavailable} onChange={event => { const loopEndSample = event.target.value; setDraft(previous => previous ? { ...previous, loopEndSample } : previous); setMessage(''); }} /></label>
      {!boundsUnavailable && !validValue && <small role="status" aria-label="SFX deliverable Loop end frame edit input validity">Enter a whole frame from {minimumLoopEndSample} to 9007199254740991, after the captured Loop start frame.</small>}
    </>,
  },
  'edit-sfx-deliverable-tail': { action: 'edit-sfx-deliverable-tail', noun: 'tail',
    help: 'Change the tail of one existing recorded SFX deliverable. Use an integer from 0 to 60000 milliseconds. Review the proposed tail before saving. Compare again after saving; Undo restores the original tail.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered tail, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'tailMilliseconds', initial: deliverable => String(deliverable.tailMilliseconds), numeric: true,
    schema: () => HumanVariantSfxDeliverableTailSchema,
    original: deliverable => deliverable.tailMilliseconds,
    blocked: deliverable => deliverable.seamlessLoop,
    blockedStatus: <small role="status" aria-label="SFX deliverable tail edit loop availability">Tail editing is unavailable for a seamless-loop deliverable. Reload to review current originals or Cancel to choose another deliverable.</small>,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original tail (milliseconds)</dt><dd>{draft.capture.deliverable.tailMilliseconds}</dd></div>
      <div><dt>Proposed tail (milliseconds)</dt><dd>{proposed?.success ? proposed.data : 'Invalid tail'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, blocked: looped, field: tailField }) => <>
      <label>Variant SFX deliverable tail (milliseconds)<input ref={tailField} aria-label="Variant SFX deliverable tail (milliseconds)" type="text" inputMode="numeric" value={draft.tailMilliseconds} disabled={busy || looped} onChange={event => { const tailMilliseconds = event.target.value; setDraft(previous => previous ? { ...previous, tailMilliseconds } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable tail edit input validity">Enter an integer from 0 to 60000 milliseconds.</small>}
    </>,
  },
  'edit-sfx-deliverable-target-lufs': { action: 'edit-sfx-deliverable-target-lufs', noun: 'target loudness',
    wording: { unconfirmed: 'Variant SFX deliverable target-loudness edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the target loudness of one existing recorded SFX deliverable. Use a finite number from -36 to -5 LUFS. Review the proposed loudness before saving. Compare again after saving; Undo restores the original loudness.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered loudness, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'targetLufs', initial: deliverable => String(deliverable.targetLufs), numeric: true,
    schema: () => HumanVariantSfxDeliverableTargetLufsSchema,
    original: deliverable => deliverable.targetLufs,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original target loudness</dt><dd>{draft.capture.deliverable.targetLufs}</dd></div>
      <div><dt>Proposed target loudness</dt><dd>{proposed?.success ? proposed.data : 'Invalid target loudness'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: lufsField }) => <>
      <label>Variant SFX deliverable target loudness<input ref={lufsField} aria-label="Variant SFX deliverable target loudness" type="text" inputMode="decimal" value={draft.targetLufs} disabled={busy} onChange={event => { const targetLufs = event.target.value; setDraft(previous => previous ? { ...previous, targetLufs } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable target loudness edit input validity">Enter a finite number from -36 to -5 LUFS.</small>}
    </>,
  },
  'edit-sfx-deliverable-seed': { action: 'edit-sfx-deliverable-seed', noun: 'seed',
    help: 'Change the seed of one existing recorded SFX deliverable. Use a signed safe integer from −9007199254740991 to 9007199254740991. Review the proposed seed before saving. Compare again after saving; Undo restores the original seed.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered seed, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'seed', initial: deliverable => String(deliverable.variation.seed), numeric: true,
    schema: () => HumanVariantSfxDeliverableSeedSchema,
    original: deliverable => deliverable.variation.seed,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original seed</dt><dd>{draft.capture.deliverable.variation.seed}</dd></div>
      <div><dt>Proposed seed</dt><dd>{proposed?.success ? proposed.data : 'Invalid seed'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: seedField }) => <>
      <label>Variant SFX deliverable seed<input ref={seedField} aria-label="Variant SFX deliverable seed" type="text" inputMode="numeric" value={draft.seed} disabled={busy} onChange={event => { const seed = event.target.value; setDraft(previous => previous ? { ...previous, seed } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable seed edit input validity">Enter a signed safe integer from −9007199254740991 to 9007199254740991.</small>}
    </>,
  },
  'edit-sfx-deliverable-pitch-range': { action: 'edit-sfx-deliverable-pitch-range', noun: 'pitch range',
    wording: { unconfirmed: 'Variant SFX deliverable pitch-range edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the pitch range of one existing recorded SFX deliverable. Use a finite number from 0 to 24 semitones. Review the proposed pitch range before saving. Compare again after saving; Undo restores the original pitch range.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered pitch range, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'pitchRangeSemitones', initial: deliverable => String(deliverable.variation.pitchRangeSemitones), numeric: true,
    schema: () => HumanVariantSfxDeliverablePitchRangeSchema,
    original: deliverable => deliverable.variation.pitchRangeSemitones,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original pitch range (semitones)</dt><dd>{draft.capture.deliverable.variation.pitchRangeSemitones}</dd></div>
      <div><dt>Proposed pitch range (semitones)</dt><dd>{proposed?.success ? proposed.data : 'Invalid pitch range'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: pitchField }) => <>
      <label>Variant SFX deliverable pitch range (semitones)<input ref={pitchField} aria-label="Variant SFX deliverable pitch range (semitones)" type="text" inputMode="decimal" value={draft.pitchRangeSemitones} disabled={busy} onChange={event => { const pitchRangeSemitones = event.target.value; setDraft(previous => previous ? { ...previous, pitchRangeSemitones } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable pitch range edit input validity">Enter a finite number from 0 to 24 semitones.</small>}
    </>,
  },
  'edit-sfx-deliverable-gain-range': { action: 'edit-sfx-deliverable-gain-range', noun: 'gain range',
    wording: { unconfirmed: 'Variant SFX deliverable gain-range edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the gain range of one existing recorded SFX deliverable. Use a finite number from 0 to 24 dB. Gain variation is applied before loudness normalization. Review the proposed gain range before saving. Compare again after saving; Undo restores the original gain range.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered gain range, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'gainRangeDb', initial: deliverable => String(deliverable.variation.gainRangeDb), numeric: true,
    schema: () => HumanVariantSfxDeliverableGainRangeSchema,
    original: deliverable => deliverable.variation.gainRangeDb,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original gain range (dB)</dt><dd>{draft.capture.deliverable.variation.gainRangeDb}</dd></div>
      <div><dt>Proposed gain range (dB)</dt><dd>{proposed?.success ? proposed.data : 'Invalid gain range'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: gainField }) => <>
      <label>Variant SFX deliverable gain range (dB)<input ref={gainField} aria-label="Variant SFX deliverable gain range (dB)" type="text" inputMode="decimal" value={draft.gainRangeDb} disabled={busy} onChange={event => { const gainRangeDb = event.target.value; setDraft(previous => previous ? { ...previous, gainRangeDb } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable gain range edit input validity">Enter a finite number from 0 to 24 dB.</small>}
    </>,
  },
  'edit-sfx-deliverable-timing-range': { action: 'edit-sfx-deliverable-timing-range', noun: 'timing range',
    wording: { unconfirmed: 'Variant SFX deliverable timing-range edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the timing range of one existing recorded SFX deliverable. Use a finite number from 0 to 5000 milliseconds. Review the proposed timing range before saving. Compare again after saving; Undo restores the original timing range.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered timing range, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'timingRangeMilliseconds', initial: deliverable => String(deliverable.variation.timingRangeMilliseconds), numeric: true,
    schema: () => HumanVariantSfxDeliverableTimingRangeSchema,
    original: deliverable => deliverable.variation.timingRangeMilliseconds,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original timing range (milliseconds)</dt><dd>{draft.capture.deliverable.variation.timingRangeMilliseconds}</dd></div>
      <div><dt>Proposed timing range (milliseconds)</dt><dd>{proposed?.success ? proposed.data : 'Invalid timing range'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: timingField }) => <>
      <label>Variant SFX deliverable timing range (milliseconds)<input ref={timingField} aria-label="Variant SFX deliverable timing range (milliseconds)" type="text" inputMode="decimal" value={draft.timingRangeMilliseconds} disabled={busy} onChange={event => { const timingRangeMilliseconds = event.target.value; setDraft(previous => previous ? { ...previous, timingRangeMilliseconds } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable timing range edit input validity">Enter a finite number from 0 to 5000 milliseconds.</small>}
    </>,
  },
  'edit-sfx-deliverable-naming-template': { action: 'edit-sfx-deliverable-naming-template', noun: 'naming template',
    wording: { unconfirmed: 'Variant SFX deliverable naming-template edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Change the naming template of one existing recorded SFX deliverable. Leading and trailing whitespace is removed; use 1 to 500 characters after trimming. Review the normalized template before saving. Compare again after saving; Undo restores the original template.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered template, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'namingTemplate', initial: deliverable => deliverable.namingTemplate,
    schema: () => HumanVariantSfxDeliverableNamingTemplateSchema,
    original: deliverable => deliverable.namingTemplate,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original naming template</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.namingTemplate}</dd></div>
      <div><dt>Proposed normalized template</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{proposed?.success ? proposed.data : draft.namingTemplate.trim() === '' ? 'Empty after trimming' : 'Template exceeds 500 characters after trimming'}</dd></div>
      <div><dt>Normalized template length</dt><dd>{draft.namingTemplate.trim().length}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: templateField }) => <>
      <label>Variant SFX deliverable naming template<textarea ref={templateField} aria-label="Variant SFX deliverable naming template" rows={2} value={draft.namingTemplate} disabled={busy} onChange={event => { const namingTemplate = event.target.value; setDraft(previous => previous ? { ...previous, namingTemplate } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable naming template edit input validity">Enter 1 to 500 characters after trimming leading and trailing whitespace.</small>}
    </>,
  },
  'edit-sfx-deliverable-export-format': { action: 'edit-sfx-deliverable-export-format', noun: 'export format',
    wording: { unconfirmed: 'Variant SFX deliverable export-format edit was not confirmed. Compare again before drafting another proposal.' },
    help: 'Choose WAV for one recorded SFX deliverable. Review the proposed format before saving. Compare again after saving; Undo restores the original format.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping your format choice. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'exportFormat', initial: () => '',
    schema: () => HumanVariantSfxDeliverableExportFormatSchema,
    original: deliverable => deliverable.exportFormat,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original export format</dt><dd>{draft.capture.deliverable.exportFormat}</dd></div>
      <div><dt>Proposed export format</dt><dd>{proposed?.success ? proposed.data : draft.exportFormat === '' ? 'No format chosen' : 'Unsupported format'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, unchanged, setDraft, setMessage, field: formatField }) => <>
      <label>Variant SFX deliverable export format<select ref={formatField} aria-label="Variant SFX deliverable export format" value={draft.exportFormat} disabled={busy} onChange={event => { const exportFormat = event.target.value; setDraft(previous => previous ? { ...previous, exportFormat } : previous); setMessage(''); }}>
      <option value="">Choose an export format.</option><option value="wav">WAV</option>
      </select></label>
      {!validValue && <small role="status" aria-label="SFX deliverable export format edit input validity">Choose WAV.</small>}
      {unchanged && <small role="status" aria-label="SFX deliverable export format edit unchanged">This deliverable already uses WAV.</small>}
    </>,
  },
  'edit-sfx-deliverable-tags': { action: 'edit-sfx-deliverable-tags', noun: 'tags',
    help: 'Change the tags of one existing recorded SFX deliverable. Separate tags with commas. Spaces around tags and empty entries are removed. Use at most 100 tags, each at most 100 characters. Order and repeated tags are kept. Leave empty to clear all tags. Review the normalized tags before saving. Compare again after saving; Undo restores the original tags.',
    reloadHelp: 'Reload refreshes the selected deliverable and all recorded originals, keeping the entered tags, including invalid text. Review the new originals after Reload. Cancel to choose another deliverable.',
    field: 'tags', initial: deliverable => deliverable.tags.join(', '),
    schema: () => HumanVariantSfxDeliverableTagsInputSchema,
    original: deliverable => deliverable.tags, json: true,
    scope: ({ draft, proposed }) => <>
      <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original tags</dt><dd><TagList tags={draft.capture.deliverable.tags} label="Original SFX deliverable tags" /></dd></div>
      <div><dt>Proposed tags</dt><dd>{proposed?.success ? <TagList tags={proposed.data} label="Proposed SFX deliverable tags" /> : 'Invalid tags'}</dd></div>
    </>,
    input: ({ draft, busy, validValue, setDraft, setMessage, field: tagsField }) => <>
      <label>Variant SFX deliverable tags<textarea ref={tagsField} aria-label="Variant SFX deliverable tags" rows={2} value={draft.tags} disabled={busy} onChange={event => { const tags = event.target.value; setDraft(previous => previous ? { ...previous, tags } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="SFX deliverable tags edit input validity">Use at most 100 comma-separated tags, each at most 100 characters.</small>}
    </>,
  },
} satisfies Record<SfxDeliverableDraftAction, SfxDeliverableEditor>;
