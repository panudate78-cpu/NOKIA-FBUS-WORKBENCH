export type KeepAliveState = "off" | "running" | "paused" | "stopping" | "failed";
export interface KeepAliveStatus { state: KeepAliveState; message: string }

/**
 * Experimental, opt-in scheduler. `probe` must be the guarded read-only 6310i
 * operator-logo request. A timer is scheduled only after the previous reply.
 * Foreground operations take priority and never overlap the probe.
 */
export class KeepAlive6310i {
  private enabled = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerToken = 0;
  private inFlight: Promise<void> | null = null;
  private pauseCount = 0;
  private foregroundTail: Promise<void> = Promise.resolve();
  private generation = 0;

  constructor(
    private readonly probe: () => Promise<unknown | null>,
    private readonly canRun: () => boolean,
    private readonly onStatus: (status: KeepAliveStatus) => void,
    // Browser timer functions require the global object as their receiver.
    // Calling an unbound setTimeout as this.schedule() throws "Illegal invocation".
    private readonly schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = (fn, ms) => globalThis.setTimeout(fn, ms),
    private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void = (timer) => globalThis.clearTimeout(timer),
  ) {}

  private status(state: KeepAliveState, message: string) {
    if (!this.disposed) this.onStatus({ state, message });
  }

  private clearTimer() {
    const timer = this.timer;
    this.timer = null;
    this.timerToken++;
    if (timer !== null) {
      try {
        this.cancel(timer);
      } catch {
        // Even if a platform timer cannot be cancelled, invalidate its callback.
        this.enabled = false;
        this.generation++;
        this.status("failed", "Could not cancel the keep-alive timer. Keep-alive stopped.");
      }
    }
  }

  start() {
    if (this.enabled) return;
    if (this.disposed || this.inFlight || this.pauseCount) throw new Error("Keep-alive cannot start while stopping or while the phone is busy.");
    if (!this.canRun()) throw new Error("Open the port and identify an NPL-1 with the 6310i profile first.");
    this.enabled = true;
    this.generation++;
    this.status("running", "Starting experimental keep-alive; waiting for a logo reply.");
    this.scheduleNext(0);
  }

  private scheduleNext(delay: number) {
    this.clearTimer();
    if (!this.enabled || this.pauseCount || this.disposed) return;
    const generation = this.generation;
    const token = this.timerToken;
    try {
      this.timer = this.schedule(() => {
        if (token !== this.timerToken) return;
        this.timer = null;
        if (!this.enabled || this.pauseCount || generation !== this.generation || this.disposed) return;
        if (!this.canRun()) {
          this.fail("The port or identified 6310i is no longer available.");
          return;
        }
        const skipped = Symbol("probe cancelled before sending");
        const work = Promise.resolve().then(() => {
          if (!this.enabled || this.pauseCount || generation !== this.generation || this.disposed) return skipped;
          if (!this.canRun()) throw new Error("Port or identity changed");
          return this.probe();
        }).then((reply) => {
          if (!this.enabled || generation !== this.generation || this.disposed || reply === skipped) return;
          if (reply === null) {
            this.fail("No matching logo reply. Keep-alive stopped; phone state is unknown.");
          } else if (!this.pauseCount) {
            this.status("running", "Experimental keep-alive active; last logo reply received.");
          }
        }).catch(() => {
          if (this.enabled && generation === this.generation && !this.disposed)
            this.fail("Logo request failed or returned invalid data. Keep-alive stopped; phone state is unknown.");
        }).finally(() => {
          if (this.inFlight === work) this.inFlight = null;
          if (this.enabled && generation === this.generation && !this.pauseCount && !this.disposed)
            this.scheduleNext(1000);
        });
        this.inFlight = work;
      }, delay);
    } catch {
      this.fail("Could not schedule the keep-alive timer. Keep-alive stopped.");
    }
  }

  private fail(message: string) {
    this.enabled = false;
    this.generation++;
    this.clearTimer();
    this.status("failed", message);
  }

  /** Prevents the next probe immediately and waits for an in-flight one. */
  async runForeground<T>(fn: () => Promise<T>): Promise<T> {
    this.pauseCount++;
    this.clearTimer();
    if (this.enabled) this.status("paused", "Keep-alive paused while a phone operation runs.");
    let release!: () => void;
    const previous = this.foregroundTail;
    this.foregroundTail = new Promise<void>((resolve) => { release = resolve; });
    try {
      await previous;
      if (this.inFlight) await this.inFlight;
      return await fn();
    } finally {
      this.pauseCount--;
      release();
      if (this.enabled && !this.pauseCount && !this.disposed) {
        this.status("running", "Resuming experimental keep-alive; waiting for a logo reply.");
        this.scheduleNext(0);
      }
    }
  }

  async stop() {
    this.enabled = false;
    this.generation++;
    this.clearTimer();
    if (this.inFlight) {
      this.status("stopping", "Stopping; waiting for the current request to finish.");
      await this.inFlight;
    }
    this.status("off", "Keep-alive is off.");
  }

  dispose() {
    this.disposed = true;
    this.enabled = false;
    this.generation++;
    this.clearTimer();
  }
}
