"use client";

import { useEffect, useRef, useState } from "react";
import type { Nk6510Logo } from "@/lib/nokia/nk6510-logo";

interface Props {
  connected: boolean;
  busy: boolean;
  identifiedModel?: string;
  onRead: () => Promise<Nk6510Logo | null>;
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

export function ReadOnly6310iLogo({ connected, busy, identifiedModel, onRead }: Props) {
  const [result, setResult] = useState<Nk6510Logo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const identified = identifiedModel?.trim().toUpperCase() === "NPL-1";

  async function read() {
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
      setWorking(false);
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
      <button onClick={() => void read()} disabled={!connected || busy || working || !identified}
        className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40">
        {busy ? "Reading…" : "Read operator logo"}
      </button>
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
