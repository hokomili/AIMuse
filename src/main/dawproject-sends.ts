import type { AIMuseProject, Id, Send } from '@aimuse/core';

/** Iterative linear-time components identify every enabled native feedback edge. */
function components(graph: Map<Id, Id[]>): Map<Id, number> {
  const reverse = new Map<Id, Id[]>([...graph.keys()].map(key => [key, []]));
  for (const [source, destinations] of graph) for (const destination of destinations) reverse.get(destination)!.push(source);
  const seen = new Set<Id>(); const order: Id[] = [];
  for (const root of graph.keys()) {
    if (seen.has(root)) continue;
    const pending = [{ key: root, finish: false }];
    while (pending.length) {
      const entry = pending.pop()!;
      if (entry.finish) { order.push(entry.key); continue; }
      if (seen.has(entry.key)) continue; seen.add(entry.key); pending.push({ ...entry, finish: true });
      for (const key of graph.get(entry.key)!) if (!seen.has(key)) pending.push({ key, finish: false });
    }
  }
  const result = new Map<Id, number>(); let component = 0;
  for (let index = order.length - 1; index >= 0; index--) {
    const root = order[index]; if (result.has(root)) continue;
    result.set(root, component); const pending = [root];
    while (pending.length) for (const key of reverse.get(pending.pop()!)!) if (!result.has(key)) { result.set(key, component); pending.push(key); }
    component++;
  }
  return result;
}

export function dawProjectSends(project: AIMuseProject, channels: ReadonlyMap<Id, string>, id: () => string, omit: (send: Send, reason: string) => void): Map<Id, string> {
  const graph = new Map<Id, Id[]>(Object.keys(project.tracks).map(key => [key, []]));
  const masterKey = Object.entries(project.tracks).find(([, track]) => track.kind === 'master')?.[0];
  for (const [key, track] of Object.entries(project.tracks)) {
    if (track.kind === 'master') continue;
    const destination = track.routing.outputTrackId ?? masterKey;
    if (destination && graph.has(destination)) graph.get(key)!.push(destination);
  }
  const eligible: Send[] = [];
  for (const send of Object.values(project.sends)) {
    const source = project.tracks[send.sourceTrackId]; const destination = project.tracks[send.destinationTrackId];
    if (!source || !['audio', 'instrument', 'aux'].includes(source.kind) || destination?.kind !== 'aux' || !channels.has(source.id) || !channels.has(destination.id)) {
      omit(send, 'native sends require an exported audio/instrument/aux source and aux destination'); continue;
    }
    eligible.push(send); if (send.enabled) graph.get(send.sourceTrackId)!.push(send.destinationTrackId);
  }
  const groups = components(graph); const result = new Map<Id, string>();
  for (const send of eligible) {
    if (send.enabled && groups.get(send.sourceTrackId) === groups.get(send.destinationTrackId)) { omit(send, 'enabled native output/send feedback is not mapped'); continue; }
    const source = project.tracks[send.sourceTrackId]; const destination = project.tracks[send.destinationTrackId];
    const element = `<Send destination="${channels.get(destination.id)}" type="${send.preFader ? 'pre' : 'post'}" id="${id()}"><Enable value="${send.enabled}" id="${id()}"/><Volume min="0" max="${10 ** (24 / 20)}" unit="linear" value="${10 ** (send.gainDb / 20)}" id="${id()}"/></Send>`;
    result.set(source.id, (result.get(source.id) ?? '') + element);
  }
  return result;
}
