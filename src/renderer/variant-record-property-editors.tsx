// The compared section and marker properties edited with ListPropertyDraft, keyed by action. Each entry replaces one
// copied editor component. Reload starts these drafts again from the reloaded original.
import type { ListPropertyEditor } from './ListPropertyDraft';
import { variantTempoDraftTick } from './variant-dialog-model';
import { MARKER_KIND_LABELS, sectionEnergy } from './variant-draft-values';

/** Section start and end: both plain whole ticks, the end after the start. */
const sectionRange: ListPropertyEditor['value'] = {
  kind: 'pair', selects: true,
  initial: row => ({ startTick: String(row.startTick), endTick: String(row.endTick) }),
  parse: draft => {
    const startTick = /^\d+$/.test(draft.startTick) ? variantTempoDraftTick(draft.startTick) : undefined;
    const endTick = /^\d+$/.test(draft.endTick) ? variantTempoDraftTick(draft.endTick) : undefined;
    return startTick !== undefined && endTick !== undefined && endTick > startTick ? { startTick, endTick } : undefined;
  },
  unchanged: (range, row) => range.startTick === row.startTick && range.endTick === row.endTick,
  input: ({ field, draft, busy, set }) => <>
    <div className="variants-settings-fields" role="group" aria-label="Variant section start and end draft fields">
      <label>Section start (ticks)<input ref={field} type="text" inputMode="numeric" aria-label="Variant section start draft ticks" value={draft.startTick} disabled={busy} onChange={event => set({ ...draft, startTick: event.target.value })} /></label>
      <label>Section end (ticks)<input type="text" inputMode="numeric" aria-label="Variant section end draft ticks" value={draft.endTick} disabled={busy} onChange={event => set({ ...draft, endTick: event.target.value })} /></label>
    </div>
    <small>Enter both values as whole ticks. The end must follow the start.</small>
  </>,
};

const MARKER_KINDS = ['marker', 'region', 'cue'] as const;
/** Marker type and color: a known type and a color of at most 40 characters. */
const markerStyle: ListPropertyEditor['value'] = {
  kind: 'pair', selects: false,
  initial: row => ({ kind: row.kind, color: row.color }),
  parse: draft => (MARKER_KINDS as readonly string[]).includes(draft.kind) && draft.color.length <= 40 ? { kind: draft.kind, color: draft.color } : undefined,
  unchanged: (style, row) => style.kind === row.kind && style.color === row.color,
  input: ({ field, draft, busy, set }) => <div className="variants-settings-fields" role="group" aria-label="Variant marker type and color draft fields">
    <label>Marker type<select ref={field} aria-label="Variant marker type draft choice" value={draft.kind} disabled={busy} onChange={event => set({ ...draft, kind: event.target.value })}>
      {MARKER_KINDS.map(kind => <option key={kind} value={kind}>{MARKER_KIND_LABELS[kind]}</option>)}
    </select></label>
    <label>Marker color (empty clears)<textarea aria-label="Variant marker color draft text" maxLength={40} value={draft.color} disabled={busy} onChange={event => set({ ...draft, color: event.target.value })} />
      <small aria-label="Variant marker color draft character count">{draft.color.length} / 40</small>
    </label>
  </div>,
};

/** Marker start and end: whole ticks; an empty end removes it, otherwise it follows the start. */
const markerRange: ListPropertyEditor['value'] = {
  kind: 'pair', selects: true,
  initial: row => ({ tick: String(row.tick), endTick: row.endTick === undefined ? '' : String(row.endTick) }),
  parse: draft => {
    const tick = variantTempoDraftTick(draft.tick), endTick = draft.endTick.trim() === '' ? null : variantTempoDraftTick(draft.endTick);
    return tick !== undefined && endTick !== undefined && (endTick === null || endTick > tick) ? { tick, endTick } : undefined;
  },
  unchanged: (range, row) => range.tick === row.tick && range.endTick === (row.endTick ?? null),
  input: ({ field, draft, busy, set }) => <>
    <div className="variants-settings-fields" role="group" aria-label="Variant marker start and end draft fields">
      <label>Marker start (ticks)<input ref={field} type="text" inputMode="numeric" aria-label="Variant marker start draft ticks" value={draft.tick} disabled={busy} onChange={event => set({ ...draft, tick: event.target.value })} /></label>
      <label>Marker end (empty clears)<input type="text" inputMode="numeric" aria-label="Variant marker end draft ticks" value={draft.endTick} disabled={busy} onChange={event => set({ ...draft, endTick: event.target.value })} /></label>
    </div>
    <small>Use whole ticks. Leave the end empty to remove it; otherwise the end must follow the start.</small>
  </>,
};

export const RECORD_PROPERTY_EDITORS = {
  'edit-section-name': { action: 'edit-section-name', noun: 'section name', reload: 'replace',
    help: 'Rename this section in the variant proposal. Undo restores the prior proposal.',
    choice: 'Compared variant section to rename', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.',
    reloadHelp: 'Reload replaces the captured section values and your name draft together. Cancel to choose another section. Compare again after saving.',
    value: { kind: 'text', rule: 'name', label: 'Variant section name' } },
  'edit-section-color': { action: 'edit-section-color', noun: 'section color', reload: 'replace',
    help: 'Edit this section color in the variant proposal. Empty clears the color. Undo restores the prior proposal.',
    choice: 'Compared variant section to recolor', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.',
    reloadHelp: 'Reload replaces the captured section values and your color draft together. Cancel to choose another section. Compare again after saving.',
    value: { kind: 'text', rule: 'color', label: 'Variant section color' } },
  'edit-section-prompt': { action: 'edit-section-prompt', noun: 'section prompt', reload: 'replace',
    help: 'Edit this section prompt in the variant proposal. Empty saves an empty prompt. Undo restores the prior proposal.',
    choice: 'Compared variant section to edit prompt', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.',
    reloadHelp: 'Reload replaces the captured section values and your prompt draft together. Cancel to choose another section. Compare again after saving.',
    value: { kind: 'text', rule: 'prompt', label: 'Variant section prompt' } },
  'edit-section-energy': { action: 'edit-section-energy', noun: 'section energy', reload: 'replace',
    help: 'Edit this section energy in the variant proposal. Enter a number from 0 to 1. Undo restores the prior proposal.',
    choice: 'Compared variant section to set energy', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.',
    reloadHelp: 'Reload replaces the captured section values and your energy draft together. Cancel to choose another section. Compare again after saving.',
    value: { kind: 'number', label: 'Variant section energy', aria: 'Variant section energy draft number', inputMode: 'decimal', help: 'Use a number from 0 to 1. A blank draft keeps Save unavailable.',
      parse: sectionEnergy, display: String, initial: value => value === undefined ? '' : String(value) } },
  'edit-section-range': { action: 'edit-section-range', noun: 'section start and end', reload: 'replace',
    help: 'Edit this section start and end in the variant proposal. Undo restores the prior proposal.',
    choice: 'Compared variant section to move', noChoices: 'Compared variant has no sections.', incomplete: 'Compare to obtain complete variant sections.',
    reloadHelp: 'Reload replaces the captured section values and both draft fields together. Cancel to choose another section. Compare again after saving.',
    value: sectionRange },
  'edit-marker-name': { action: 'edit-marker-name', noun: 'marker name', reload: 'replace',
    help: 'Main markers stay. Marker position, range, type, color and other markers stay. Undo restores the prior proposal.',
    choice: 'Compared variant marker to rename', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.',
    reloadHelp: 'Reload replaces the captured marker values and your name draft together. Cancel to choose another marker. Compare again after saving.',
    value: { kind: 'text', rule: 'name', label: 'Variant marker name' } },
  'edit-marker-style': { action: 'edit-marker-style', noun: 'marker type and color', reload: 'replace',
    help: 'Main markers stay. Marker name, position, range and other markers stay. Undo restores the prior proposal.',
    choice: 'Compared variant marker to restyle', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.',
    reloadHelp: 'Reload replaces captured marker values and both draft fields together. Cancel to choose another marker. Compare again after saving.',
    value: markerStyle },
  'edit-marker-range': { action: 'edit-marker-range', noun: 'marker start and end', reload: 'replace',
    help: 'Main markers stay. Marker name, type, color and other markers stay. Undo restores the prior proposal.',
    choice: 'Compared variant marker to move', noChoices: 'Compared variant has no markers.', incomplete: 'Compare to obtain complete variant markers.',
    reloadHelp: 'Reload replaces captured marker values and both draft fields together. Cancel to choose another marker. Compare again after saving.',
    value: markerRange },
} satisfies Record<string, ListPropertyEditor>;
