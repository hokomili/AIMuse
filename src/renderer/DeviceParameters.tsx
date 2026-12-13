import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIMuseProject, Device, DeviceParameter, ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput, CommitRange } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';

type Field = 'range' | 'number';
type Snapshot = { projectId: string; deviceId: string; revision: number };

export function DeviceParameters({ project, device, parameters, pageSize, onApply, notify, showPendingStatus = true, groupLabel }: {
  project: AIMuseProject; device: Device; parameters: DeviceParameter[]; pageSize: number;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; notify(message: string): void;
  showPendingStatus?: boolean;
  groupLabel?: string;
}) {
  const [parameterPage, setParameterPage] = useState(0); const [resetKey, setResetKey] = useState(0); const [busy, setBusy] = useState(false);
  const bases = useRef(new Map<string, Snapshot>()); const pending = useRef(false); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const page = Math.min(parameterPage, Math.max(0, Math.ceil(parameters.length / pageSize) - 1));
  const snapshot = (): Snapshot => ({ projectId: project.id, deviceId: device.id, revision: device.revision });
  const capture = (id: string, field: Field) => { bases.current.set(id + ':' + field, snapshot()); };
  const setParameter = async (parameterId: string, value: number, field: Field) => {
    if (pending.current) return;
    const base = bases.current.get(parameterId + ':' + field) ?? snapshot();
    if (base.projectId !== project.id || base.deviceId !== device.id) { setResetKey(key => key + 1); notify('The device changed. Retry from the current values.'); return; }
    pending.current = true; setBusy(true);
    try { await onApply(transaction(project, 'Set ' + device.name + ' parameter', [{ kind: 'device.parameter.set', deviceId: base.deviceId, parameterId, value, expectedRevision: base.revision }]), { preserveRevisions: true }); }
    catch (cause) { if (mounted.current) notify(cause instanceof Error ? cause.message : 'Parameter edit failed. Retry from the current values.'); }
    finally {
      pending.current = false; bases.current.clear();
      if (mounted.current) { setBusy(false); setResetKey(key => key + 1); }
    }
  };
  const captureKey = (id: string) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) capture(id, 'range');
  };
  return <div role="group" aria-label={groupLabel ?? device.name + ' parameters'} aria-busy={busy}>
    {parameters.slice(page * pageSize, page * pageSize + pageSize).map(parameter => <div className="device-parameter" key={parameter.id}>
      <span title={parameter.name}>{parameter.name}</span>
      <CommitRange resetKey={resetKey} aria-label={device.name + ' ' + parameter.name} min={parameter.min} max={parameter.max} step="any" value={parameter.value} disabled={busy || parameter.min === parameter.max} onFocus={() => capture(parameter.id, 'range')} onPointerDown={() => capture(parameter.id, 'range')} onKeyDown={captureKey(parameter.id)} onCommit={value => void setParameter(parameter.id, value, 'range')} />
      <span className="device-number"><CommitNumberInput resetKey={resetKey} aria-label={device.name + ' ' + parameter.name + ' value'} min={parameter.min} max={parameter.max} step="any" value={parameter.value} disabled={busy || parameter.min === parameter.max} onFocus={() => capture(parameter.id, 'number')} onCommit={value => void setParameter(parameter.id, value, 'number')} />{parameter.unit && <small title={parameter.unit}>{parameter.unit}</small>}</span>
    </div>)}
    {parameters.length > pageSize && <div className="device-parameter-pages"><button aria-label={device.name + ' previous parameters'} disabled={busy || page === 0} onClick={() => setParameterPage(page - 1)}>‹</button><span>{page * pageSize + 1}–{Math.min(parameters.length, page * pageSize + pageSize)} of {parameters.length}</span><button aria-label={device.name + ' next parameters'} disabled={busy || (page + 1) * pageSize >= parameters.length} onClick={() => setParameterPage(page + 1)}>›</button></div>}
    {busy && showPendingStatus && <small className="device-hint" role="status" aria-label={device.name + ' parameter edit'}>Applying parameter edit…</small>}
  </div>;
}
