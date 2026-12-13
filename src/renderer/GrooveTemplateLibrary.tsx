import { useLayoutEffect, useRef, useState } from 'react';
import { GrooveTemplateLibrarySchema, MAX_GROOVE_TEMPLATES, MAX_GROOVE_TEMPLATE_NAME, type GrooveTemplateEntry, type GrooveTemplateLibraryDocument, type GrooveTemplateRequest, type GrooveTemplateSettings } from '../common/groove-templates';

type Snapshot = { library: GrooveTemplateLibraryDocument; capture: string };
type Candidate = { entry: GrooveTemplateEntry; draftVersion: number };
type Props = { settings?: GrooveTemplateSettings; draftHasValues: boolean; draftVersion: number; canLoad: boolean; disabled: boolean; isBlocked(): boolean; isDraftCurrent(): boolean; onLoad(settings: GrooveTemplateSettings): boolean };
const validName = (value: string) => value.length > 0 && value.length <= MAX_GROOVE_TEMPLATE_NAME && value === value.trim();
const sameSettings = (a: GrooveTemplateSettings | undefined, b: GrooveTemplateSettings) => Boolean(a && a.gridTicks === b.gridTicks && a.strength === b.strength && a.grooveOffsetsTicks.length === b.grooveOffsetsTicks.length && a.grooveOffsetsTicks.every((value, index) => value === b.grooveOffsetsTicks[index]));

/** Profile records never choose musical scope or dispatch an operation. */
export function GrooveTemplateLibrary(props: Props) {
  const [open, setOpen] = useState(false), [snapshot, setSnapshot] = useState<Snapshot>(), [selectedId, setSelectedId] = useState('');
  const [newName, setNewName] = useState(''), [renameName, setRenameName] = useState(''), [pending, setPending] = useState(false);
  const [needsReload, setNeedsReload] = useState(false), [message, setMessage] = useState(''), [candidate, setCandidate] = useState<Candidate>();
  const mounted = useRef(true), request = useRef<object | undefined>(undefined), viewEpoch = useRef(0), loadButton = useRef<HTMLButtonElement>(null);
  const renderedView = viewEpoch.current, data = useRef<Snapshot | undefined>(undefined), inputs = useRef({ selectedId: '', newName: '', renameName: '' }), reload = useRef(false), latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current = undefined; }; }, []);
  const blocked = () => !mounted.current || latest.current.disabled || latest.current.isBlocked() || Boolean(request.current);
  const currentView = () => viewEpoch.current === renderedView;
  const selected = snapshot?.library.entries.find(entry => entry.id === selectedId);
  const disabled = props.disabled || pending, ready = Boolean(snapshot && !needsReload);
  const duplicate = Boolean(snapshot?.library.entries.some(entry => entry.name === newName));
  const renameDuplicate = Boolean(snapshot?.library.entries.some(entry => entry.id !== selectedId && entry.name === renameName));
  const writable = Boolean(snapshot && Number.isSafeInteger(snapshot.library.revision + 1));
  const setInput = (field: keyof typeof inputs.current, value: string) => {
    if (blocked()) return;
    viewEpoch.current++; inputs.current[field] = value; setCandidate(undefined);
    if (field === 'newName') setNewName(value); else if (field === 'renameName') setRenameName(value); else {
      setSelectedId(value); const entry = data.current?.library.entries.find(item => item.id === value);
      inputs.current.renameName = entry?.name ?? ''; setRenameName(inputs.current.renameName);
    }
    setMessage('');
  };
  const accept = (next: Snapshot, action: GrooveTemplateRequest['action']) => {
    const oldEntry = data.current?.library.entries.find(entry => entry.id === inputs.current.selectedId);
    const editedRename = Boolean(oldEntry && inputs.current.renameName !== oldEntry.name);
    data.current = next; setSnapshot(next); viewEpoch.current++; setCandidate(undefined);
    const retained = next.library.entries.find(entry => entry.id === inputs.current.selectedId);
    if (!retained) { inputs.current.selectedId = ''; inputs.current.renameName = ''; setSelectedId(''); setRenameName(''); }
    else if (!editedRename || action === 'rename') { inputs.current.renameName = retained.name; setRenameName(retained.name); }
    if (action === 'save-as') { inputs.current.newName = ''; setNewName(''); }
  };
  const perform = async (packet: GrooveTemplateRequest) => {
    if (blocked() || (packet.action !== 'read' && (!currentView() || reload.current))) return;
    const owner = {}; request.current = owner; setPending(true); setCandidate(undefined);
    setMessage(packet.action === 'read' ? 'Reading profile templates…' : 'Saving the profile library…');
    try {
      const result = await window.aimuse.manageGrooveTemplates(structuredClone(packet));
      if (!mounted.current || request.current !== owner) return;
      if (!result || typeof result !== 'object') throw new Error('Unavailable library response.');
      if (!result.ok) {
        if (!['invalid', 'conflict', 'capacity', 'unavailable'].includes(result.code) || typeof result.message !== 'string' || result.message.length > 1000) throw new Error('Unavailable library response.');
        reload.current = true; setNeedsReload(true); setMessage(result.message + ' Reload the library before continuing.'); return;
      }
      if (typeof result.capture !== 'string' || !/^[a-f0-9]{64}$/.test(result.capture) || typeof result.changed !== 'boolean' || (result.warning !== undefined && typeof result.warning !== 'string')) throw new Error('Unavailable library response.');
      const next = { library: GrooveTemplateLibrarySchema.parse(result.library), capture: result.capture }; accept(next, packet.action);
      reload.current = Boolean(result.warning); setNeedsReload(reload.current);
      setMessage(result.warning ?? (packet.action === 'read' ? 'Profile templates loaded. Choose an entry to review; nothing is applied.' : result.changed ? 'Profile template library saved. The Groove draft and project are unchanged.' : 'The template already has those values. No library write was needed.'));
    } catch {
      if (mounted.current && request.current === owner) { reload.current = true; setNeedsReload(true); setMessage('The template library request was not confirmed. Your Groove draft is unchanged. Reload the library before continuing.'); }
    } finally {
      if (request.current === owner) { request.current = undefined; if (mounted.current) setPending(false); }
    }
  };
  const read = () => { if (!blocked()) void perform({ action: 'read' }); };
  const mutate = (action: 'save-as' | 'replace' | 'rename' | 'delete') => {
    if (blocked() || reload.current || !data.current) return;
    if (!currentView()) { setMessage('The library view changed. Review it and choose the action again.'); return; }
    const state = data.current, values = inputs.current, entry = state.library.entries.find(item => item.id === values.selectedId);
    if (action === 'save-as' || action === 'replace') {
      if (!latest.current.isDraftCurrent()) { setMessage('The Groove draft changed. Review its current settings before saving a template.'); return; }
      if (!latest.current.settings) { setMessage('Author all three valid Groove settings before saving a template.'); return; }
    }
    if (action === 'save-as') {
      if (!validName(values.newName) || !Number.isSafeInteger(state.library.revision + 1) || state.library.entries.length >= MAX_GROOVE_TEMPLATES) return;
      if (state.library.entries.some(item => item.name === values.newName)) { setMessage('That name already exists. Choose the saved entry and use explicit Replace, or enter another name.'); return; }
      void perform({ action, expectedCapture: state.capture, name: values.newName, settings: structuredClone(latest.current.settings!) }); return;
    }
    if (!entry) return;
    const target = { expectedCapture: state.capture, id: entry.id, expectedRevision: entry.revision };
    if (action === 'replace') {
      if (!sameSettings(latest.current.settings, entry.settings) && (!Number.isSafeInteger(state.library.revision + 1) || !Number.isSafeInteger(entry.revision + 1))) return;
      void perform({ action, ...target, settings: structuredClone(latest.current.settings!) });
    } else if (action === 'delete') {
      if (!Number.isSafeInteger(state.library.revision + 1)) return;
      void perform({ action, ...target });
    }
    else {
      if (!validName(values.renameName) || state.library.entries.some(item => item.id !== entry.id && item.name === values.renameName) || (values.renameName !== entry.name && (!Number.isSafeInteger(state.library.revision + 1) || !Number.isSafeInteger(entry.revision + 1)))) return;
      void perform({ action, ...target, name: values.renameName });
    }
  };
  const finishLoad = (value: Candidate) => {
    if (blocked() || reload.current || !currentView() || !latest.current.canLoad || !latest.current.isDraftCurrent() || value.draftVersion !== latest.current.draftVersion) { setCandidate(undefined); setMessage('The Groove draft changed or its source is unavailable. Review it and choose Load again.'); return; }
    if (!latest.current.onLoad(structuredClone(value.entry.settings))) { setCandidate(undefined); setMessage('The Groove draft changed or is busy. Review it before loading settings.'); return; }
    setCandidate(undefined); setMessage('Template timing copied into the local Groove draft. Review the new preview, then explicitly Apply or Save.');
    if (loadButton.current?.isConnected) loadButton.current.focus();
  };
  const load = () => {
    if (blocked() || reload.current || !currentView() || !latest.current.canLoad || !latest.current.isDraftCurrent()) return;
    const entry = data.current?.library.entries.find(item => item.id === inputs.current.selectedId); if (!entry) return;
    const value = { entry: structuredClone(entry), draftVersion: latest.current.draftVersion };
    if (latest.current.draftHasValues && !sameSettings(latest.current.settings, entry.settings)) { setCandidate(value); setMessage(''); }
    else finishLoad(value);
  };
  return <section className="groove-template-library" aria-label="Profile Groove templates" onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Enter' && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
    if ((event.key === 'Enter' || event.key === ' ') && event.repeat) event.preventDefault();
  }}>
    <button type="button" aria-label={open ? 'Close Groove template library' : 'Open Groove template library'} aria-expanded={open} aria-disabled={disabled} onClick={() => { if (blocked()) return; setCandidate(undefined); setOpen(!open); if (!open) read(); }}>Profile Groove templates {open ? '▴' : '▾'}</button>
    {open && <div className="groove-library-body">
      <p>Saved only in this AIMuse profile and reusable across its projects. Named templates are not included when sharing a project; applied Groove edits keep their own timing values.</p>
      <div className="groove-library-grid">
        <label>Saved Groove template<select aria-label="Saved Groove template" value={selectedId} disabled={disabled || !ready} onChange={event => setInput('selectedId', event.target.value)}><option value="">Choose a saved template…</option>{snapshot?.library.entries.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
        <label>New template name<input aria-label="New Groove template name" value={newName} maxLength={MAX_GROOVE_TEMPLATE_NAME} disabled={disabled} onChange={event => setInput('newName', event.target.value)} /></label>
      </div>
      <div className="groove-library-actions">
        <button type="button" aria-label="Reload Groove template library" aria-disabled={disabled} onClick={read}>Reload library</button>
        <button type="button" aria-label="Save Groove template as" aria-disabled={disabled || !ready || !writable || !props.settings || !validName(newName) || duplicate || (snapshot?.library.entries.length ?? 0) >= MAX_GROOVE_TEMPLATES} onClick={() => mutate('save-as')}>Save as new template</button>
      </div>
      {duplicate && <p>That name already exists. Choose its entry for explicit Replace or use another name.</p>}
      {snapshot && !snapshot.library.entries.length && <p>No saved templates in this profile. No pattern is selected automatically.</p>}
      {snapshot && snapshot.library.entries.length >= MAX_GROOVE_TEMPLATES && <p>The library is full. Replace or delete an entry before saving another.</p>}
      {snapshot && !writable && <p>The library reached its edit limit. Read-only template loading remains available.</p>}
      {!props.settings && <p>Author complete valid grid, offsets and strength to save current settings as a template.</p>}
      {selected && <div className="groove-library-selection">
        <p className="groove-library-name">Saved template: <strong>{selected.name}</strong></p>
        <dl className="groove-library-values"><div><dt>Grid ticks</dt><dd>{selected.settings.gridTicks}</dd></div><div><dt>Offsets in ticks</dt><dd>{selected.settings.grooveOffsetsTicks.join(', ')}</dd></div><div><dt>Strength</dt><dd>{selected.settings.strength}</dd></div></dl>
        <div className="groove-library-actions">
          <button ref={loadButton} type="button" aria-label="Load Groove template settings" aria-disabled={disabled || !ready || !props.canLoad} onClick={load}>Load settings into Groove draft</button>
          <button type="button" aria-label="Replace saved Groove template" aria-disabled={disabled || !ready || !props.settings || (!sameSettings(props.settings, selected.settings) && (!writable || !Number.isSafeInteger(selected.revision + 1)))} onClick={() => mutate('replace')}>Replace saved settings</button>
          <button type="button" aria-label="Delete saved Groove template" aria-disabled={disabled || !ready || !writable} onClick={() => mutate('delete')}>Delete saved template</button>
        </div>
        {!props.canLoad && <p>Choose and capture current Groove sources before loading settings. Loading never chooses notes or scope.</p>}
        <label>Rename selected template<input aria-label="Rename Groove template" value={renameName} maxLength={MAX_GROOVE_TEMPLATE_NAME} disabled={disabled || !ready} onChange={event => setInput('renameName', event.target.value)} /></label>
        <button type="button" aria-label="Rename saved Groove template" aria-disabled={disabled || !ready || !validName(renameName) || renameDuplicate || (renameName !== selected.name && (!writable || !Number.isSafeInteger(selected.revision + 1)))} onClick={() => mutate('rename')}>Rename saved template</button>
        {renameDuplicate && <p>Another template already uses that name.</p>}
      </div>}
      {candidate && <div role="group" aria-label="Replace Groove timing draft" className="groove-library-confirm">
        <p>Replace the current Groove timing settings with <strong>{candidate.entry.name}</strong>? Your note scope and captured sources stay chosen. Nothing is applied.</p>
        <p>Grid {candidate.entry.settings.gridTicks}; offsets {candidate.entry.settings.grooveOffsetsTicks.join(', ')}; strength {candidate.entry.settings.strength}.</p>
        <div className="groove-library-actions"><button type="button" aria-label="Replace current Groove draft settings" aria-disabled={disabled || !ready || !props.canLoad} onClick={() => finishLoad(candidate)}>Replace current timing settings</button><button type="button" aria-label="Keep current Groove draft settings" onClick={() => { setCandidate(undefined); if (loadButton.current?.isConnected) loadButton.current.focus(); }}>Keep current draft</button></div>
      </div>}
      {message && <p role="status" aria-label="Groove template library status">{message}</p>}
    </div>}
  </section>;
}
