import { SYNTH_DECAY_PARAMETER, SYNTH_SECOND_OSCILLATOR_PARAMETERS, SYNTH_SUSTAIN_PARAMETER } from '../../packages/core/src/synth-parameters';
import { SOUNDFONT_GAIN_PARAMETER } from '../../packages/core/src/soundfont-parameters';
import { SAMPLER_PARAMETERS } from '../../packages/core/src/sampler-parameters';
import { DRUM_RACK_GAIN_PARAMETER } from '../../packages/core/src/drum-rack-parameters';
import { JobResultDetails } from './JobResultDetails';
import { TrackBounceAction } from './TrackBounceAction';
import { TrackBounceOriginDetails } from './TrackBounceDetails';
import { ActiveVariantRenderOriginDetails } from './ActiveVariantRenderDetails';
import { ProjectOpenJobDetails } from './ProjectOpenJobDetails';
import { PluginJobDetails } from './PluginJobDetails';
import { MediaImportJobDetails } from './MediaImportJobDetails';
import { JobAttribution } from './JobAttribution';
import { CheckpointList } from './CheckpointList';
import { ActivityHistory } from './ActivityHistory';
import { JobBrowser } from './JobBrowser';
import { RetainedExportReports } from './RetainedExportReports';
import type { useJobActions } from './use-job-actions';
import { TrackProperties } from './TrackProperties';
import { ClipTakeLane } from './ClipTakeLane';
import { DeviceParameters } from './DeviceParameters';
import { EffectSettingsCopy } from './EffectSettingsCopy';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import { SfxDeliverableCard } from './SfxDeliverableCard';
import { LyricsEditor } from './LyricsEditor';
import { ProjectNameEditor } from './ProjectNameEditor';
import { MediaRenderControls } from './MediaRenderControls';
import type { useProjectMediaRender } from './use-project-media-render';
import type { ExportSelection } from './audio-export-options';
import { MarkerRow, SectionRow } from './StructureRows';
import { TempoEditor } from './TempoEditor';
import { MeterEditor } from './MeterEditor';
import type { useProjectInsertion } from './use-project-insertion';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import type { useProjectNameEditing } from './use-project-name-editing';
import { SoundFontControls } from './SoundFontControls';
import { SynthControls } from './SynthControls';
import { CompressorControls } from './CompressorControls';
import { SamplerControls } from './SamplerControls';
import { DrumRackControls } from './DrumRackControls';
import { ClipOperations } from './ClipOperations';
import { useEffect, useRef, useState } from 'react';
import { useMediaPreview } from './use-media-preview';
import {
  Activity, AudioLines, Bot, ChevronDown, Clock3, Database, Download,
  FileAudio, FolderKanban, HardDrive, Layers3, Music2, PlugZap, RefreshCw,
  Search, ShieldAlert, SlidersHorizontal, Square,
} from 'lucide-react';
import type { AIMuseProject, AsyncJob, BuiltinDeviceKind, Device, Marker, MediaAsset, PluginDescriptor, ProjectTransaction, SongSection, TransportState } from '@aimuse/core';
import type { AgentPresence, McpConnectionInfo, ProjectTab, TimelineSelection } from '../common/contracts';
import { entity, transaction, type UiEditOptions } from './editor-helpers';
import { RENDERED_BUILTINS } from '../common/render-capabilities';

export type BrowserTab = 'media' | 'instruments' | 'effects' | 'plugins' | 'sfx';
export type RightTab = 'inspector' | 'structure' | 'activity' | 'jobs' | 'agents';

const instruments: Array<{ kind: BuiltinDeviceKind; name: string; detail: string; glyph: string }> = [
  { kind: 'soundfont', name: 'SoundFont', detail: 'Piano · strings · bass · drums · 287 presets', glyph: '♫' },
  { kind: 'sampler', name: 'Sampler', detail: 'Imported WAV · root note · attack / release', glyph: 'S' },
  { kind: 'drum-rack', name: 'Drum Rack', detail: 'Imported WAV pads · one-shots · note mapping', glyph: '▦' },
  { kind: 'subtractive-synth', name: 'Muse Synth', detail: 'Sine · saw · square · resonant low-pass', glyph: '∿' },
];
const effectDefinitions: Array<{ kind: BuiltinDeviceKind; name: string; category: string }> = [
  { kind: 'utility', name: 'Utility', category: 'Utility' }, { kind: 'eq', name: 'Three-band EQ', category: 'Tone' },
  { kind: 'compressor', name: 'Compressor', category: 'Dynamics' }, { kind: 'gate', name: 'Gate', category: 'Dynamics' },
  { kind: 'saturator', name: 'Saturator', category: 'Color' }, { kind: 'chorus', name: 'Chorus', category: 'Modulation' },
  { kind: 'delay', name: 'Delay', category: 'Space' }, { kind: 'reverb', name: 'Algorithmic Reverb', category: 'Space' },
  { kind: 'limiter', name: 'Sample-peak Limiter', category: 'Dynamics' }, { kind: 'analyzer', name: 'Spectrum & Loudness', category: 'Metering' },
];

const effects = effectDefinitions.map((effect) => ({ ...effect, category: RENDERED_BUILTINS.some((kind) => kind === effect.kind) ? effect.category : 'Audio rendering unavailable' }));

interface LeftBrowserProps {
  project: AIMuseProject;
  jobs: AsyncJob[];
  plugins: PluginDescriptor[];
  tab: BrowserTab;
  onTab(tab: BrowserTab): void;
  onImport(): void;
  importingMedia: boolean;
  mediaRender: ReturnType<typeof useProjectMediaRender>;
  renderSelection?: ExportSelection;
  renderTrackIds?: readonly string[];
  onRenderMedia(selection?: ExportSelection, trackIds?: readonly string[]): void;
  onShowRenderJobs(): void;
  onRefreshRenderStatus(): void;
  onPlaceAsset(asset: MediaAsset): void;
  placingMedia: boolean;
  audioPlacementStatus: string;
  placementHint: string;
  onAddDevice(kind: BuiltinDeviceKind): void;
  creatingDevices: boolean;
  deviceCreationStatus: string;
  onScanPlugins(): void;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onCreateSfx(): void;
  creatingSfx: boolean;
  sfxCreationStatus: string;
  notify(message: string): void;
}

const browserTabs: Array<{ id: BrowserTab; label: string; icon: typeof FileAudio }> = [
  { id: 'media', label: 'Media', icon: FileAudio },
  { id: 'instruments', label: 'Instruments', icon: Music2 }, { id: 'effects', label: 'Effects', icon: SlidersHorizontal },
  { id: 'plugins', label: 'Plug-ins', icon: PlugZap }, { id: 'sfx', label: 'SFX', icon: Layers3 },
];

function loopPreviewId(asset: MediaAsset): string | undefined {
  return ['audio', 'audition'].includes(asset.kind) && asset.mimeType === 'audio/wav' && asset.sampleLoop?.startFrame === 0 && Number.isSafeInteger(asset.durationSamples) && asset.durationSamples! > 0 && asset.sampleLoop.endFrame === asset.durationSamples ? `asset:${asset.id}:loop:${asset.sha256}:${asset.durationSamples}` : undefined;
}

function MediaBrowser({ project, onImport, importingMedia, onPlaceAsset, placingMedia, audioPlacementStatus, placementHint, query, playingId, onPreview }: Pick<LeftBrowserProps, 'project' | 'onImport' | 'importingMedia' | 'onPlaceAsset' | 'placingMedia' | 'audioPlacementStatus' | 'placementHint'> & { query: string; playingId?: string; onPreview(id: string, url: string, loop?: boolean): void }) {
  const [location, setLocation] = useState<'project' | 'cache'>('project');
  const allAssets = Object.values(project.assets).filter((asset) => asset.kind === 'midi' || asset.mimeType.startsWith('audio/'));
  const assets = allAssets.filter((asset) => (location === 'project' || asset.storage === 'managed-cache') && (!query || `${asset.name} ${asset.kind} ${asset.mimeType}`.toLowerCase().includes(query)));
  return <div className="browser-section" aria-busy={placingMedia || importingMedia}><div className="section-heading"><span>Project media</span><button disabled={importingMedia} onClick={onImport}>Import</button></div>{audioPlacementStatus && <p className="browser-creation-status" role="status" aria-label="Audio placement">{audioPlacementStatus}</p>}{assets.length ? assets.map((asset) => <AssetRow key={asset.id} projectId={project.id} asset={asset} playing={playingId === `asset:${asset.id}`} loopPlaying={Boolean(loopPreviewId(asset) && playingId === loopPreviewId(asset))} onPreview={onPreview} onPlace={() => onPlaceAsset(asset)} placing={placingMedia} placementHint={placementHint} />) : allAssets.length ? <span className="muted-copy">No media matches this view.</span> : <BrowserEmpty icon={<FileAudio size={25} />} title="No media yet" detail="Import WAV, FLAC, MP3, AAC, OGG, MIDI, or SF2. Use + to place WAV in the arrangement." action="Import media" disabled={importingMedia} onAction={onImport} />}<div className="browser-subhead">Locations</div><button className={`location-row ${location === 'project' ? 'active' : ''}`} onClick={() => setLocation('project')}><FolderKanban size={15} /> Project files <span>{allAssets.length}</span></button><button className={`location-row ${location === 'cache' ? 'active' : ''}`} onClick={() => setLocation('cache')}><HardDrive size={15} /> Managed cache <span>{allAssets.filter((asset) => asset.storage === 'managed-cache').length}</span></button></div>;
}

function AssetRow({ projectId, asset, playing, loopPlaying, onPreview, onPlace, placing, placementHint }: { projectId: string; asset: MediaAsset; playing: boolean; loopPlaying: boolean; onPreview(id: string, url: string, loop?: boolean): void; onPlace(): void; placing: boolean; placementHint: string }) {
  const duration = asset.durationSamples && asset.sampleRate ? asset.durationSamples / asset.sampleRate : undefined;
  const loopId = loopPreviewId(asset);
  const loopDescription = asset.sampleLoop ? `Embedded forward infinite loop: source frames ${asset.sampleLoop.startFrame}–${asset.sampleLoop.endFrame}, end excluded. Playback uses the current source settings.` : undefined;
  const cueDescription = asset.sampleCues?.length ? `${asset.sampleCues.length} imported source ${asset.sampleCues.length === 1 ? 'cue' : 'cues'}. Select the Audio editor to choose a cue as the source start.` : undefined;
  const sourceDescription = [loopDescription, cueDescription].filter(Boolean).join(' ') || undefined;
  const content = <><span className={`asset-icon ${asset.kind}`}><AudioLines size={15} /></span><span><strong>{asset.name}</strong><small>{asset.kind.toUpperCase()} {duration ? `· ${duration.toFixed(1)} s` : ''}</small>{asset.sampleLoop && <small title={loopDescription}>Loop {asset.sampleLoop.startFrame}–{asset.sampleLoop.endFrame} frames</small>}{asset.sampleCues?.length ? <small title={cueDescription}>{asset.sampleCues.length} source {asset.sampleCues.length === 1 ? 'cue' : 'cues'}</small> : null}</span><em>{playing ? '■' : asset.channels ? `${asset.channels}ch` : ''}</em></>;
  return asset.kind !== 'soundfont' && asset.mimeType.startsWith('audio/') ? <><div className="asset-entry"><button className={`asset-row ${playing ? 'active' : ''}`} onClick={() => onPreview(`asset:${asset.id}`, window.aimuse.mediaUrl(projectId, asset.id))} aria-label={`${playing ? 'Stop' : 'Preview'} ${asset.name}`} aria-pressed={playing} aria-description={sourceDescription} title={playing ? 'Stop preview' : 'Preview audio'}>{content}</button>{loopId && <button className={`asset-place asset-loop ${loopPlaying ? 'active' : ''}`} aria-label={`${loopPlaying ? 'Stop loop preview' : 'Loop preview'} ${asset.name}`} aria-pressed={loopPlaying} title={loopPlaying ? 'Stop repeating this preview' : 'Repeat the full-source embedded loop until stopped'} onClick={() => onPreview(loopId, window.aimuse.mediaUrl(projectId, asset.id), true)}>{loopPlaying ? '■' : '↻'}</button>}{(asset.kind === 'audio' || asset.kind === 'audition') && <button className="asset-place" aria-label={`Place ${asset.name}`} disabled={placing || asset.mimeType !== 'audio/wav'} title={asset.mimeType === 'audio/wav' ? placementHint : 'Convert to WAV before arranging this audio'} onClick={onPlace}>＋</button>}</div><ActiveVariantRenderOriginDetails asset={asset} /><TrackBounceOriginDetails asset={asset} /></> : <div className="asset-row" title={asset.kind === 'soundfont' ? 'Select this library in a SoundFont instrument' : 'MIDI is placed in the arrangement when imported'}>{content}</div>;
}

function DeviceBrowser({ entries, onAdd, query, creatingDevices, deviceCreationStatus }: Pick<LeftBrowserProps, 'creatingDevices' | 'deviceCreationStatus'> & { entries: typeof instruments | typeof effects; onAdd(kind: BuiltinDeviceKind): void; query: string }) {
  const filtered = entries.filter((entry) => !query || `${entry.name} ${'detail' in entry ? entry.detail : entry.category}`.toLowerCase().includes(query));
  return <div className="browser-section device-browser" aria-busy={creatingDevices}><div className="section-heading"><span>Built into AIMuse</span><small>{filtered.length}</small></div>{deviceCreationStatus && <p className="browser-creation-status" role="status" aria-label="Device creation">{deviceCreationStatus}</p>}{filtered.map((entry) => <button className="device-row" key={entry.kind} disabled={creatingDevices} onClick={(event) => { if (event.detail <= 1) onAdd(entry.kind); }}><span className="device-glyph">{'glyph' in entry ? entry.glyph : <SlidersHorizontal size={15} />}</span><span><strong>{entry.name}</strong><small>{'detail' in entry ? entry.detail : entry.category}</small></span><em>＋</em></button>)}{!filtered.length && <span className="muted-copy">No devices match this search.</span>}<p className="browser-tip">Click to add to the selected track.</p></div>;
}

function PluginBrowser({ plugins, onScanPlugins, query }: Pick<LeftBrowserProps, 'plugins' | 'onScanPlugins'> & { query: string }) {
  const filtered = plugins.filter((plugin) => !query || `${plugin.name} ${plugin.vendor} ${plugin.format}`.toLowerCase().includes(query));
  return <div className="browser-section"><div className="section-heading"><span>VST3 & CLAP · Planned</span><button disabled title="Third-party plug-in hosting is planned for a later release" onClick={onScanPlugins}><RefreshCw size={12} /> Scan</button></div>{filtered.length ? filtered.map((plugin) => <div className={`plugin-row ${plugin.quarantined ? 'quarantined' : ''}`} key={plugin.id}><span><PlugZap size={15} /></span><div><strong>{plugin.name}</strong><small>{plugin.vendor} · {plugin.format.toUpperCase()}</small></div>{plugin.quarantined && <ShieldAlert size={14} />}</div>) : plugins.length ? <span className="muted-copy">No plug-ins match this search.</span> : <BrowserEmpty icon={<PlugZap size={25} />} title="Plug-in hosting is planned" action="Available in a future release" detail="Use the built-in instruments, SoundFonts and supported effects. Third-party VST3 and CLAP processing will arrive in a later release." />}</div>;
}

function SfxBrowser({ project, onCreateSfx, creatingSfx, sfxCreationStatus, onApply, mediaRender, onShowRenderJobs, onRefreshRenderStatus, query }: Pick<LeftBrowserProps, 'project' | 'onCreateSfx' | 'creatingSfx' | 'sfxCreationStatus' | 'onApply' | 'mediaRender' | 'onShowRenderJobs' | 'onRefreshRenderStatus'> & { query: string }) {
  const allDeliverables = Object.values(project.sfxDeliverables);
  const deliverables = allDeliverables.filter((item) => !query || `${item.name} ${item.tags.join(' ')}`.toLowerCase().includes(query));
  return <div className="browser-section" aria-busy={creatingSfx}><div className="section-heading"><span>Deliverables</span><button disabled={creatingSfx} onClick={onCreateSfx}>＋ New</button></div>{sfxCreationStatus && <p role="status" aria-live="polite">{sfxCreationStatus}</p>}{deliverables.length ? deliverables.map((item) => <SfxDeliverableCard key={`${project.id}:${item.id}`} project={project} item={item} onApply={onApply} mediaRender={mediaRender} />) : allDeliverables.length ? <span className="muted-copy">No deliverables match this search.</span> : <BrowserEmpty icon={<Layers3 size={25} />} title="No SFX deliverables" detail="Mark timeline ranges for named one-shots, loops, and deterministic randomized batch variations." action="Create from selection" disabled={creatingSfx} onAction={onCreateSfx} />}{mediaRender.status && <p className="deliverable-hint" role="status" aria-label="SFX preview render status" aria-live="polite">{mediaRender.status}</p>}{mediaRender.status && <button onClick={onShowRenderJobs}>Preview jobs</button>}{mediaRender.awaitingObservation && <button onClick={onRefreshRenderStatus}>Refresh preview status</button>}</div>;
}

function BrowserEmpty({ icon, title, detail, action, onAction, disabled }: { icon: React.ReactNode; title: string; detail: string; action: string; onAction?: () => void; disabled?: boolean }) {
  return <div className="browser-empty"><span>{icon}</span><strong>{title}</strong><p>{detail}</p>{onAction ? <button disabled={disabled} onClick={onAction}>{action}</button> : <small className="empty-status">{action}</small>}</div>;
}

export function LeftBrowser(props: LeftBrowserProps) {
  const [query, setQuery] = useState('');
  useEffect(() => {
    // A search is scoped to the visible catalog; carrying it into another tab
    // makes a correctly routed Insert action appear to have no results.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuery('');
  }, [props.tab]);
  const normalizedQuery = query.trim().toLowerCase();
  const preview = useMediaPreview(props.project.id, Object.entries(props.project.assets).flatMap(([id, asset]) => { const loopId = loopPreviewId(asset); return [`asset:${id}`, ...(loopId ? [loopId] : [])]; }), props.notify);
  return <aside id="studio-browser" className="left-browser" aria-label="Studio browser"><nav className="browser-tabs" aria-label="Browser views">{browserTabs.map(({ id, label, icon: Icon }) => <button key={id} className={props.tab === id ? 'active' : ''} aria-pressed={props.tab === id} onClick={() => props.onTab(id)} title={label}><Icon size={17} /><span>{label}</span></button>)}</nav><div className="browser-main"><div className="browser-title"><strong>{browserTabs.find((entry) => entry.id === props.tab)?.label}</strong><span><ChevronDown size={14} /></span></div><label className="browser-search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${props.tab}`} aria-label={`Search ${props.tab}`} /></label>{props.tab === 'media' && <><MediaBrowser project={props.project} onImport={props.onImport} importingMedia={props.importingMedia} onPlaceAsset={props.onPlaceAsset} placingMedia={props.placingMedia} audioPlacementStatus={props.audioPlacementStatus} placementHint={props.placementHint} query={normalizedQuery} playingId={preview.playingId} onPreview={preview.toggle} /><MediaRenderControls rendering={props.mediaRender} selection={props.renderSelection} trackIds={props.renderTrackIds} trackNames={props.renderTrackIds?.map(id => props.project.tracks[id]?.name ?? id)} onRender={props.onRenderMedia} onShowJobs={props.onShowRenderJobs} onRefresh={props.onRefreshRenderStatus} /></>}{props.tab === 'instruments' && <DeviceBrowser entries={instruments} onAdd={props.onAddDevice} creatingDevices={props.creatingDevices} deviceCreationStatus={props.deviceCreationStatus} query={normalizedQuery} />}{props.tab === 'effects' && <DeviceBrowser entries={effects} onAdd={props.onAddDevice} creatingDevices={props.creatingDevices} deviceCreationStatus={props.deviceCreationStatus} query={normalizedQuery} />}{props.tab === 'plugins' && <PluginBrowser plugins={props.plugins} onScanPlugins={props.onScanPlugins} query={normalizedQuery} />}{props.tab === 'sfx' && <SfxBrowser {...props} query={normalizedQuery} />}</div></aside>;
}

interface RightSidebarProps {
  projectNameEditing: ReturnType<typeof useProjectNameEditing>;
  trackCommands: ReturnType<typeof useProjectEntityCommands>;
  deviceCommands: ReturnType<typeof useProjectEntityCommands>;
  cueCommands: ReturnType<typeof useProjectEntityCommands>;
  project: AIMuseProject;
  projects: ProjectTab[];
  selection?: TimelineSelection;
  jobs: AsyncJob[];
  transportStatus?: TransportState['status'];
  mcp: McpConnectionInfo;
  tab: RightTab;
  onTab(tab: RightTab): void;
  onApply: (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>;
  markerInsertion: ReturnType<typeof useProjectInsertion>;
  sectionInsertion: ReturnType<typeof useProjectInsertion>;
  jobActions: ReturnType<typeof useJobActions>;
  onCheckpoint(): void;
  checkpointPending: boolean;
  checkpointRestorePending: boolean;
  onRestoreCheckpoint(checkpointId: string): void;
  agentStop: ReturnType<typeof useProjectInsertion>;
  onStopAgents(): void;
  onConnectAgent(): void;
  onBrowseDevices(trackId: string): void;
  notify(message: string): void;
}

const rightTabs: Array<{ id: RightTab; label: string; icon: typeof Activity }> = [{ id: 'inspector', label: 'Inspector', icon: SlidersHorizontal }, { id: 'structure', label: 'Song', icon: Music2 }, { id: 'activity', label: 'Activity', icon: Activity }, { id: 'jobs', label: 'Jobs', icon: Clock3 }, { id: 'agents', label: 'Agents', icon: Bot }];

function Inspector({ project, selection, onApply, onBrowseDevices, notify, deviceCommands, trackCommands, cueCommands, transportStatus }: Pick<RightSidebarProps, 'cueCommands' | 'trackCommands' | 'deviceCommands' | 'project' | 'selection' | 'onApply' | 'onBrowseDevices' | 'notify' | 'transportStatus'>) {
  const track = selection?.trackIds[0] ? project.tracks[selection.trackIds[0]] : undefined;
  const clip = selection?.clipIds[0] ? project.clips[selection.clipIds[0]] : undefined;
  if (!track) return <BrowserEmpty icon={<SlidersHorizontal size={25} />} title="Select a track or clip" detail="Adjust its sound, timing and routing here." action="Inspector" />;
  return <div className="inspector"><div className="inspector-object"><span style={{ background: track.color }} /><div><strong>{clip?.name ?? track.name}</strong><small>{clip ? `${clip.kind} clip` : `${track.kind} track`} · r{clip?.revision ?? track.revision}</small></div></div>{clip && selection!.clipIds.length > 1 && <div className="property-group"><small className="device-hint track-selection-note" role="note" aria-label="Selected clips">{selection!.clipIds.length} clips selected for range. Editing {clip.name}.</small></div>}{clip && <ClipOperations key={`${project.id}:${clip.id}`} project={project} clip={clip} onApply={onApply} />}{clip && <ClipTakeLane key={`take:${project.id}:${clip.id}`} project={project} clip={clip} commands={trackCommands} onApply={onApply} />}{selection!.trackIds.length > 1 && <div className="property-group"><small className="device-hint track-selection-note" role="note" aria-label="Selected tracks">{selection!.trackIds.length} tracks selected. Editing {track.name}.</small></div>}{selection?.trackIds.length === 1 && selection.clipIds.length === 0 && (track.kind === 'audio' || track.kind === 'instrument') && <TrackBounceAction key={JSON.stringify([project.id, project.createdAt, track.id, track.createdAt])} project={project} track={track} transportStatus={transportStatus} disabled={trackCommands.busy(track.id)} />}<TrackProperties commands={trackCommands} key={project.id + ":" + track.id} project={project} track={track} onApply={onApply} notify={notify} /><div className="property-group"><div className="property-heading">Devices <button onClick={() => onBrowseDevices(track.id)} aria-label={`Add device to ${track.name}`}>＋</button></div>{track.deviceIds.map((deviceId) => { const device = project.devices[deviceId]; return device ? <DeviceCard key={project.id + ":" + device.id} project={project} device={device} onApply={onApply} notify={notify} commands={deviceCommands} cueCommands={cueCommands} /> : null; })}{track.deviceIds.length === 0 && <button className="empty-device-slot" onClick={() => onBrowseDevices(track.id)}>＋ Add instrument or effect</button>}</div></div>;
}

function StructurePanel({ project, selection, onApply, markerInsertion, sectionInsertion }: Pick<RightSidebarProps, 'project' | 'selection' | 'onApply' | 'markerInsertion' | 'sectionInsertion'>) {
  const selectionStart = Math.max(0, Math.round(selection?.startTick ?? 0));
  const selectionEnd = Math.max(selectionStart + project.settings.ppq, Math.round(selection?.endTick ?? selectionStart + project.settings.ppq * 4));
  const addMarker = () => void markerInsertion.submit(() => {
    const marker: Marker = { ...entity('marker'), tick: selectionStart, name: `Marker ${project.markerOrder.length + 1}`, color: '#14b8a6', kind: 'marker' };
    return onApply(transaction(project, `Add ${marker.name}`, [{ kind: 'marker.add', marker }]));
  });
  const addSection = () => void sectionInsertion.submit(() => {
    const section: SongSection = { ...entity('section'), name: `Section ${project.sectionOrder.length + 1}`, startTick: selectionStart, endTick: selectionEnd, color: '#f59e0b', energy: 0.5 };
    return onApply(transaction(project, `Add ${section.name}`, [{ kind: 'section.add', section }]));
  });
  return <div className="structure-panel"><div className="structure-summary"><strong>Song structure</strong><small>Selection {selectionStart}–{selectionEnd} ticks</small></div><TempoEditor key={`tempo:${project.id}`} project={project} selectionStart={selectionStart} onApply={onApply} /><MeterEditor key={`meter:${project.id}`} project={project} selectionStart={selectionStart} onApply={onApply} /><section aria-busy={markerInsertion.busy}><div className="section-heading"><span>Markers</span><button disabled={markerInsertion.busy} onClick={addMarker}>＋ At selection</button></div>{markerInsertion.status && <p role="status" aria-live="polite">{markerInsertion.status}</p>}{project.markerOrder.map(id => <MarkerRow key={`${project.id}:${id}`} project={project} marker={project.markers[id]} onApply={onApply} />)}{!project.markerOrder.length && <p className="muted-copy">No markers. Add one at the selected range start.</p>}</section><section aria-busy={sectionInsertion.busy}><div className="section-heading"><span>Sections</span><button disabled={sectionInsertion.busy} onClick={addSection}>＋ From selection</button></div>{sectionInsertion.status && <p role="status" aria-live="polite">{sectionInsertion.status}</p>}{project.sectionOrder.map(id => <SectionRow key={`${project.id}:${id}`} project={project} section={project.sections[id]} onApply={onApply} />)}{!project.sectionOrder.length && <p className="muted-copy">No sections. Create one from the selected timeline range.</p>}</section>{project.kind === 'song' && <LyricsEditor key={`lyrics:${project.id}`} project={project} onApply={onApply} />}</div>;
}

export function DeviceCard({ project, device, onApply, notify, commands, cueCommands }: { commands: RightSidebarProps['deviceCommands']; cueCommands: RightSidebarProps['cueCommands']; project: AIMuseProject; device: Device; onApply: RightSidebarProps['onApply']; notify: RightSidebarProps['notify'] }) {
  const edits = useCapturedEntityEdits(project, device, 'Device', (edit, options) => commands.submit(device.id, () => onApply(edit, options)));
  const deviceBusy = edits.busy || commands.busy(device.id);
  const busy = deviceBusy || Boolean(device.builtinKind === 'sampler' && device.sampler && cueCommands.busy(device.sampler.assetId)); const status = commands.status(device.id);
  const applyDevice = (edit: ProjectTransaction) => edits.submit(undefined, () => edit);
  const isSynth = device.format === 'builtin' && device.builtinKind === 'subtractive-synth';
  const knownParameters = isSynth ? { ...device.parameters, decay: device.parameters.decay ?? SYNTH_DECAY_PARAMETER, sustain: device.parameters.sustain ?? SYNTH_SUSTAIN_PARAMETER }
    : device.format === 'builtin' && device.builtinKind === 'soundfont' ? { ...device.parameters, gain: device.parameters.gain ?? SOUNDFONT_GAIN_PARAMETER }
    : device.format === 'builtin' && device.builtinKind === 'sampler' ? { ...SAMPLER_PARAMETERS, ...device.parameters }
    : device.format === 'builtin' && device.builtinKind === 'drum-rack' ? { ...device.parameters, gain: device.parameters.gain ?? DRUM_RACK_GAIN_PARAMETER } : device.parameters;
  const parameters = Object.values(knownParameters).filter(parameter => !isSynth || parameter.id !== 'waveform' && !Object.hasOwn(SYNTH_SECOND_OSCILLATOR_PARAMETERS, parameter.id));
  const pageSize = isSynth ? 6 : 4;
  const track = project.tracks[device.trackId]; const index = track.deviceIds.indexOf(device.id);
  const move = (offset: number) => void applyDevice(transaction(project, `Move ${device.name} ${offset < 0 ? 'earlier' : 'later'}`, [{ kind: 'device.move', deviceId: device.id, trackId: track.id, index: index + offset, expectedRevision: device.revision, expectedDestinationOrder: [...track.deviceIds] }]));
  const remove = () => void applyDevice(transaction(project, `Remove ${device.name}`, [{ kind: 'device.delete', deviceId: device.id, expectedRevision: device.revision }]));
  return <div className={`device-card ${device.bypassed ? 'bypassed' : ''}`} aria-busy={busy}><fieldset className="device-command-fields" aria-label={device.name + ' controls'} disabled={busy}><div className="device-card-title"><button className={device.bypassed ? '' : 'on'} onClick={() => void applyDevice(transaction(project, `Toggle ${device.name}`, [{ kind: 'device.update', deviceId: device.id, changes: { bypassed: !device.bypassed }, expectedRevision: device.revision }]))} aria-label={`${device.bypassed ? 'Enable' : 'Bypass'} ${device.name}`} /><strong>{device.name}</strong><small>{device.format}</small><ChevronDown size={12} /></div><div className="device-actions"><button disabled={index <= 0} aria-label={`Move ${device.name} earlier`} onClick={() => move(-1)}>↑ Earlier</button><button disabled={index < 0 || index >= track.deviceIds.length - 1} aria-label={`Move ${device.name} later`} onClick={() => move(1)}>↓ Later</button><button aria-label={`Remove ${device.name}`} title="Remove this device and its automation/sidechain routes. Undo restores them." onClick={remove}>Remove</button></div>{device.builtinKind === 'soundfont' && <SoundFontControls project={project} device={device} onApply={applyDevice} />}{device.builtinKind === 'subtractive-synth' && <SynthControls project={project} device={device} onApply={applyDevice} notify={notify} />}{device.builtinKind === 'sampler' && <SamplerControls project={project} device={device} onApply={applyDevice} onCueApply={onApply} cueCommands={cueCommands} disabled={deviceBusy} />}{device.builtinKind === 'drum-rack' && <DrumRackControls project={project} device={device} onApply={applyDevice} />}{device.format === 'builtin' && device.builtinKind === 'compressor' && <CompressorControls project={project} device={device} onApply={applyDevice} />}{device.builtinKind === 'eq' && <p className="device-hint">120 Hz low shelf · 1 kHz mid · 6 kHz high shelf</p>}{device.builtinKind === 'reverb' && <p className="device-hint">Use Mix 1 on returns. Extend the export range to include the tail.</p>}{device.builtinKind === 'saturator' && <p className="device-hint">Drive adds soft clipping, even at 0 dB. No oversampling; high drive can alias. Mix 0 is dry.</p>}{device.builtinKind === 'gate' && <p className="device-hint">Both channels open together. A 1 ms opening ramp can soften transients.</p>}{device.builtinKind === 'delay' && <p className="device-hint">Feedback can raise peaks. Extend the export range to keep repeats.</p>}{device.builtinKind === 'chorus' && <p className="device-hint">Mix 1 gives only the moving delay. Depth 0 keeps a fixed 15 ms delay.</p>}{device.builtinKind === 'limiter' && <p className="device-hint">Sample peaks only. Later gain/export normalization can exceed this insert ceiling. Heavy limiting can distort.</p>}<DeviceParameters project={project} device={device} parameters={parameters} pageSize={pageSize} onApply={applyDevice} notify={notify} showPendingStatus={false} /></fieldset><EffectSettingsCopy key={JSON.stringify([project.id, project.createdAt, device.id, device.createdAt, device.trackId, project.tracks[device.trackId]?.createdAt])} project={project} device={device} disabled={busy} isPending={() => commands.isPending(device.id)} onApply={applyDevice} />{status && <p className="device-hint" role="status" aria-label={device.name + ' edit'}>{status}</p>}</div>;
}

function ActivityPanel({ project, onRestoreCheckpoint, onCheckpoint, checkpointPending, checkpointRestorePending }: Pick<RightSidebarProps, 'project' | 'onRestoreCheckpoint' | 'onCheckpoint' | 'checkpointPending' | 'checkpointRestorePending'>) {
  return <div className="activity-panel"><div className="section-heading"><span>Checkpoints</span><button disabled={checkpointPending} aria-busy={checkpointPending} aria-label="Create checkpoint" title="Create checkpoint" onClick={onCheckpoint}>＋ Save</button></div><CheckpointList key={'checkpoints:' + project.id} project={project} pending={checkpointRestorePending} onRestore={onRestoreCheckpoint} /><div className="browser-subhead">Timeline</div><ActivityHistory key={'activity:' + project.id} entries={project.activity} />{!project.activity.length && <BrowserEmpty icon={<Activity size={24} />} title="No edits yet" detail="Human and agent edits will appear here with durable attribution." action="Start creating" />}</div>;
}

function JobPanel({ jobs, jobActions, projects, mcp }: Pick<RightSidebarProps, 'jobs' | 'jobActions' | 'projects' | 'mcp'>) {
  const panelRef = useRef<HTMLDivElement>(null);
  return <div className="job-panel" role="region" aria-label="Jobs" tabIndex={-1}><RetainedExportReports jobs={jobs}>{renderKeep => <div className="job-live-list" ref={panelRef} role="group" aria-label="Live jobs" tabIndex={-1}><JobBrowser jobs={jobs} panelRef={panelRef}>{(job) => <div className={`job-card ${job.status}`} key={job.id} aria-busy={jobActions.busy(job)}><header><span className={`job-icon ${job.kind}`}>{job.kind === 'approval' ? <ShieldAlert size={15} /> : job.kind === 'render' ? <Download size={15} /> : <Clock3 size={15} />}</span><div><strong>{job.message}</strong><small>{job.kind} · {job.status.replaceAll('-', ' ')}</small></div><em>{Math.round(job.progress * 100)}%</em></header><JobAttribution job={job} projects={projects} sessions={mcp.sessions} />{job.status === 'running' && <div className="progress"><i style={{ width: `${job.progress * 100}%` }} /></div>}{job.approval && job.status === 'waiting-for-user' && <div className="approval-card"><p>{job.approval.summary}</p><div><button disabled={jobActions.busy(job)} onClick={() => void jobActions.resolve(job.id, 'deny')}>Deny</button><button disabled={jobActions.busy(job)} onClick={() => void jobActions.resolve(job.id, 'allow-once')}>Allow once</button><button className="primary" disabled={jobActions.busy(job)} onClick={() => void jobActions.resolve(job.id, 'allow-session')}>Allow for session</button></div></div>}{job.error && <p className="job-error">{job.error.message}</p>}<ProjectOpenJobDetails job={job} /><PluginJobDetails job={job} /><MediaImportJobDetails job={job} /><JobResultDetails job={job} />{renderKeep(job, jobActions.busy(job))}{jobActions.status(job) && <div className="job-action-status" role="status" aria-label="Job action"><span>{jobActions.status(job)}</span>{jobActions.canRefresh(job) && <button disabled={jobActions.refreshing(job)} onClick={() => void jobActions.refresh(job.id)}>Refresh job status</button>}</div>}{job.cancellable && ['queued', 'running', 'waiting-for-user'].includes(job.status) && <button className="cancel-job" disabled={jobActions.busy(job)} onClick={() => void jobActions.cancel(job.id)}><Square size={10} /> Cancel</button>}</div>}</JobBrowser>{!jobs.length && <BrowserEmpty icon={<Clock3 size={24} />} title="No live jobs" detail="Current renders, analysis, scans, and approval requests appear here. Kept reports remain in history above." action="Everything is caught up" />}</div>}</RetainedExportReports></div>;
}

function AgentsPanel({ mcp, agentStop, onStopAgents, onConnectAgent }: Pick<RightSidebarProps, 'mcp' | 'agentStop' | 'onStopAgents' | 'onConnectAgent'>) {
  return <div className="agents-panel">
    {mcp.liveCli && <div className="connection-field">
      <label>Live CLI · Ready</label>
      <div><code>aimuse --live stream</code></div>
    </div>}
    <div className="engine-connection"><span className={mcp.running ? 'connected' : ''}><Database size={17} /></span><div><strong>MCP bridge</strong><small>{mcp.running ? 'Private bridge ready' : (mcp.message ?? 'Not running')}</small></div><em>{mcp.running ? 'Private' : 'Offline'}</em></div><div className="connection-field"><label>MCP transport</label><div><code>AIMuse stdio bridge</code></div></div><div className="connection-field"><label>Restart behavior</label><div><code>Automatic · no token transfer</code></div></div><button className="configure-agent" onClick={onConnectAgent}><Bot size={15} /> Connect an external agent</button><div className="browser-subhead">Present now · {mcp.sessions.length}</div>{mcp.sessions.map((presence) => <AgentRow presence={presence} key={presence.actor.id} />)}{mcp.sessions.length === 0 && <p className="muted-copy">No external agents are connected. {mcp.liveCli ? 'Use the live CLI to edit the open project from a terminal.' : 'Configured clients can wait for AIMuse and reconnect after engine restarts.'}</p>}<div className="agent-policy"><ShieldAlert size={14} /><span><strong>Human-priority editing</strong>Human gestures lock affected entities and ranges. Broad agent changes checkpoint first.</span></div><button className="stop-agents" disabled={agentStop.busy || !mcp.sessions.length} aria-busy={agentStop.busy} onClick={onStopAgents}><Square size={11} fill="currentColor" /> Stop agents</button>{agentStop.status && <p className="agent-stop-status" role="status" aria-label="Stop agents">{agentStop.status}</p>}</div>;
}

function AgentRow({ presence }: { presence: AgentPresence }) {
  return <div className="agent-row"><span className="actor-avatar" style={{ background: presence.actor.color }}><Bot size={13} /></span><div><strong>{presence.actor.name}</strong><small>{presence.actor.client?.model ?? presence.actor.client?.product ?? 'MCP client'} · {presence.status}</small></div><em className={presence.status}>{presence.queueDepth ? `${presence.queueDepth} queued` : presence.status}</em></div>;
}

export function RightSidebar(props: RightSidebarProps) {
  return <aside id="studio-inspector" className="right-sidebar" aria-label="Inspector and activity"><nav className="right-tabs" aria-label="Inspector views">{rightTabs.map(({ id, label, icon: Icon }) => { const badge = id === 'jobs' ? props.jobs.filter((job) => job.status === 'waiting-for-user').length : id === 'agents' ? props.mcp.sessions.length : 0; return <button key={id} className={props.tab === id ? 'active' : ''} aria-pressed={props.tab === id} onClick={() => props.onTab(id)}><Icon size={15} />{label}{badge > 0 && <em>{badge}</em>}</button>; })}</nav><div className="right-content">{props.tab === 'inspector' && <><ProjectNameEditor editing={props.projectNameEditing} /><Inspector {...props} /></>}{props.tab === 'structure' && <StructurePanel {...props} />}{props.tab === 'activity' && <ActivityPanel {...props} />}{props.tab === 'jobs' && <JobPanel {...props} />}{props.tab === 'agents' && <AgentsPanel {...props} />}</div></aside>;
}
