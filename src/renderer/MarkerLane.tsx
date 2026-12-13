import type { CSSProperties, KeyboardEvent } from 'react';
import type { Marker } from '@aimuse/core';
import { markerLayout, markerSubject } from './arrangement-gesture';
import type { SectionEdit } from './section-gesture';
import type { useArrangementGesture } from './use-arrangement-gesture';

export function MarkerLane({ markers, ticksPerPixel, contentWidth, editing, blocked, onSeek }: {
  markers: Marker[]; ticksPerPixel: number; contentWidth: number; editing: ReturnType<typeof useArrangementGesture>; blocked: boolean; onSeek(tick: number): void;
}) {
  const layout = markerLayout(markers, ticksPerPixel);
  const height = layout.reduce((max, entry) => Math.max(max, (entry.row + 1) * 32), 0) + 4;
  const seek = (marker: Marker) => { if (!blocked && !editing.isPending()) onSeek(marker.tick); };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, marker: Marker, kind: SectionEdit) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' && kind === 'move') { event.preventDefault(); event.stopPropagation(); seek(marker); return; }
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation(); editing.nudge(event.currentTarget, markerSubject(marker), kind, event.key === 'ArrowLeft' ? -1 : 1, event.shiftKey);
  };
  return <>
    <div className="section-header marker-header"><strong>Markers</strong><span>Drag / ← → · Enter: seek</span></div>
    <div className="section-lanes marker-lanes arrangement-structure-lanes" aria-label="Arrangement markers" style={{ width: contentWidth, height }}>
      {layout.map(({ marker, row }) => {
        const active = editing.gesture?.subject.type === 'marker' && editing.gesture.subject.id === marker.id ? editing.gesture : undefined;
        const range = active?.preview ?? markerSubject(marker).range;
        const width = ((range.endTick ?? range.startTick) - range.startTick) / ticksPerPixel;
        const handles: SectionEdit[] = marker.endTick === undefined ? ['move'] : ['start', 'move', 'end'];
        return <div key={marker.id} className={`arrangement-section arrangement-marker ${active ? 'editing' : ''}`} data-marker-id={marker.id} data-kind={marker.kind} data-start={range.startTick} data-end={range.endTick}
          style={{ left: range.startTick / ticksPerPixel, top: row * 32 + 2, width: Math.max(72, width), '--section-color': marker.color || '#14b8a6' } as CSSProperties}>
          {marker.endTick === undefined ? <span className="marker-pin" aria-hidden="true" /> : <span className="section-range" aria-hidden="true" style={{ width: Math.max(1, width) }} />}
          {handles.map(kind => <button key={kind} className={`section-${kind}`} aria-label={kind === 'move' ? `Move marker ${marker.name}` : `Resize ${kind} of marker ${marker.name}`}
            aria-disabled={blocked || Boolean(editing.gesture && !active)} aria-keyshortcuts={kind === 'move' ? 'Enter ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight' : 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight'}
            title={`${marker.name} · ${marker.kind} · tick ${range.startTick}${range.endTick === undefined ? '' : `–${range.endTick}`}. Drag or Left/Right for snap points; Shift+Left/Right for one tick. ${kind === 'move' ? 'Enter or double-click seeks to the marker. ' : ''}Escape cancels. Clips stay in place.`}
            onPointerDown={event => editing.begin(event, markerSubject(marker), kind)} onPointerMove={editing.move} onPointerUp={editing.end} onPointerCancel={editing.pointerCancel} onLostPointerCapture={editing.pointerCancel}
            onDoubleClick={kind === 'move' ? event => { if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) seek(marker); } : undefined}
            onKeyDown={event => keyDown(event, marker, kind)}>{kind === 'move' ? `⚑ ${marker.name}` : kind === 'start' ? '‹' : '›'}</button>)}
        </div>;
      })}
    </div>
  </>;
}
