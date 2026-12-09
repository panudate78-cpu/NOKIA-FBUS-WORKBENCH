/**
 * Liveness probe.
 *
 * The app has no database and no server-side state — everything is either
 * spoken over the serial cable from the browser or kept in localStorage.
 * This endpoint just confirms the bundle is being served.
 */
export const dynamic = "force-static";

export function GET() {
  return Response.json({ ok: true, storage: "local" });
}
