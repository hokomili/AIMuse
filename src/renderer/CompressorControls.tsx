import type { AIMuseProject, Device, ProjectOperation, ProjectTransaction, SidechainRoute } from '@aimuse/core';
import { entity, transaction } from './editor-helpers';
import { availableCompressorKeySources } from './routing';

export function CompressorControls({ project, device, onApply }: {
  project: AIMuseProject; device: Device; onApply(edit: ProjectTransaction): Promise<boolean>;
}) {
  const routes = Object.values(project.sidechains).filter(route => route.destinationDeviceId === device.id);
  const enabled = routes.filter(route => route.enabled);
  const sources = availableCompressorKeySources(project, device.trackId);
  const submit = (label: string, operation: ProjectOperation) => void onApply(transaction(project, label, [operation]));
  const update = (route: SidechainRoute, changes: Partial<Pick<SidechainRoute, 'enabled' | 'sourceTrackId'>>) => {
    const next = { ...route, ...changes };
    if (next.enabled === route.enabled && next.sourceTrackId === route.sourceTrackId) return;
    submit(`Set ${device.name} key`, { kind: 'sidechain.upsert', route: next, expectedRevision: route.revision, expectedDeviceRevision: device.revision,
      ...(changes.sourceTrackId !== undefined || changes.enabled === true ? { expectedSourceTrackRevision: project.tracks[next.sourceTrackId]?.revision } : {}) });
  };
  const add = (sourceTrackId: string) => {
    const source = sources.find(track => track.id === sourceTrackId); if (!source) return;
    submit(`Add ${device.name} key`, { kind: 'sidechain.upsert', route: { ...entity('sidechain'), sourceTrackId: source.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }, expectedDeviceRevision: device.revision, expectedSourceTrackRevision: source.revision });
  };
  return <div className="compressor-controls" role="group" aria-label={`${device.name} key controls`}>
    <p className="device-hint">Detector: {enabled.length === 0 ? 'Self' : enabled.length > 1 ? 'Multiple keys — disable extras to render' : project.tracks[enabled[0].sourceTrackId]?.name ?? 'Unavailable source'}{device.bypassed ? ' · Compressor bypassed' : ''}</p>
    {!routes.some(route => route.busIndex === 0) && enabled.length === 0 && <label>Key source <select aria-label={`${device.name} add key source`} value="" onChange={event => add(event.target.value)}><option value="">Self</option>{sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}
    {routes.map((route, index) => {
      const choices = availableCompressorKeySources(project, device.trackId, route.id);
      const available = choices.some(source => source.id === route.sourceTrackId);
      const supported = route.busIndex === 0;
      return <div key={route.id} className="compressor-key-route" role="group" aria-label={`${device.name} key route ${index + 1}`}>
        {supported ? <label>Key source <select aria-label={`${device.name} key source ${index + 1}`} value={route.sourceTrackId} onChange={event => update(route, { sourceTrackId: event.target.value })}>
          {!available && <option value={route.sourceTrackId} disabled>{project.tracks[route.sourceTrackId]?.name ?? 'Unavailable source'} (feedback or unavailable)</option>}
          {choices.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
        </select></label> : <p className="device-hint">Unsupported key bus {route.busIndex}: {project.tracks[route.sourceTrackId]?.name ?? 'Unavailable source'}. Disable or remove it to render.</p>}
        <div className="compressor-key-actions"><label><input type="checkbox" aria-label={`${device.name} key ${index + 1} enabled`} checked={route.enabled} disabled={!route.enabled && (!supported || !available || enabled.length > 0)} onChange={event => update(route, { enabled: event.target.checked })} />Enabled</label><button aria-label={`Remove ${device.name} key ${index + 1}`} onClick={() => submit(`Remove ${device.name} key`, { kind: 'sidechain.delete', routeId: route.id, expectedRevision: route.revision, expectedDeviceRevision: device.revision })}>Remove key</button></div>
      </div>;
    })}
    <p className="device-hint">An external key uses the source after inserts and its fader. Muting it supplies silence. The key controls compression without being mixed into this track.</p>
  </div>;
}
