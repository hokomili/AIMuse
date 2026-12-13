import { useState } from 'react';
import type { ProjectSettings } from '@aimuse/core';
import type { RetainedVariantInspection } from '../common/retained-variant-inspection';
import { HUMAN_VARIANT_ORDER_FIELDS } from '../common/human-variant-orders';
import { VariantOrderDetail } from './VariantOrderDetail';
import { VariantTrackDetail } from './VariantTrackDetail';
import { VariantClipDetail } from './VariantClipDetail';
import { VariantTakeLaneDetail } from './VariantTakeLaneDetail';
import { VariantCompSegmentDetail } from './VariantCompSegmentDetail';
import { VariantDeviceDetail } from './VariantDeviceDetail';
import { VariantRoutingDetail } from './VariantRoutingDetail';
import { VariantAutomationDetail } from './VariantAutomationDetail';
import { VariantSfxDetail } from './VariantSfxDetail';
import { VariantMarkerDetail } from './VariantMarkerDetail';
import { VariantSectionDetail } from './VariantSectionDetail';
import { VariantTimingDetail } from './VariantTimingDetail';

export const RETAINED_INSPECTION_COLLECTIONS = [
  ['tempoEvents', 'Tempo events'], ['timeSignatureEvents', 'Meter events'], ['markers', 'Markers'], ['sections', 'Sections'],
  ['tracks', 'Tracks'], ['clips', 'Clips'], ['takeLanes', 'Take lanes'], ['compSegments', 'Comp segments'], ['devices', 'Devices'],
  ['sends', 'Sends'], ['sidechains', 'Sidechains'], ['automationLanes', 'Automation lanes'], ['sfxDeliverables', 'SFX deliverables'],
] as const;
const settingsFields = [
  ['sampleRate', 'Sample rate'], ['channelLayout', 'Channel layout'], ['ppq', 'Timing resolution'], ['recordBitDepth', 'Recording bit depth'],
  ['countInBars', 'Count-in'], ['metronomeEnabled', 'Metronome'], ['defaultCrossfadeTicks', 'Default crossfade'], ['masterLufsTarget', 'Master loudness target'],
] as const;
function settingValue(settings: ProjectSettings, field: typeof settingsFields[number][0]): string {
  switch (field) {
    case 'sampleRate': return settings.sampleRate + ' Hz';
    case 'channelLayout': return settings.channelLayout === 'mono' ? 'Mono' : 'Stereo';
    case 'ppq': return settings.ppq + ' ticks/quarter';
    case 'recordBitDepth': return settings.recordBitDepth + ' bit';
    case 'countInBars': return settings.countInBars + ' bars';
    case 'metronomeEnabled': return settings.metronomeEnabled ? 'On' : 'Off';
    case 'defaultCrossfadeTicks': return settings.defaultCrossfadeTicks + ' ticks';
    case 'masterLufsTarget': return settings.masterLufsTarget + ' LUFS';
  }
}
const sideName = (side: 'base' | 'main' | 'variant') => side === 'base' ? 'Retained Base' : side === 'main' ? 'Main at capture' : 'Retained Variant';
function CompleteInspection({ inspection }: { inspection: RetainedVariantInspection }) {
  const [open, setOpen] = useState(false);
  return <details className="retained-inspection-disclosure" onToggle={event => setOpen(event.currentTarget.open)}><summary>Complete historical inspection data</summary>{open && <pre tabIndex={0} aria-label="Complete historical inspection data text">{JSON.stringify(inspection, null, 2)}</pre>}</details>;
}

/** Display only; these detail components page local descriptive data without actions. */
export function RetainedVariantInspectionDetails({ inspection }: { inspection: RetainedVariantInspection }) {
  const comparison = inspection.comparison, record = inspection.record;
  const descriptions = [['base', inspection.base], ['main', inspection.main], ['variant', inspection.variant]] as const;
  const changedRoots = Object.entries(comparison.rootChanges).filter(([, flags]) => flags.branchChanged || flags.mainChanged);
  const changedCollections = RETAINED_INSPECTION_COLLECTIONS.filter(([field]) => {
    const branch = comparison.changes[field], main = comparison.mainChanges[field];
    return branch.added + branch.removed + branch.changed + main.added + main.removed + main.changed > 0;
  });
  const countText = (count: { added: number; removed: number; changed: number }) => count.added + ' added, ' + count.removed + ' removed, ' + count.changed + ' changed';
  return <article className="retained-inspection-details" aria-label="Historical retained proposal">
    <h4>Historical retained proposal</h4>
    <p className="retained-inspection-notice">Read-only proposal comparison. Base and Variant are the retained snapshots referenced by this record. Main is shown as captured for this inspection. This view does not reconstruct the original merge outcome or establish merge eligibility.</p>
    <dl className="retained-inspection-values">
      <dt>Proposal label</dt><dd>{record.name}</dd>
      <dt>Recorded status</dt><dd>{record.status}</dd>
      <dt>Main captured at</dt><dd><time dateTime={inspection.main.capturedAt}>{inspection.main.capturedAt}</time></dd>
      <dt>Variant source</dt><dd>{inspection.variant.source === 'base-fallback' ? 'No optional Variant snapshot reference was recorded. Using the retained Base snapshot.' : inspection.variant.assetId === inspection.base.assetId ? 'Recorded Variant snapshot reference uses the same asset as Base.' : 'Recorded Variant snapshot reference.'}</dd>
    </dl>
    <div className="retained-inspection-snapshots" aria-label="Historical comparison subjects">{descriptions.map(([side, value]) => <section key={side} aria-label={sideName(side)}>
      <h5>{sideName(side)}</h5><p className="retained-inspection-subject-name">{value.name}</p><p>Project revision {value.revision}</p>
    </section>)}</div>
    <details className="retained-inspection-disclosure"><summary>Recorded identities and original timestamps</summary>
      <dl className="retained-inspection-values">
        <dt>Variant record</dt><dd>{record.id}</dd><dt>Record created</dt><dd>{record.createdAt}</dd><dt>Record updated</dt><dd>{record.updatedAt}</dd>
        <dt>Recorded creator</dt><dd>{record.createdBy}</dd><dt>Recorded updater</dt><dd>{record.updatedBy}</dd><dt>Record revision</dt><dd>{record.revision}</dd>
        <dt>Recorded project revision</dt><dd>{record.projectRevision}</dd><dt>Base checkpoint</dt><dd>{inspection.base.checkpointId}</dd>
      </dl>
      {descriptions.map(([side, value]) => <section key={side}><h5>{sideName(side)}</h5><dl className="retained-inspection-values">
        <dt>Project ID</dt><dd>{value.projectId}</dd><dt>Project creation</dt><dd>{value.createdAt}</dd><dt>Stored project update</dt><dd>{value.updatedAt}</dd>
        {'assetId' in value && <><dt>Snapshot asset</dt><dd>{value.assetId}</dd></>}
      </dl></section>)}
    </details>
    <h5>Represented differences</h5>
    <p>{changedRoots.length || changedCollections.length ? 'Differences in the supported fields are listed below.' : 'No semantic differences in the represented fields. Other categories are listed as unrepresented below.'} Equal supported values and update-metadata-only changes may be omitted by the comparison rules.</p>
    <details className="retained-inspection-disclosure"><summary>Supported collection counts</summary><div className="retained-inspection-counts" tabIndex={0} aria-label="Supported collection counts">
      <table><thead><tr><th>Collection</th><th>Variant versus Base</th><th>Main versus Base</th></tr></thead><tbody>{RETAINED_INSPECTION_COLLECTIONS.map(([field, label]) => <tr key={field}><th scope="row">{label}</th><td>{countText(comparison.changes[field])}</td><td>{countText(comparison.mainChanges[field])}</td></tr>)}</tbody></table>
    </div></details>
    <details className="retained-inspection-disclosure"><summary>Descriptive divergence</summary><p>These keys describe differences in both Main and Variant relative to Base. They supply no merge approval or action.</p>{comparison.conflicts.length ? <pre tabIndex={0} aria-label="Complete descriptive divergence keys">{comparison.conflicts.join('\n')}</pre> : <p>No divergence in the represented comparison fields.</p>}</details>
    {(['name', 'lyrics'] as const).map(field => {
      const values = comparison.textChanges?.[field]; if (!values) return null; const label = field === 'name' ? 'Project name' : 'Lyrics';
      return <details key={field} className="variants-text-detail retained-inspection-disclosure"><summary>{label} values</summary>{(['base', 'main', 'variant'] as const).map(side => <div key={side} className="variants-text-value"><h5>{sideName(side)}</h5><pre tabIndex={0} aria-label={label + ' ' + side}>{values[side]}</pre>{values[side] === '' && <small>Empty text</small>}</div>)}</details>;
    })}
    {comparison.settingsChanges && <details className="variants-text-detail variants-settings-detail"><summary>Project settings values</summary><div className="variants-settings-list" tabIndex={0} aria-label="Historical project settings">{settingsFields.map(([field, label]) => <div key={field} className="variants-settings-field"><h5>{label}</h5><dl>{(['base', 'main', 'variant'] as const).map(side => <div key={side}><dt>{sideName(side)}</dt><dd aria-label={label + ' ' + side}>{settingValue(comparison.settingsChanges![side], field)}</dd></div>)}</dl></div>)}</div></details>}
    {HUMAN_VARIANT_ORDER_FIELDS.map(field => { const values = comparison.orderChanges?.[field]; return values ? <VariantOrderDetail key={field} field={field} values={values} /> : null; })}
    {Boolean(comparison.trackChanges?.length) && <VariantTrackDetail rows={comparison.trackChanges!} />}
    {Boolean(comparison.clipChanges?.length) && <VariantClipDetail rows={comparison.clipChanges!} />}
    {Boolean(comparison.takeLaneChanges?.length) && <VariantTakeLaneDetail rows={comparison.takeLaneChanges!} />}
    {Boolean(comparison.compSegmentChanges?.length) && <VariantCompSegmentDetail rows={comparison.compSegmentChanges!} />}
    {Boolean(comparison.deviceChanges?.length) && <VariantDeviceDetail rows={comparison.deviceChanges!} />}
    {Boolean(comparison.routingChanges?.length) && <VariantRoutingDetail rows={comparison.routingChanges!} />}
    {Boolean(comparison.automationChanges?.length) && <VariantAutomationDetail rows={comparison.automationChanges!} />}
    {Boolean(comparison.sfxChanges?.length) && <VariantSfxDetail rows={comparison.sfxChanges!} />}
    {Boolean(comparison.markerChanges?.length) && <VariantMarkerDetail rows={comparison.markerChanges!} />}
    {Boolean(comparison.sectionChanges?.length) && <VariantSectionDetail rows={comparison.sectionChanges!} />}
    {Boolean(comparison.timingChanges?.length) && <VariantTimingDetail rows={comparison.timingChanges!} />}
    <section className="retained-inspection-coverage" aria-label="Inspection coverage"><h5>Inspection coverage</h5><p>Represented:</p><ul>{inspection.coverage.represented.map((value, index) => <li key={index}>{value}</li>)}</ul><p>Unrepresented; no unchanged or fully inspected claim:</p><ul>{inspection.coverage.unrepresented.map((value, index) => <li key={index}>{value}</li>)}</ul><p>Recorded IDs are descriptive. This view does not check current media availability, open files or prepare playback.</p></section>
    <CompleteInspection inspection={inspection} />
  </article>;
}
