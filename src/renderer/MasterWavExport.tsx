import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Volume2 } from 'lucide-react';
import { EnabledMasterPeakLimiterSettingsSchema, type EnabledMasterPeakLimiterSettings } from '../common/master-peak-limiter';

type Props = { ownerKey: string; projectName: string; busy: boolean; disabled: boolean; onExport(settings?: EnabledMasterPeakLimiterSettings): boolean };
const unknown = 'The export request could not be confirmed. Check Jobs and the destination before another attempt.';
/** Mount per opened menu/project owner; this setting is never stored on a project. */
export function MasterWavExport(props: Props) {
  const descriptionId = useId();
  const [enabled, setEnabled] = useState(false), [draft, setDraft] = useState('-1'), [pending, setPending] = useState(false), [message, setMessage] = useState('');
  const [initialOwner] = useState(props.ownerKey);
  const mounted = useRef(true), submitted = useRef(false), latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const parsed = draft.trim() === '' ? undefined : EnabledMasterPeakLimiterSettingsSchema.safeParse({ enabled: true, ceilingDbtp: Number(draft) });
  const invalid = enabled && (!parsed || !parsed.success), blocked = props.busy || props.disabled || pending || initialOwner !== props.ownerKey;
  const keyboard = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if ((event.key === 'Enter' || event.key === ' ') && (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
  };
  const start = (detail: number) => {
    if (!mounted.current || latest.current !== props || initialOwner !== props.ownerKey || blocked || submitted.current || invalid || detail > 1) return;
    const settings = enabled && parsed?.success ? structuredClone(parsed.data) : undefined;
    submitted.current = true; setPending(true); setMessage('');
    try {
      if (!props.onExport(settings)) { submitted.current = false; setPending(false); setMessage('Export did not start. Review the current range and export status.'); }
    } catch { setMessage(unknown); }
  };
  return <section className="master-wav-export" aria-label="Master WAV export" onKeyDown={keyboard}>
    <p className="master-export-source">Current project: {props.projectName}</p>
    <label className="master-limiter-toggle"><input type="checkbox" checked={enabled} disabled={blocked} onChange={event => { setEnabled(event.target.checked); setMessage(''); }} />Limit master estimated peak</label>
    <label className="master-limiter-ceiling">Estimated ceiling (dBTP)<input type="number" inputMode="decimal" step="any" min={-12} max={0} aria-label="Master estimated peak ceiling dBTP" value={draft} disabled={!enabled || blocked} aria-invalid={invalid || undefined} aria-describedby={descriptionId} onChange={event => { setDraft(event.target.value); setMessage(''); }} /></label>
    <p id={descriptionId}>{invalid ? 'Enter a finite ceiling from -12 through 0 dBTP.' : enabled ? 'Only this Master WAV attempt. Linked limiting follows master controls and mono conversion; it can lower final LUFS. No makeup gain.' : 'Off by default for each opened export menu. Suggested ceiling: -1 dBTP. Stems and other exports use their existing processing.'}</p>
    <details><summary>Estimated ceiling limits</summary><p>The versioned fixed 4× estimator uses zero boundaries and a flushed tail. At 44.1 kHz it interpolates at 176.4 kHz, below the 192 kHz reference. Rate, edge and interpolation limits remain. Final encoded PCM is checked; separately reported safety attenuation may be required. File timing and cues stay aligned. This is no universal peak-accuracy, conformance, receiver-safety or inaudibility claim.</p></details>
    <button type="button" disabled={blocked || invalid} aria-busy={pending || props.busy} onClick={event => start(event.detail)}><Volume2 size={15} /><span><strong>Master WAV</strong><small>{enabled ? 'Normalized WAV · estimated-peak limiter on' : 'Normalized WAV · limiter off'}</small></span></button>
    {message && <p role="status" aria-label="Master export status">{message}</p>}
  </section>;
}
