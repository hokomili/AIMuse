import type { AsyncJob } from '@aimuse/core';
import type { AgentPresence, ProjectTab } from '../common/contracts';
import { HUMAN } from './editor-helpers';

function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }

export function JobAttribution({ job, projects, sessions }: { job: AsyncJob; projects: ProjectTab[]; sessions: AgentPresence[] }) {
  const owner = job.ownerActorId === HUMAN.id ? HUMAN : sessions.find(presence => presence.actor.id === job.ownerActorId)?.actor;
  const project = projects.find(project => project.id === job.projectId);
  return <dl className="job-attribution" role="group" aria-label="Job attribution">
    <dt>Owner</dt><dd>{owner && nonempty(owner.name) && <span className="job-attribution-name">{owner.name}</span>}{nonempty(job.ownerActorId) ? <code>{job.ownerActorId}</code> : 'Owner not recorded'}</dd>
    <dt>Project</dt><dd>{project && nonempty(project.name) && <span className="job-attribution-name">{project.name}</span>}{nonempty(job.projectId) ? <code>{job.projectId}</code> : 'No project specified'}</dd>
  </dl>;
}
