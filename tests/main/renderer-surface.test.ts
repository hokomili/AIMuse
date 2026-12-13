import { describe, expect, it, vi } from 'vitest';
import { createRendererSurfaceInitializer } from '../../src/main/renderer-surface';

function deferred() { let resolve!: () => void; let reject!: (error: unknown) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

describe('explicit renderer surface preparation', () => {
  it('accesses nothing at construction and shares one in-flight and successful setup', async () => {
    const wait = deferred(); const setup = vi.fn(() => wait.promise); const ensure = createRendererSurfaceInitializer(setup); expect(setup).not.toHaveBeenCalled(); const first = ensure(); expect(ensure()).toBe(first); await Promise.resolve(); expect(setup).toHaveBeenCalledOnce(); wait.resolve(); await first; expect(ensure()).toBe(first); expect(setup).toHaveBeenCalledOnce();
  });
  it('does not retry a failed setup until a new explicit request and coalesces its original waiters', async () => {
    const wait = deferred(); const setup = vi.fn(() => wait.promise); const ensure = createRendererSurfaceInitializer(setup); const first = ensure(); const follower = ensure(); const failures = Promise.allSettled([first, follower]); await Promise.resolve(); wait.reject(new Error('Injected permission failure.')); expect((await failures).map(result => result.status)).toEqual(['rejected', 'rejected']); expect(setup).toHaveBeenCalledOnce(); setup.mockImplementation(async () => undefined); await ensure(); expect(setup).toHaveBeenCalledTimes(2);
  });
  it('contains a synchronous setup throw in the returned promise and permits the next explicit request', async () => {
    const setup = vi.fn(async () => undefined); setup.mockImplementationOnce(() => { throw new Error('Injected setup throw.'); }); const ensure = createRendererSurfaceInitializer(setup); let first!: Promise<void>; expect(() => { first = ensure(); }).not.toThrow(); await expect(first).rejects.toThrow('Injected setup throw.'); await ensure(); expect(setup).toHaveBeenCalledTimes(2);
  });
  it('does not let a late consumer of the failed attempt replace the pending successful retry', async () => {
    const failure = deferred(); const success = deferred(); const setup = vi.fn(() => failure.promise).mockImplementationOnce(() => failure.promise).mockImplementationOnce(() => success.promise); const ensure = createRendererSurfaceInitializer(setup); const first = ensure(); const follower = ensure(); const oldResult = follower.catch(() => false); await Promise.resolve(); failure.reject(new Error('Injected failure.')); await expect(first).rejects.toThrow(); const next = ensure(); await oldResult; expect(ensure()).toBe(next); success.resolve(); await next; expect(ensure()).toBe(next); expect(setup).toHaveBeenCalledTimes(2);
  });
});
