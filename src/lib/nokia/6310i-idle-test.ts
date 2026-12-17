/** Bounded, opt-in experiments using the already-tested read-only logo query. */
export type IdleTestMode = "fast" | "slow";
export const IDLE_TEST_MODES = {
  fast: { reads: 16, intervalMs: 1_000, duration: "15 seconds" },
  slow: { reads: 7, intervalMs: 10_000, duration: "one minute" },
} as const;

export type IdleTestResult =
  | { status: "complete"; replies: number }
  | { status: "no-reply"; replies: number }
  | { status: "stopped"; replies: number };

function waitForInterval(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/**
 * The selected fixed schedule starts with a baseline read. Subsequent reads
 * wait for the previous reply plus the interval; they never overlap. An abort
 * cannot cancel an in-flight FBUS request, but prevents further ones.
 */
export async function run6310iIdleTest(
  read: () => Promise<unknown | null>,
  signal: AbortSignal,
  onReply: (replies: number) => void = () => {},
  wait: (ms: number, signal: AbortSignal) => Promise<void> = waitForInterval,
  mode: IdleTestMode = "slow",
): Promise<IdleTestResult> {
  if (mode !== "fast" && mode !== "slow") throw new Error("Unknown connection-test mode.");
  const { reads, intervalMs } = IDLE_TEST_MODES[mode];
  let replies = 0;
  for (let i = 0; i < reads; i++) {
    if (signal.aborted) return { status: "stopped", replies };
    if (i > 0) await wait(intervalMs, signal);
    if (signal.aborted) return { status: "stopped", replies };
    let response: unknown | null;
    try {
      response = await read();
    } catch (error) {
      if (signal.aborted) return { status: "stopped", replies };
      throw error;
    }
    if (signal.aborted) return { status: "stopped", replies };
    if (response === null) return { status: "no-reply", replies };
    onReply(++replies);
  }
  return { status: "complete", replies };
}
