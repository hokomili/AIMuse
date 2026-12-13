import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { WorkspaceSnapshot } from '../common/contracts';
import { useProjectInsertion } from './use-project-insertion';

export function ProjectDocumentTab({ tab, active, icon, onActivate, activationPending, activationBlocked, activationStatus, onClose, notify }: {
  tab: WorkspaceSnapshot['projects'][number]; active: boolean; icon: ReactNode;
  activationPending: boolean; activationBlocked: boolean; activationStatus?: string;
  onActivate(): void; onClose(projectId: string): Promise<{ closed: boolean; reason?: string }>; notify(message: string): void;
}) {
  const command = useProjectInsertion(tab.id, 'Project close');
  const current = useRef({ active });
  useLayoutEffect(() => { current.current = { active }; }, [active]);
  const closeProject = () => {
    const attachment = current.current;
    void command.submit(async () => {
      const failed = (reason: string) => {
        if (attachment.active && current.current === attachment && command.isCurrentAttachment()) notify(reason);
        return { accepted: false, status: `Project was not closed: ${reason} Choose Close to try again.` };
      };
      try {
        const result = await onClose(tab.id);
        if (result.closed || (result.reason && /cancelled/i.test(result.reason))) return true;
        return failed(result.reason ?? 'The close request was rejected.');
      } catch (cause) { return failed(cause instanceof Error ? cause.message : String(cause)); }
    }, 'Closing project…');
  };

  return <div className={'document-tab' + (active ? ' active' : '')}>
    <button className="tab-activate" role="tab" aria-selected={active} title={tab.name} disabled={activationBlocked} aria-busy={activationPending} onClick={onActivate}><span className={'project-kind ' + tab.kind}>{icon}</span><span>{tab.name}</span>{tab.dirty && <i />}</button>
    {activationStatus && <span className="tab-activation-status" role="status" aria-label={tab.name + ' activation'} title={activationStatus}>{activationStatus}</span>}
    {command.status && <span className="tab-close-status" role="status" aria-label={tab.name + ' close'} title={command.status}>{command.status}</span>}
    <button className="tab-close" aria-label={'Close ' + tab.name} disabled={command.busy} aria-busy={command.busy} onClick={closeProject}><X size={12} /></button>
  </div>;
}
