import type { AIMuseDesktopAPI, HumanLockRequest } from '../common/contracts';

type Bridge = Pick<AIMuseDesktopAPI, 'acquireHumanLock' | 'refreshHumanLock' | 'holdHumanLock' | 'releaseHumanLock'>;
export type HumanEditStatus = { phase: 'acquiring' | 'gesture' | 'committing' } | { phase: 'grace'; secondsRemaining: number };

/** One owned editor gesture. Late IPC replies can release only this lease's ID. */
export class HumanEditLease {
  readonly ready: Promise<boolean>;
  private settleReady!: (ready: boolean) => void;
  private stopped: Promise<void>;
  private settleStopped!: () => void;
  private alive = true;
  private started = false;
  private running = false;
  private editDispatched = false;
  private id?: string;
  private releasePromise?: Promise<void>;
  private refreshPromise?: Promise<boolean>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private countdown?: ReturnType<typeof setInterval>;
  private expiry?: ReturnType<typeof setTimeout>;

  constructor(private bridge: Bridge, private changed: (status?: HumanEditStatus) => void, private failed: (message: string) => void, private wording = { edit: 'note edit', object: 'note' }) {
    this.ready = new Promise(resolve => { this.settleReady = resolve; });
    this.stopped = new Promise(resolve => { this.settleStopped = resolve; });
  }

  start(request: HumanLockRequest): void {
    if (this.started || !this.alive) return;
    this.started = true; this.changed({ phase: 'acquiring' });
    this.expiry = setTimeout(() => this.fail(`The ${this.wording.edit} lock request timed out. Try the gesture again.`), 10_000);
    void this.acquire(request);
  }

  private async acquire(request: HumanLockRequest): Promise<void> {
    try {
      const result = await this.bridge.acquireHumanLock(request);
      this.id = result.lockId;
      if (!this.alive) { await this.releaseOwned(); return; }
      if (!result.acquired || !this.id) { this.fail(result.reason ?? `The ${this.wording.edit} lock could not be acquired.`); return; }
      if (result.lock?.expiresAt) {
        if (!this.armExpiry(result.lock.expiresAt)) return;
      } else if (!await this.refresh()) return;
      if (!this.alive) return;
      this.changed({ phase: 'gesture' }); this.settleReady(true);
      this.heartbeat = setInterval(() => { void this.refresh(); }, 3_000);
    } catch (cause) { this.fail(cause instanceof Error ? cause.message : String(cause)); }
  }

  private armExpiry(expiresAt?: string): boolean {
    const deadline = expiresAt ? Date.parse(expiresAt) : NaN;
    if (!Number.isFinite(deadline) || deadline <= Date.now()) { this.expired(); return false; }
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.expired(), deadline - Date.now());
    return true;
  }

  private expired(): void {
    this.fail(this.editDispatched ? `The ${this.wording.edit} protection expired after saving started. Check the ${this.wording.object} before trying again.` : `The ${this.wording.edit} lock expired. Try the gesture again.`);
  }

  private refresh(): Promise<boolean> {
    if (!this.alive || !this.id) return Promise.resolve(false);
    if (this.refreshPromise) return this.refreshPromise;
    const refreshed = this.bridge.refreshHumanLock(this.id).then(result => {
      if (!this.alive) return false;
      if (!result.refreshed) { this.expired(); return false; }
      return this.armExpiry(result.expiresAt);
    }).catch(cause => { this.fail(cause instanceof Error ? cause.message : String(cause)); return false; });
    this.refreshPromise = Promise.race([refreshed, this.stopped.then(() => false)]).finally(() => { this.refreshPromise = undefined; });
    return this.refreshPromise;
  }

  /** Wait for acquisition and a fresh lease before dispatching one canonical edit. */
  async commit(edit: () => Promise<boolean>): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    if (!await this.ready || !this.alive || !await this.refresh() || !this.alive) return false;
    this.changed({ phase: 'committing' });
    this.editDispatched = true;
    let committed: boolean;
    try {
      committed = await edit();
    } catch (cause) { this.fail(cause instanceof Error ? cause.message : String(cause)); return false; }
    // An already dispatched edit cannot be retracted by releasing its lock.
    if (!this.alive) return committed;
    if (committed) {
      try { await this.hold(); }
      catch (cause) { this.fail(`The ${this.wording.edit} was saved, but its protected grace period failed: ${cause instanceof Error ? cause.message : String(cause)}`); }
    } else await this.release();
    return committed;
  }

  private async hold(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat); this.heartbeat = undefined;
    if (this.refreshPromise) await this.refreshPromise;
    if (!this.alive || !this.id) return;
    const result = await Promise.race([this.bridge.holdHumanLock(this.id), this.stopped.then(() => undefined)]);
    if (!this.alive || !result) return;
    const deadline = result.expiresAt ? Date.parse(result.expiresAt) : NaN;
    if (!result.held || !Number.isFinite(deadline) || deadline <= Date.now()) { this.fail(`The completed ${this.wording.edit} could not retain its protected grace period.`); return; }
    if (this.expiry) clearTimeout(this.expiry); this.expiry = undefined;
    const update = () => {
      if (!this.alive) return;
      const secondsRemaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (!secondsRemaining) { void this.release(); return; }
      this.changed({ phase: 'grace', secondsRemaining });
    };
    update(); if (this.alive) this.countdown = setInterval(update, 250);
  }

  private fail(message: string): void {
    if (!this.alive) return;
    void this.release(); this.failed(message);
  }

  private releaseOwned(): Promise<void> {
    if (!this.id) return Promise.resolve();
    if (!this.releasePromise) this.releasePromise = this.bridge.releaseHumanLock(this.id).catch(cause => this.failed(`Could not release the ${this.wording.edit} lock: ${cause instanceof Error ? cause.message : String(cause)}`));
    return this.releasePromise;
  }

  release(): Promise<void> {
    if (this.alive) {
      this.alive = false; this.settleReady(false); this.settleStopped();
      if (this.expiry) clearTimeout(this.expiry);
      if (this.heartbeat) clearInterval(this.heartbeat);
      if (this.countdown) clearInterval(this.countdown);
      this.changed(undefined);
    }
    return this.releaseOwned();
  }
}
