import type { CSSProperties, KeyboardEvent } from 'react';
import type { SongSection } from '@aimuse/core';
import { sectionLayout, type SectionEdit } from './section-gesture';
import type { useArrangementGesture } from './use-arrangement-gesture';
import { sectionSubject } from './arrangement-gesture';

export function SectionLane({ sections, ticksPerPixel, contentWidth, editing, blocked }: {
  sections: SongSection[]; ticksPerPixel: number; contentWidth: number; editing: ReturnType<typeof useArrangementGesture>; blocked: boolean;
}) {
  const layout = sectionLayout(sections, ticksPerPixel);
  const height = layout.reduce((max, entry) => Math.max(max, (entry.row + 1) * 32), 0) + 4;
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, section: SongSection, kind: SectionEdit) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation(); editing.nudge(event.currentTarget, sectionSubject(section), kind, event.key === 'ArrowLeft' ? -1 : 1, event.shiftKey);
  };
  return <>
    <div className="section-header"><strong>Sections</strong><span>Drag or use ← → · Shift: one tick</span></div>
    <div className="section-lanes arrangement-structure-lanes" aria-label="Song section ranges" style={{ width: contentWidth, height }}>
      {layout.map(({ section, row }) => {
        const active = editing.gesture?.subject.type === 'section' && editing.gesture.subject.id === section.id ? editing.gesture : undefined;
        const range = active?.preview ?? section;
        const width = (range.endTick! - range.startTick) / ticksPerPixel;
        return <div key={section.id} className={`arrangement-section ${active ? 'editing' : ''}`} data-section-id={section.id} data-start={range.startTick} data-end={range.endTick}
          style={{ left: range.startTick / ticksPerPixel, top: row * 32 + 2, width: Math.max(44, width), '--section-color': section.color || '#f59e0b' } as CSSProperties}>
          <span className="section-range" aria-hidden="true" style={{ width: Math.max(1, width) }} />
          {(['start', 'move', 'end'] as const).map(kind => <button key={kind} className={`section-${kind}`} aria-label={kind === 'move' ? `Move section ${section.name}` : `Resize ${kind} of section ${section.name}`}
            aria-disabled={blocked || Boolean(editing.gesture && !active)} aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
            title={`${section.name} · ticks ${range.startTick}–${range.endTick}. ${kind === 'move' ? 'Move range' : `Resize ${kind}`}: drag or Left/Right for snap points; Shift+Left/Right for one tick. Clips stay in place. Escape cancels.`}
            onPointerDown={event => editing.begin(event, sectionSubject(section), kind)} onPointerMove={editing.move} onPointerUp={editing.end} onPointerCancel={editing.pointerCancel} onLostPointerCapture={editing.pointerCancel}
            onKeyDown={event => keyDown(event, section, kind)}>{kind === 'move' ? section.name : kind === 'start' ? '‹' : '›'}</button>)}
        </div>;
      })}
    </div>
  </>;
}
