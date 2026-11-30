import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness probe for the deploy platform.
 *
 * It says the process is up and serving, nothing more: the app renders
 * without the database, so a 200 here is the one thing a deploy can wait
 * for before it hands over traffic. Whether the data is reachable is a
 * different question, and a failing database should not hold back a deploy
 * of code that does not touch it.
 */
export function GET() {
  return NextResponse.json({ status: "ok" });
}
