import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject } from '@aimuse/core';
import type { MixAnalysis } from '../common/mix-analysis';
import { captureMixBaseline, compareMixMeasurements, type MixBaseline } from './mix-comparison';

export function levelDb(value: number): string { return value > 0 ? (20 * Math.log10(value)).toFixed(1) : '−∞'; }
export function meterHeight(value: number): number { return value > 0 ? Math.max(0, Math.min(100, (20 * Math.log10(value) + 60) / 60 * 100)) : 0; }

interface MeasurementScope { projectId: string; result?: MixAnalysis; error?: string; baseline?: MixBaseline; baselineError?: string }
interface MeasurementState { scope: MeasurementScope; result?: MixAnalysis; error?: string; baseline?: MixBaseline; baselineError?: string }
interface MeasurementRequest { scope: MeasurementScope; name: string }

export function useMixAnalysis(project: AIMuseProject | undefined, openProjectIds: readonly string[] = project ? [project.id] : []) {
  const scopes = useRef(new Map<string, MeasurementScope>());
  const latest = useRef(project);
  const request = useRef<MeasurementRequest | undefined>(undefined);
  const mounted = useRef(true);
  const [states, setStates] = useState(new Map<string, MeasurementState>());
  const [pendingRequest, setPendingRequest] = useState<MeasurementRequest>();
  const publish = useCallback(() => { if (mounted.current) setStates(new Map([...scopes.current].map(([id, scope]) => [id, { scope, result: scope.result, error: scope.error, baseline: scope.baseline, baselineError: scope.baselineError }]))); }, []);
  useEffect(() => { const activeScopes = scopes.current; mounted.current = true; return () => { mounted.current = false; request.current = undefined; activeScopes.clear(); }; }, []);
  useLayoutEffect(() => {
    latest.current = project; const open = new Set(openProjectIds); if (project) open.add(project.id); let retired = false;
    for (const id of scopes.current.keys()) if (!open.has(id)) { scopes.current.delete(id); retired = true; }
    for (const id of open) if (!scopes.current.has(id)) scopes.current.set(id, { projectId: id });
    if (retired) publish();
  }, [project, openProjectIds, publish]);
  const measure = async () => {
    const selected = latest.current; const scope = selected ? scopes.current.get(selected.id) : undefined;
    if (!mounted.current || !selected || !scope || request.current) return;
    const active: MeasurementRequest = { scope, name: selected.name.trim() || selected.id };
    request.current = active; scope.result = undefined; scope.error = undefined; scope.baselineError = undefined; setPendingRequest(active); publish();
    const ownsScope = () => mounted.current && request.current === active && scopes.current.get(scope.projectId) === scope;
    try {
      const result = await window.aimuse.analyzeMix(scope.projectId);
      if (result.projectId !== scope.projectId) throw new Error('Mix measurement returned for another project.');
      if (ownsScope()) { scope.result = result; publish(); }
    } catch (error) {
      if (ownsScope()) { scope.error = 'Mix measurement failed: ' + (error instanceof Error ? error.message : String(error)) + ' Choose Measure mix to try again.'; publish(); }
    } finally {
      // Closing a project retires its result, while the engine request keeps its
      // one-request gate until settlement, including across an empty workspace.
      if (mounted.current && request.current === active) { request.current = undefined; setPendingRequest(undefined); }
    }
  };
  const state = project ? states.get(project.id) : undefined;
  const result = state?.scope === (project ? scopes.current.get(project.id) : undefined) ? state?.result : undefined;
  const stale = Boolean(project && result && result.revision !== project.revision);
  const analysis = stale ? undefined : result;
  const scope = project ? scopes.current.get(project.id) : undefined;
  const ownedState = state?.scope === scope ? state : undefined;
  const baseline = ownedState?.baseline;
  const comparison = useMemo(() => baseline && analysis ? compareMixMeasurements(baseline.analysis, analysis) : undefined, [baseline, analysis]);
  const trackNames = useMemo(() => Object.fromEntries(Object.keys(analysis?.tracks ?? {}).map(id => [id, project?.tracks[id]?.name ?? 'Unavailable track'])), [project, analysis]);
  const keepBaseline = () => {
    if (!mounted.current || request.current || !project || latest.current?.id !== project.id || latest.current.revision !== result?.revision || !scope || scopes.current.get(project.id) !== scope || ownedState?.scope !== scope || !analysis || scope.result !== analysis) return;
    try { scope.baseline = { analysis: captureMixBaseline(analysis), trackNames: Object.fromEntries(Object.entries(trackNames).map(([id, name]) => [id, name.slice(0, 500)])) }; scope.baselineError = undefined; }
    catch { scope.baselineError = 'Mix measurement is incomplete. Measure again before keeping a baseline.'; }
    publish();
  };
  const clearBaseline = () => {
    if (!mounted.current || request.current || !project || latest.current?.id !== project.id || !scope || scopes.current.get(project.id) !== scope || ownedState?.scope !== scope) return;
    scope.baseline = undefined; scope.baselineError = undefined; publish();
  };
  return { analysis, baseline, comparison, trackNames, baselineError: ownedState?.baselineError, keepBaseline, clearBaseline, pending: Boolean(pendingRequest), pendingStatus: pendingRequest ? `Measuring ${pendingRequest.name}…` : undefined, stale, error: state?.scope === (project ? scopes.current.get(project.id) : undefined) ? state?.error : undefined, measure };
}

export type MixAnalysisState = ReturnType<typeof useMixAnalysis>;
