import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HumanEditLease } from '../../src/renderer/human-edit-lease';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const expiry = (milliseconds = 10_000) => new Date(Date.now() + milliseconds).toISOString();
function fixture() {
  const bridge = {
    acquireHumanLock: vi.fn(async (): ReturnType<AIMuseDesktopAPI['acquireHumanLock']> => ({ acquired: true, lockId: 'owned-note-lock' })),
    refreshHumanLock: vi.fn(async () => ({ refreshed: true, expiresAt: expiry() })),
    holdHumanLock: vi.fn(async () => ({ held: true, expiresAt: expiry(15_000) })),
    releaseHumanLock: vi.fn<AIMuseDesktopAPI['releaseHumanLock']>(async () => {}),
  };
  const changed = vi.fn(); const failed = vi.fn();
  const lease = new HumanEditLease(bridge, changed, failed);
  const start = () => lease.start({ projectId: 'project', entityIds: ['clip'], range: { trackId: 'track', startTick: 0, endTick: 3840 } });
  return { bridge, changed, failed, lease, start };
}

describe('owned human edit lease', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-29T00:00:00Z')); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('refreshes gestures, commits once and releases a bounded grace period', async () => {
    const { bridge, changed, failed, lease, start } = fixture(); start(); expect(await lease.ready).toBe(true);
    await vi.advanceTimersByTimeAsync(3_001); expect(bridge.refreshHumanLock).toHaveBeenCalledTimes(2);
    const edit = vi.fn(async () => true); expect(await lease.commit(edit)).toBe(true); expect(await lease.commit(edit)).toBe(false); expect(edit).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenLastCalledWith({ phase: 'grace', secondsRemaining: 15 });
    await vi.advanceTimersByTimeAsync(14_999); expect(bridge.releaseHumanLock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock');
    expect(changed).toHaveBeenLastCalledWith(undefined); expect(failed).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['cancel', 'timeout'] as const)('settles a waiting commit on %s and releases a late acquired ID', async kind => {
    const { bridge, changed, lease, start } = fixture(); const reply = deferred<{ acquired: boolean; lockId: string }>(); bridge.acquireHumanLock.mockReturnValueOnce(reply.promise);
    start(); const edit = vi.fn(async () => true); const committed = lease.commit(edit);
    if (kind === 'cancel') await lease.release(); else await vi.advanceTimersByTimeAsync(10_000);
    expect(await committed).toBe(false); expect(edit).not.toHaveBeenCalled();
    reply.resolve({ acquired: true, lockId: 'late-owned-id' }); await vi.advanceTimersByTimeAsync(0);
    expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('late-owned-id'); expect(changed).toHaveBeenLastCalledWith(undefined); expect(vi.getTimerCount()).toBe(0);
  });
  it('does not refresh or commit after acquisition is denied', async () => {
    const { bridge, failed, lease, start } = fixture(); bridge.acquireHumanLock.mockResolvedValueOnce({ acquired: false, lockId: '' }); start();
    expect(await lease.ready).toBe(false); const edit = vi.fn(async () => true); expect(await lease.commit(edit)).toBe(false);
    expect(edit).not.toHaveBeenCalled(); expect(bridge.refreshHumanLock).not.toHaveBeenCalled(); expect(bridge.releaseHumanLock).not.toHaveBeenCalled(); expect(failed).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['fresh', 'expired'] as const)('uses the %s expiry returned with the acquired lock', async kind => {
    const { bridge, changed, lease, start } = fixture();
    bridge.acquireHumanLock.mockResolvedValueOnce({ acquired: true, lockId: 'owned-note-lock', lock: { id: 'owned-note-lock', projectId: 'project', actorId: 'human-local', entityIds: ['clip'], phase: 'gesture', acquiredAt: new Date().toISOString(), expiresAt: expiry(kind === 'fresh' ? 10_000 : -1) } });
    start(); expect(await lease.ready).toBe(kind === 'fresh'); expect(bridge.refreshHumanLock).not.toHaveBeenCalled();
    if (kind === 'fresh') expect(changed).toHaveBeenLastCalledWith({ phase: 'gesture' });
    await lease.release(); expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(vi.getTimerCount()).toBe(0);
  });
  it('cancels before acquisition refresh completes and ignores its stale renewed deadline', async () => {
    const { bridge, changed, lease, start } = fixture(); const reply = deferred<{ refreshed: boolean; expiresAt: string }>(); bridge.refreshHumanLock.mockReturnValueOnce(reply.promise);
    start(); await vi.advanceTimersByTimeAsync(0); await lease.release(); expect(await lease.ready).toBe(false);
    reply.resolve({ refreshed: true, expiresAt: expiry() }); await vi.advanceTimersByTimeAsync(0);
    expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(changed).toHaveBeenLastCalledWith(undefined); expect(vi.getTimerCount()).toBe(0);
  });
  it('expires an unacknowledged pre-commit refresh and settles without dispatching', async () => {
    const { bridge, failed, lease, start } = fixture(); start(); await lease.ready;
    const reply = deferred<{ refreshed: boolean; expiresAt: string }>(); bridge.refreshHumanLock.mockReturnValueOnce(reply.promise);
    const edit = vi.fn(async () => true); const committed = lease.commit(edit); await vi.advanceTimersByTimeAsync(10_000);
    expect(await committed).toBe(false); expect(edit).not.toHaveBeenCalled(); expect(failed).toHaveBeenCalledWith(expect.stringContaining('expired'));
    reply.resolve({ refreshed: true, expiresAt: expiry() }); await vi.advanceTimersByTimeAsync(0); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['rejected', 'expired', 'invalid'] as const)('rejects a %s refresh without dispatching or keeping grace', async kind => {
    const { bridge, lease, start } = fixture(); start(); await lease.ready;
    if (kind === 'rejected') bridge.refreshHumanLock.mockRejectedValueOnce(new Error('Disconnected'));
    else bridge.refreshHumanLock.mockResolvedValueOnce({ refreshed: true, expiresAt: kind === 'invalid' ? 'invalid' : expiry(-1) });
    const edit = vi.fn(async () => true); expect(await lease.commit(edit)).toBe(false); expect(edit).not.toHaveBeenCalled();
    expect(bridge.holdHumanLock).not.toHaveBeenCalled(); expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(vi.getTimerCount()).toBe(0);
  });
  it.each([false, 'error'] as const)('releases failed edits (%s) without grace', async result => {
    const { bridge, lease, start } = fixture(); start(); await lease.ready;
    expect(await lease.commit(async () => { if (result === 'error') throw new Error('Edit failed'); return false; })).toBe(false);
    expect(bridge.holdHumanLock).not.toHaveBeenCalled(); expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(vi.getTimerCount()).toBe(0);
  });
  it('does not pretend release retracts an edit already dispatched, and creates no late grace', async () => {
    const { bridge, lease, start } = fixture(); start(); await lease.ready;
    const reply = deferred<boolean>(); const edit = vi.fn(() => reply.promise); const committed = lease.commit(edit); await vi.advanceTimersByTimeAsync(0); expect(edit).toHaveBeenCalledOnce();
    await lease.release(); reply.resolve(true); expect(await committed).toBe(true); expect(bridge.holdHumanLock).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it('retains the successful edit result if the later grace request fails', async () => {
    const { bridge, failed, lease, start } = fixture(); start(); await lease.ready;
    bridge.holdHumanLock.mockRejectedValueOnce(new Error('Disconnected'));
    expect(await lease.commit(async () => true)).toBe(true);
    expect(failed).toHaveBeenCalledWith(expect.stringContaining('was saved'));
    expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(vi.getTimerCount()).toBe(0);
  });
  it('ignores delayed hold acknowledgement after explicit release', async () => {
    const { bridge, changed, lease, start } = fixture(); start(); await lease.ready;
    const reply = deferred<{ held: boolean; expiresAt: string }>(); bridge.holdHumanLock.mockReturnValueOnce(reply.promise);
    const committed = lease.commit(async () => true); await vi.advanceTimersByTimeAsync(0); expect(bridge.holdHumanLock).toHaveBeenCalledOnce();
    await lease.release(); expect(await committed).toBe(true); reply.resolve({ held: true, expiresAt: expiry(15_000) }); await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith(undefined); expect(bridge.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-note-lock'); expect(vi.getTimerCount()).toBe(0);
  });
});
