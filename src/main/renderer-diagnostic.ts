import { validateRendererDiagnostic } from '../common/renderer-diagnostic';

/** Explicit write-only human action; tests inject a clipboard and never touch the OS. */
export function createRendererDiagnosticAccess(
  clipboard: { writeText(text: string): void },
  runtime: { appVersion: string; platform: string; arch: string },
) {
  return {
    copy(value: unknown) {
      const diagnostic = validateRendererDiagnostic(value);
      const text = JSON.stringify({ ...diagnostic, runtime: {
        appVersion: runtime.appVersion,
        platform: runtime.platform,
        arch: runtime.arch,
      } }, null, 2);
      try { clipboard.writeText(text); }
      catch { throw new Error('Cannot copy diagnostics. Try again.'); }
    },
  };
}
