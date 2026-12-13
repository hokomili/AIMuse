import { levelDb, type MixAnalysisState } from './use-mix-analysis';

export function MixMeasurementControls({ state }: { state: MixAnalysisState }) {
  return <><div className="mix-measurement-controls">
    <button disabled={state.pending} aria-busy={state.pending} onClick={() => void state.measure()}>{state.pending ? 'Measuring…' : 'Measure mix'}</button>
    <span role="status" aria-label="Mix measurement status">{state.error ?? (state.pending ? state.pendingStatus : state.stale ? 'Project changed. Measure again to update levels.' : state.analysis ? `Rendered revision ${state.analysis.revision} · ${(state.analysis.durationSamples / state.analysis.sampleRate).toFixed(2)} s · before export normalization` : 'Measure rendered audio to see levels.')}</span>
  </div><div className="mix-baseline-controls">
    <button disabled={state.pending || !state.analysis} aria-label={state.baseline ? 'Replace mix baseline' : 'Keep mix baseline'} onClick={state.keepBaseline}>{state.baseline ? 'Replace baseline' : 'Keep baseline'}</button>
    {state.baseline && <button disabled={state.pending} aria-label="Clear mix baseline" onClick={state.clearBaseline}>Clear baseline</button>}
    <span className="mix-baseline-status" role="status" aria-label="Mix baseline">{state.baselineError ?? (state.baseline ? `Baseline revision ${state.baseline.analysis.revision} · ${state.analysis ? state.comparison?.compatible ? `latest revision ${state.analysis.revision} · ticks ${state.analysis.startTick}–${state.analysis.endTick}` : state.comparison?.reason : 'Measure again to compare.'}` : 'Keep a current measurement to compare after editing.')}</span>
  </div></>;
}

export function MixAnalysisPanel({ state }: { state: MixAnalysisState }) {
  const analysis = state.analysis;
  return <div className="mix-analysis-panel">
    <MixMeasurementControls state={state} />
    {analysis ? <>
      <div className="analysis-view">
        <div className="analysis-card"><span>Integrated loudness</span><strong>{analysis.master.integratedLufs?.toFixed(1) ?? 'Below gate'}</strong><small>LUFS-I{analysis.master.shortBlockPadded ? ' · padded to 400 ms' : ''}</small></div>
        <div className="analysis-card"><span>Sample peak</span><strong>{levelDb(analysis.master.samplePeak)}</strong><small>dBFS{analysis.master.samplePeak > 1 ? ' · exceeds 0 dBFS' : ''}</small></div>
        <div className="analysis-card"><span>Estimated true peak</span><strong>{analysis.master.truePeak ? analysis.master.truePeak.dbtp === null ? 'Silence' : analysis.master.truePeak.dbtp.toFixed(1) : 'Not measured'}</strong><small>dBTP</small></div>
        <div className="analysis-card measured-waveform"><span>Rendered waveform</span><div aria-label="Measured waveform">{analysis.master.waveformPeaks.map((peak, i) => <i key={i} style={{ height: `${Math.max(0, Math.min(1, peak)) * 100}%` }} />)}</div><small>{analysis.sampleRate / 1000} kHz · ticks {analysis.startTick}–{analysis.endTick}</small></div>
      </div>
      <p className="mix-measurement-note">Rendered measurements, not live device meters. Sample peak does not measure intersample true peaks.</p>
      <p className="mix-measurement-note" aria-label="True-peak estimate limits">{analysis.master.truePeak ? `4× FIR v1 at ${analysis.master.truePeak.inputSampleRate / 1000} kHz (${analysis.master.truePeak.inputSampleRate * 4 / 1000} kHz interpolated). The selected range assumes silence beyond both ends; boundaries and interpolation can affect this estimate.${analysis.master.truePeak.inputSampleRate < 48000 ? ' This interpolation rate is below the 192 kHz reference.' : ''} Meter certification and output limiting remain separate.` : 'True peak was not measured in this older result. Use Measure mix to request an estimate.'}</p>
      {analysis.warnings.map((warning, i) => <p className="mix-measurement-note" key={i}>{warning}</p>)}
    </> : <p className="mix-measurement-note">Measure the current mix for loudness, sample peak and waveform. Edits invalidate these measurements.</p>}
    <MixComparisonPanel state={state} />
  </div>;
}

const delta = (value?: number) => value === undefined ? '—' : Math.abs(value) < 0.05 ? '0.0' : (value > 0 ? '+' : '') + value.toFixed(1);
const level = (value?: number) => value === undefined ? '—' : levelDb(value);
function MixComparisonPanel({ state }: { state: MixAnalysisState }) {
  const { baseline, analysis, comparison } = state;
  if (!baseline || !analysis || !comparison?.compatible) return null;
  const before = baseline.analysis;
  const points = (values: number[]) => values.length === 1 ? `0,${100 - values[0] / comparison.waveform.maximum * 100} 100,${100 - values[0] / comparison.waveform.maximum * 100}` : values.map((value, i) => `${i / (values.length - 1) * 100},${100 - value / comparison.waveform.maximum * 100}`).join(' ');
  return <section className="mix-comparison" aria-label="Mix baseline comparison">
    <h3>Baseline and latest</h3>
    <table aria-label="Mix comparison"><thead><tr><th scope="col">Measurement</th><th scope="col">Baseline</th><th scope="col">Latest</th><th scope="col">Δ</th></tr></thead><tbody>
      <tr><th scope="row">Integrated loudness · LUFS</th><td>{before.master.integratedLufs?.toFixed(1) ?? 'Below gate'}</td><td>{analysis.master.integratedLufs?.toFixed(1) ?? 'Below gate'}</td><td>{delta(comparison.loudnessDeltaLu)} LU</td></tr>
      <tr><th scope="row">Sample peak · dBFS</th><td>{level(before.master.samplePeak)}</td><td>{level(analysis.master.samplePeak)}</td><td>{delta(comparison.peakDeltaDb)} dB</td></tr>
      {comparison.tracks.flatMap(row => {
        const name = state.trackNames[row.id] ?? baseline.trackNames[row.id] ?? 'Unavailable track';
        const suffix = row.presence === 'added' ? ' · New in latest' : row.presence === 'removed' ? ' · Only in baseline' : '';
        return [<tr key={row.id + ':peak'}><th scope="row">{name} · Peak{suffix}</th><td>{level(row.before?.peak)}</td><td>{level(row.after?.peak)}</td><td>{delta(row.peakDeltaDb)} dB</td></tr>, <tr key={row.id + ':rms'}><th scope="row">{name} · Stereo RMS{suffix}</th><td>{level(row.before?.rms)}</td><td>{level(row.after?.rms)}</td><td>{delta(row.rmsDeltaDb)} dB</td></tr>];
      })}
    </tbody></table>
    <div className="mix-comparison-envelope"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Baseline and latest peak envelopes on one linear scale"><polyline className="mix-comparison-before" points={points(comparison.waveform.before)} /><polyline className="mix-comparison-after" points={points(comparison.waveform.after)} /></svg><span><i className="mix-comparison-before" />Baseline <i className="mix-comparison-after" />Latest · shared linear peak scale 0–{comparison.waveform.maximum.toFixed(2)}</span></div>
    <p>Same time range, sample rate and rendered length. Silence or below-gate values have no numeric delta.</p>
    {before.warnings.length > 0 && <details><summary>Baseline warnings</summary>{before.warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>}
  </section>;
}
