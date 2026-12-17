/** A bounded, opt-in experiment using only the already-tested read-only logo query. */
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
 * Seven reads separated by six 10-second intervals. The first establishes a
 * baseline, and the last follows at least one minute of repeated traffic.
 * An abort cannot cancel an in-flight FBUS request, but prevents further ones.
 */
export async function run6310iIdleTest(
  read: () => Promise<unknown | null>,
  signal: AbortSignal,
  onReply: (replies: number) => void = () => {},
  wait: (ms: number, signal: AbortSignal) => Promise<void> = waitForInterval,
): Promise<IdleTestResult> {
  let replies = 0;
  for (let i = 0; i < 7; i++) {
    if (signal.aborted) return { status: "stopped", replies };
    if (i > 0) await wait(10_000, signal);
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
