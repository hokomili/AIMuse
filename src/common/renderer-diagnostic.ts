import { z } from 'zod';

export const DIAGNOSTIC_COMPONENTS = [
  'App', 'Timeline', 'BottomDock', 'LeftBrowser', 'RightSidebar', 'AudioWaveform',
  'MidiNoteEditor', 'MidiEventEditor', 'AutomationEditor', 'SectionLane', 'MarkerLane',
  'SoundFontControls', 'SamplerControls', 'SynthControls', 'DrumRackControls',
  'TempoEditor', 'MeterEditor', 'MixAnalysisPanel', 'JobResultDetails',
] as const;
const errorTypes = ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'Unknown'] as const;

/** Reports contain fixed categories only: never error messages, paths or project data. */
const diagnosticSchema = z.object({
  format: z.literal('aimuse-editor-diagnostic'),
  version: z.literal(1),
  capturedAt: z.string().datetime(),
  errorType: z.enum(errorTypes),
  failureSource: z.enum(['window-error', 'unhandled-rejection']).optional(),
  components: z.array(z.enum(DIAGNOSTIC_COMPONENTS)).max(16),
}).strict();
export type RendererDiagnostic = z.infer<typeof diagnosticSchema>;

export function validateRendererDiagnostic(value: unknown): RendererDiagnostic {
  const result = diagnosticSchema.safeParse(value);
  if (!result.success) throw new Error('Invalid AIMuse editor diagnostic.');
  return result.data;
}

export function captureRendererDiagnostic(error: unknown, componentStack?: string | null, failureSource?: RendererDiagnostic['failureSource']): RendererDiagnostic {
  let errorType: RendererDiagnostic['errorType'] = 'Unknown';
  try {
    if (error instanceof Error && errorTypes.includes(error.name as typeof errorTypes[number])) {
      errorType = error.name as typeof errorTypes[number];
    }
  } catch { /* Untrusted thrown values must not break the recovery screen. */ }
  const components: RendererDiagnostic['components'] = [];
  for (const line of (componentStack ?? '').slice(0, 16_384).split('\n').slice(0, 40)) {
    const name = /^\s+at (\w+)(?:\s|$|\()/.exec(line)?.[1];
    if (name && DIAGNOSTIC_COMPONENTS.includes(name as typeof DIAGNOSTIC_COMPONENTS[number]) && !components.includes(name as typeof DIAGNOSTIC_COMPONENTS[number])) {
      components.push(name as typeof DIAGNOSTIC_COMPONENTS[number]);
      if (components.length === 16) break;
    }
  }
  return { format: 'aimuse-editor-diagnostic', version: 1, capturedAt: new Date().toISOString(), errorType, components, ...(failureSource ? { failureSource } : {}) };
}
