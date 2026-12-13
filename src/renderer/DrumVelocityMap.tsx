import { DrumRackPadSchema, type AIMuseProject, type DrumRackPad } from '@aimuse/core';

/** Current canonical source assignments only; no waveform read or playback. */
export function DrumVelocityMap({ project, pad, label }: { project: AIMuseProject; pad: DrumRackPad; label: string }) {
  const valid = DrumRackPadSchema.safeParse(pad).success;
  const intervals: Array<{ lower: number; upper: number; assetId: string; layer?: number; name?: string }> = [];
  if (valid) {
    const ordered = (pad.velocityLayers ?? []).map((layer, index) => ({ ...layer, index })).sort((a, b) => a.lower - b.lower);
    let lower = 0;
    for (const layer of ordered) {
      if (lower < layer.lower) intervals.push({ lower, upper: layer.lower, assetId: pad.assetId });
      intervals.push({ lower: layer.lower, upper: layer.upper, assetId: layer.assetId, layer: layer.index, name: layer.name });
      lower = layer.upper;
    }
    if (lower < 1) intervals.push({ lower, upper: 1, assetId: pad.assetId });
  }
  const range = (item: typeof intervals[number]) => `[${item.lower}, ${item.upper}${item.upper === 1 ? ']' : ')'}`;
  const source = (item: typeof intervals[number]) => (item.layer === undefined ? 'Base WAV' : 'Layer ' + (item.layer + 1) + (item.name === undefined ? '' : ' · ' + item.name)) + ' · ' + (project.assets[item.assetId]?.name ?? 'Unavailable source') + ' (' + item.assetId + ')';
  return <details className="drum-velocity-map" role="group" aria-label={label + ' velocity source map'}>
    <summary>Velocity source map{valid ? ' · ' + intervals.length + ' ranges' : ''}</summary>
    {!valid ? <p role="status">Velocity source map unavailable: pad settings are invalid.</p> : <figure aria-label={label + ' velocity source assignments'}>
      <svg viewBox="0 0 100 12" role="img" aria-label={label + ' velocity source bands'}>
        {intervals.map((item, index) => <rect key={index} x={item.lower * 100} y={0} width={(item.upper - item.lower) * 100} height={6} className={item.layer === undefined ? 'base' : 'layer'}><title>{range(item) + ' · ' + source(item)}</title></rect>)}
        <text x={0} y={11}>0</text><text x={50} y={11} textAnchor="middle">0.5</text><text x={100} y={11} textAnchor="end">1</text>
      </svg>
      <figcaption>Authored velocity, before gain/controllers. Gaps use the base WAV. Ranges below are exact.</figcaption>
      <ol tabIndex={0} aria-label={label + ' velocity source ranges'}>{intervals.map((item, index) => <li key={index}><span>{range(item)}</span><span>{source(item)}</span></li>)}</ol>
    </figure>}
  </details>;
}
