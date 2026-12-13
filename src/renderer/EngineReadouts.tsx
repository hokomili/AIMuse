import { useId, useState, type KeyboardEvent } from 'react';
import { Cpu, Gauge } from 'lucide-react';
import type { EngineStatus } from '../common/contracts';
import { AudioCallbackTelemetrySchema } from '../common/audio-callback-telemetry';
import { ModalDialog } from './ModalDialog';

function excludeRepeatedActivation(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

export function EngineReadouts({ audioStatus, pending, error, onCheckStatus, latencySamples, sampleRate }: {
  audioStatus?: EngineStatus['audio']; pending: boolean; error?: string;
  onCheckStatus(): Promise<void>; latencySamples: number; sampleRate: number;
}) {
  const [inspecting, setInspecting] = useState(false);
  const identity = useId();
  const titleId = 'callback-telemetry-title-' + identity;
  const descriptionId = 'callback-telemetry-description-' + identity;
  const audioReady = Boolean(audioStatus?.mode === 'native' && audioStatus.connected && audioStatus.driver !== 'offline');
  const audioLabel = pending ? 'CHECKING' : error ? 'UNKNOWN' : audioReady ? audioStatus!.driver.toUpperCase() : audioStatus ? 'OFFLINE' : 'UNKNOWN';
  const audioDescription = pending ? 'Checking current audio engine status.' : error ?? audioStatus?.message ?? (audioReady ? 'Native audio output is ready.' : 'Real-time audio output is unavailable.');
  const parsed = AudioCallbackTelemetrySchema.safeParse(audioStatus?.callbackTelemetry);
  const telemetry = audioReady && !pending && !error && parsed.success ? parsed.data : undefined;
  const percentage = telemetry ? telemetry.cpuLoad * 100 : undefined;
  const loadLabel = percentage !== undefined && Number.isFinite(percentage) ? Math.round(percentage).toString() + '%' : telemetry ? 'See report' : '—';
  const unavailable = pending ? 'Checking engine status. A current callback report is not available yet.'
    : error ? 'Engine status could not be checked. ' + error
      : !audioReady ? 'Callback telemetry is unavailable for the current audio output.'
        : audioStatus?.callbackTelemetry === undefined ? 'No paired callback report has been received from this output service.'
          : 'The callback report is unavailable because its values or version are not supported.';
  const milliseconds = typeof latencySamples === 'number' && Number.isFinite(latencySamples) && latencySamples >= 0 && typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0 ? latencySamples / sampleRate * 1_000 : undefined;
  const latencyLabel = milliseconds !== undefined && Number.isFinite(milliseconds) ? Math.round(milliseconds).toString() + ' ms' : '—';

  return <div className="engine-readouts">
    <span className="callback-telemetry-readout">
      <button type="button" className="callback-readout-button" aria-label="Inspect callback telemetry" aria-haspopup="dialog" aria-expanded={inspecting}
        title={'Inspect callback telemetry. ' + (telemetry ? 'Last reported callback load, rounded: ' + loadLabel : 'No current callback report.')}
        onKeyDown={excludeRepeatedActivation} onClick={() => setInspecting(true)}>
        <Cpu size={13} aria-hidden="true" /><strong className="callback-load-label">{loadLabel}</strong>
      </button>
    </span>
    <span title="Output latency hint from transport settings/status; not measured round-trip latency"><Gauge size={13} /><strong>{latencyLabel}</strong></span>
    <span className="engine-readiness" role="status" aria-label="Audio engine readiness">
      <button className={'engine-state ' + (audioReady && !pending && !error ? 'connected' : 'fallback')} disabled={pending} aria-busy={pending}
        aria-label="Check audio engine status" aria-describedby="audio-engine-description" title={'Check audio engine status. ' + audioDescription}
        onClick={() => void onCheckStatus()}><i aria-hidden="true" />{audioLabel}</button>
      <span id="audio-engine-description" className="visually-hidden">{audioDescription}</span>
    </span>
    {inspecting && <ModalDialog labelledBy={titleId} describedBy={descriptionId} onDismiss={() => setInspecting(false)}>
      <section className="callback-telemetry-dialog">
        <h2 id={titleId}>Callback telemetry</h2>
        <div className="callback-telemetry-body" tabIndex={0} aria-label="Callback report">
          <p id={descriptionId}>The load ratio is service callback time divided by its frame budget. Deadline overruns count callbacks that exceeded that budget.</p>
          {telemetry ? <dl aria-label="Reported callback values">
            <dt>Reported load ratio</dt><dd><code>{telemetry.cpuLoad.toString()}</code></dd>
            <dt>Load percentage</dt><dd>{percentage !== undefined && Number.isFinite(percentage) ? <code>{percentage.toString() + '%'}</code> : 'Outside the numeric percentage range. Use the exact ratio above.'}</dd>
            <dt>Service deadline overruns</dt><dd><code>{telemetry.deadlineOverruns.toString()}</code></dd>
          </dl> : <p className="callback-telemetry-unavailable" role="status">{unavailable}</p>}
          <p>These are reported values from the last accepted transport response, not continuous sampling. They are service-wide for that output process, not a per-project count.</p>
          <p>This is not an operating-system CPU meter or a count of hardware underruns. Opening this report does not play audio or request another sample.</p>
        </div>
        <div className="modal-actions"><button type="button" data-modal-initial-focus onKeyDown={excludeRepeatedActivation} onClick={() => setInspecting(false)}>Close</button></div>
      </section>
    </ModalDialog>}
  </div>;
}
