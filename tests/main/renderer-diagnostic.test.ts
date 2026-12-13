import { describe, expect, it } from 'vitest';
import { captureRendererDiagnostic, validateRendererDiagnostic } from '../../src/common/renderer-diagnostic';
import { createRendererDiagnosticAccess } from '../../src/main/renderer-diagnostic';

describe('Editor recovery diagnostics', () => {
  it('keeps only recognized error categories and component names', () => {
    const error = new TypeError('bearer private-secret /Users/private/project-name');
    const report = captureRendererDiagnostic(error, '\n    at AudioWaveform (/Users/private/source.ts:12)\n    at private-secret (/secret)\n    at App (http://private-host:123)\n    at App');
    expect(report).toMatchObject({ format: 'aimuse-editor-diagnostic', version: 1, errorType: 'TypeError', components: ['AudioWaveform', 'App'] });
    expect(validateRendererDiagnostic(report)).toEqual(report);
    expect(JSON.stringify(report)).not.toMatch(/private|secret|bearer|source.ts|host/);
  });
  it('handles thrown primitives and hostile Error name getters without leaking their values', () => {
    const error = new Error('sensitive');
    Object.defineProperty(error, 'name', { get: () => { throw new Error('private'); } });
    for (const value of [undefined, null, 'private', { name: 'private' }, error]) {
      expect(captureRendererDiagnostic(value)).toMatchObject({ errorType: 'Unknown', components: [] });
    }
    const named = new Error('private'); named.name = 'private';
    expect(captureRendererDiagnostic(named).errorType).toBe('Unknown');
  });
  it.each(['window-error', 'unhandled-rejection'] as const)('retains only the bounded %s source category and leaves legacy render reports unchanged', failureSource => {
    const error = new RangeError('private project /Users/private/file bearer-secret');
    const report = captureRendererDiagnostic(error, undefined, failureSource);
    expect(validateRendererDiagnostic(report)).toEqual(report); expect(report).toMatchObject({ errorType: 'RangeError', components: [], failureSource });
    expect(JSON.stringify(report)).not.toMatch(/private|secret|bearer|Users/); expect(captureRendererDiagnostic(error)).not.toHaveProperty('failureSource');
    let copied = ''; const access = createRendererDiagnosticAccess({ writeText: text => { copied = text; } }, { appVersion: 'test', platform: 'darwin', arch: 'arm64' }); access.copy(report);
    expect(JSON.parse(copied)).toEqual({ ...report, runtime: { appVersion: 'test', platform: 'darwin', arch: 'arm64' } });
  });
  it('rejects extra or unbounded data before touching the clipboard', () => {
    const report = captureRendererDiagnostic(new Error());
    let text = 'original private clipboard'; let writes = 0;
    const access = createRendererDiagnosticAccess({ writeText: value => { text = value; writes++; } }, { appVersion: '0.1.0-rc.1', platform: 'darwin', arch: 'arm64' });
    for (const value of [
      { ...report, message: 'private' }, { ...report, stack: '/private' },
      { ...report, errorType: 'private' }, { ...report, components: ['private'] },
      { ...report, components: Array(17).fill('App') }, { ...report, capturedAt: 'yesterday' },
      { ...report, version: 2 }, { ...report, runtime: { appVersion: 'forged' } }, null,
      { ...report, failureSource: 'private promise' }, { ...report, failureSource: ['window-error'] }, { ...report, failureSource: null },
    ]) expect(() => access.copy(value)).toThrow('Invalid AIMuse editor diagnostic.');
    expect(writes).toBe(0); expect(text).toBe('original private clipboard');
    access.copy(report); expect(writes).toBe(1);
    expect(JSON.parse(text)).toEqual({ ...report, runtime: { appVersion: '0.1.0-rc.1', platform: 'darwin', arch: 'arm64' } });
  });
  it('does not expose native clipboard failures', () => {
    const access = createRendererDiagnosticAccess({ writeText: () => { throw new Error('native private path'); } }, { appVersion: '0.1.0-rc.1', platform: 'win32', arch: 'x64' });
    expect(() => access.copy(captureRendererDiagnostic(new Error()))).toThrow('Cannot copy diagnostics. Try again.');
  });
});
