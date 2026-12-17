"use client";

import { useEffect, useRef, useState } from "react";
import type { Nk6510Logo } from "@/lib/nokia/nk6510-logo";
import { IDLE_TEST_MODES, type IdleTestMode, type IdleTestResult } from "@/lib/nokia/6310i-idle-test";

interface Props {
  connected: boolean;
  busy: boolean;
  identifiedModel?: string;
  onRead: () => Promise<Nk6510Logo | null>;
  onTest: (mode: IdleTestMode, signal: AbortSignal, onReply: (count: number) => void) => Promise<IdleTestResult>;
}

function LogoPreview({ logo }: { logo: Extract<Nk6510Logo, { status: "present" }> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#c7e998";
    ctx.fillRect(0, 0, logo.width, logo.height);
    ctx.fillStyle = "#14230e";
    for (let i = 0; i < logo.bits.length; i++) {
      if (logo.bits[i] === "1") ctx.fillRect(i % logo.width, Math.floor(i / logo.width), 1, 1);
    }
  }, [logo]);
  return <canvas ref={canvasRef} width={logo.width} height={logo.height}
    role="img" aria-label="Operator logo returned by the phone"
    className="max-w-full rounded border border-lime-300/30" style={{ width: logo.width * 4, imageRendering: "pixelated" }} />;
}

export function ReadOnly6310iLogo({ connected, busy, identifiedModel, onRead, onTest }: Props) {
  const [result, setResult] = useState<Nk6510Logo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [testing, setTesting] = useState(false);
  const active = useRef(false);
  const testController = useRef<AbortController | null>(null);
  const identified = identifiedModel?.trim().toUpperCase() === "NPL-1";
  useEffect(() => () => testController.current?.abort(), []);

  async function read() {
    if (active.current) return;
    active.current = true;
    setWorking(true);
    setResult(null);
    setMessage("Reading operator logo…");
    try {
      const reply = await onRead();
      setResult(reply);
      setMessage(!reply
        ? "No matching reply was received; the logo state is unknown. Check the FBUS monitor."
        : reply.status === "empty"
          ? "The phone returned an empty-logo response; it did not provide a bitmap."
          : "The phone returned an operator logo. The preview is experimental; compare it with the phone.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The operator-logo response could not be read.");
    } finally {
      active.current = false;
      setWorking(false);
    }
  }

  async function testIdle(mode: IdleTestMode) {
    if (active.current) return;
    const { reads, intervalMs, duration } = IDLE_TEST_MODES[mode];
    active.current = true;
    const controller = new AbortController();
    testController.current = controller;
    setTesting(true);
    setResult(null);
    setMessage(`Testing: requesting a logo reply now, then after each ${intervalMs / 1000}-second interval…`);
    try {
      const outcome = await onTest(mode, controller.signal, (count) => {
        setMessage(`Testing: ${count} of ${reads} matching replies received.`);
      });
      setMessage(outcome.status === "complete"
        ? `Test complete: ${reads} matching replies received over at least ${duration}. The phone remained responsive during this test; ongoing keep-alive is not yet verified.`
        : outcome.status === "no-reply"
          ? `Test stopped: no matching reply after ${outcome.replies} successful read(s). The link state is unknown.`
          : `Test stopped by user after ${outcome.replies} successful read(s).`);
    } catch (error) {
      setMessage(error instanceof Error ? `Test stopped: ${error.message}` : "The test stopped on an error.");
    } finally {
      testController.current = null;
      active.current = false;
      setTesting(false);
    }
  }

  return (
    <div className="panel space-y-4 p-4">
      <div>
        <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">6310i OPERATOR LOGO · READ ONLY</h2>
        <p className="mt-2 text-xs leading-relaxed text-lime-200/60">
          Experimental 6310i-specific read. This does not upload, delete or change a logo. It does not scan
          other logo slots. Upload and security operations remain disabled until verified.
        </p>
      </div>
      {!identified && <p className="text-xs text-amber-200">Connect and identify an NPL-1 before reading.</p>}
      <button onClick={() => void read()} disabled={!connected || busy || working || testing || !identified}
        className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40">
        {working ? "Reading…" : "Read operator logo"}
      </button>
      <div className="space-y-2 border-t border-lime-400/15 pt-4">
        <h3 className="text-sm font-semibold text-lime-200/80">Experimental connection test</h3>
        <p className="text-xs leading-relaxed text-lime-200/60">
          Test whether repeated traffic helps with idle timeouts. The short test sends 16 read-only logo
          requests, with a one-second pause after each reply; it takes at least 15 seconds. The longer test
          sends seven requests with 10-second pauses, taking at least one minute. No IMEI requests,
          uploads or automatic retries. Either test stops on a missing or invalid reply.
        </p>
        {testing ? (
          <button onClick={() => testController.current?.abort()}
            className="rounded border border-amber-400/50 px-4 py-2 text-sm text-amber-100">
            Stop test
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void testIdle("fast")} disabled={!connected || busy || working || !identified}
              className="rounded border border-lime-400/50 px-4 py-2 text-sm text-lime-200 disabled:opacity-40">
              Start 15-second test
            </button>
            <button onClick={() => void testIdle("slow")} disabled={!connected || busy || working || !identified}
              className="rounded border border-lime-400/50 px-4 py-2 text-sm text-lime-200 disabled:opacity-40">
              Start one-minute test
            </button>
          </div>
        )}
        {testing && <p className="text-xs text-lime-200/60">Leaving this screen also stops the test. An in-flight request may take a few seconds to finish.</p>}
      </div>
      {message && <p role="status" className="text-sm text-lime-100/80">{message}</p>}
      {result?.status === "present" && (
        <div className="space-y-2">
          <p className="mono text-xs text-lime-200/70">Network {result.networkCode} · {result.width}×{result.height}</p>
          <LogoPreview logo={result} />
        </div>
      )}
    </div>
  );
}
