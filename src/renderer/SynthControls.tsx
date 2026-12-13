import { useRef, useState } from 'react';
import { synthEnvelopeAutomationUpgrade, synthWaveformAutomationUpgrade, synthSecondOscillatorAutomationUpgrade } from '../common/device-automation-parameters';
import type { AIMuseProject, Device, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { SYNTH_WAVEFORMS } from '../../packages/core/src/synth-waveforms';
import { SYNTH_SECOND_OSCILLATOR_PARAMETERS } from '../../packages/core/src/synth-parameters';
import { DeviceParameters } from './DeviceParameters';
import { transaction, type UiEditOptions } from './editor-helpers';

export function SynthControls({ project, device, onApply, notify }: {
  project: AIMuseProject; device: Device;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  notify(message: string): void;
}) {
  const [enabling, setEnabling] = useState(false); const pending = useRef(false);
  const secondBase = useRef<{ projectId: string; deviceId: string; revision: number; value: number } | undefined>(undefined);
  const envelopeUpgrade = synthEnvelopeAutomationUpgrade(device);
  const waveformUpgrade = synthWaveformAutomationUpgrade(device);
  const secondUpgrade = synthSecondOscillatorAutomationUpgrade(device);
  const enable = async (operations: ProjectOperation[] | undefined, label: string) => {
    if (pending.current || !operations) return; pending.current = true; setEnabling(true);
    try { await onApply(transaction(project, `Enable ${device.name} ${label} automation`, operations), { preserveRevisions: true }); }
    finally { pending.current = false; setEnabling(false); }
  };
  const parameter = device.parameters.waveform;
  const waveform = parameter?.value ?? 0;
  const known = SYNTH_WAVEFORMS.some(option => option.value === waveform);
  const select = (value: number) => {
    if (value === waveform) return;
    const operation = { kind: 'device.parameter.set' as const, deviceId: device.id, parameterId: 'waveform', value, expectedRevision: device.revision };
    void onApply(transaction(project, `Set ${device.name} waveform`, [operation]), { preserveRevisions: true });
  };
  const secondParameter = device.parameters.oscillator2Waveform;
  const secondNumbers = (['oscillator2Mix', 'oscillator2Detune'] as const).map(id => device.parameters[id] ?? SYNTH_SECOND_OSCILLATOR_PARAMETERS[id]);
  const secondWaveform = secondParameter?.value ?? 0;
  const selectSecond = (value: number) => {
    const base = secondBase.current ?? { projectId: project.id, deviceId: device.id, revision: device.revision, value: secondWaveform };
    if (base.projectId !== project.id || base.deviceId !== device.id || value === base.value) return;
    void onApply(transaction(project, `Set ${device.name} oscillator 2 waveform`, [{ kind: 'device.parameter.set', deviceId: base.deviceId, parameterId: 'oscillator2Waveform', value, expectedRevision: base.revision }]), { preserveRevisions: true });
  };
  return <div className="synth-controls"><label>Waveform <select aria-label={`${device.name} waveform`} value={waveform} disabled={parameter?.min === parameter?.max && parameter !== undefined} onChange={event => select(Number(event.target.value))}>
    {!known && <option value={waveform} disabled>Unsupported ({waveform})</option>}
    {SYNTH_WAVEFORMS.map(option => <option key={option.value} value={option.value} disabled={parameter !== undefined && (option.value < parameter.min || option.value > parameter.max)}>{option.name}</option>)}
  </select></label><label>Oscillator 2 <select aria-label={`${device.name} oscillator 2 waveform`} value={secondWaveform} disabled={secondParameter !== undefined && secondParameter.min === secondParameter.max} onFocus={() => { secondBase.current = { projectId: project.id, deviceId: device.id, revision: device.revision, value: secondWaveform }; }} onBlur={() => { secondBase.current = undefined; }} onChange={event => selectSecond(Number(event.target.value))}>
    {!SYNTH_WAVEFORMS.some(option => option.value === secondWaveform) && <option value={secondWaveform} disabled>Unsupported ({secondWaveform})</option>}
    {SYNTH_WAVEFORMS.map(option => <option key={option.value} value={option.value} disabled={secondParameter !== undefined && (option.value < secondParameter.min || option.value > secondParameter.max)}>{option.name}</option>)}
  </select></label><DeviceParameters project={project} device={device} parameters={secondNumbers} pageSize={2} onApply={onApply} notify={notify} showPendingStatus={false} groupLabel={device.name + ' oscillator 2 parameters'} /><p className="device-hint">Oscillator 2 mix: 0 is oscillator 1, 1 is oscillator 2. Tuning uses semitones. Both share the envelope/filter. {secondUpgrade && 'Enable oscillator 2 automation to add its Mix, Tuning and Shape lanes. '}Shape changes switch directly and may click. If a very high note or tuning cannot render, lower the note or tuning.</p><p className="device-hint">Sustain: 0–1 level. Release starts at the note-off level.</p>{envelopeUpgrade && <button disabled={enabling} aria-label={`Enable ${device.name} ADSR automation`} title="Allow Attack, Decay, Sustain and Release automation. Values and ranges stay unchanged; Undo restores the previous setting." onClick={() => void enable(envelopeUpgrade, 'ADSR')}>Enable ADSR automation</button>}{waveformUpgrade && <button disabled={enabling} aria-label={`Enable ${device.name} waveform automation`} title="Allow discrete Sine, Saw and Square automation. Values and ranges stay unchanged; Undo restores the previous setting." onClick={() => void enable(waveformUpgrade, 'waveform')}>Enable waveform automation</button>}{secondUpgrade && <button disabled={enabling} aria-label={`Enable ${device.name} oscillator 2 automation`} title="Allow oscillator 2 shape, mix and tuning automation. Values and ranges stay unchanged; Undo restores the previous setting." onClick={() => void enable(secondUpgrade, 'oscillator 2')}>Enable oscillator 2 automation</button>}</div>;
}
