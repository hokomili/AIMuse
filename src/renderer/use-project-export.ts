import { useLayoutEffect, useRef } from 'react';
import { z } from 'zod';
import type { AIMuseProject } from '@aimuse/core';
import type { ExportRequest } from '../common/contracts';
import { masterPeakLimiterRequest, type MasterPeakLimiterSettings } from '../common/master-peak-limiter';
import { audioExportRange, type AudioExportOptions, type ExportSelection } from './audio-export-options';
import type { useProjectInsertion } from './use-project-insertion';

const warnings = z.array(z.string().max(1_048_576)).max(10_000);
const receipt = z.discriminatedUnion('exported', [
  z.object({ exported: z.literal(true), jobId: z.string().regex(/^export-.+/).max(240), destination: z.string().min(1).max(1_048_576), warnings }).strict(),
  z.object({ exported: z.literal(false), cancelled: z.boolean().optional(), warnings }).strict(),
]);
type Props = {
  project?: AIMuseProject; options: AudioExportOptions; selection?: ExportSelection;
  command: ReturnType<typeof useProjectInsertion>;
  closeMenu(): void; showJobs(): void; notify(message: string, tone: 'success' | 'warning'): void;
};

/** Uses the existing per-project command owner; captures data before the only RPC. */
export function useProjectExport(props: Props) {
  const mounted = useRef(true), latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return (kind: ExportRequest['kind'], format?: ExportRequest['format'], limiterSettings?: MasterPeakLimiterSettings): boolean => {
    const { project, command, closeMenu, showJobs, notify } = props;
    if (!mounted.current || latest.current !== props || !project || command.busy || !command.isCurrentAttachment()) return false;
    let packet: Omit<ExportRequest, 'destination'>;
    try {
      const options = structuredClone(props.options), selection = props.selection === undefined ? undefined : structuredClone(props.selection);
      const range = kind === 'master' || kind === 'stems' ? audioExportRange(project, options, selection) : {};
      const limiter = masterPeakLimiterRequest({ kind, format, ...(limiterSettings === undefined ? {} : { masterPeakLimiter: limiterSettings }) }, true);
      packet = { projectId: project.id, kind, format, ...range, ...(kind === 'master' && options.includeCues === true ? { includeCues: true } : {}), ...(limiter === undefined ? {} : { masterPeakLimiter: limiter }) };
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause), 'warning'); return false; }
    const sourceOwner = JSON.stringify([project.id, project.createdAt]);
    closeMenu();
    let result: z.infer<typeof receipt> | undefined, refusal: string | undefined;
    void command.submit(async () => {
      try {
        result = receipt.parse(await window.aimuse.exportProject(structuredClone(packet)));
        if (!result.exported && !result.cancelled) refusal = result.warnings.join('\n') || 'No export job was reported. Review the current options before another attempt.';
        return { accepted: true, status: refusal ? 'Export did not start: ' + refusal : '' };
      } catch (cause) {
        refusal = 'The export request could not be confirmed. Check Jobs and the destination before another attempt. No automatic retry was made.' + (cause instanceof Error ? ' ' + cause.message : '');
        return { accepted: true, status: refusal };
      }
    }, 'Starting export…').then(done => {
      if (!done || !mounted.current || !command.isCurrentAttachment() || JSON.stringify([latest.current.project?.id, latest.current.project?.createdAt]) !== sourceOwner) return;
      if (result?.exported) { notify('Export started: ' + result.destination, 'success'); showJobs(); }
      else if (refusal) notify(refusal, 'warning');
    });
    return true;
  };
}
