import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/pocketbase-server";
import { applyImportDocument } from "@/lib/data-transfer-server";
import { ImportRequestSchema } from "@/domain/data-transfer";

export const runtime = "nodejs";

// Writes an export file into the signed-in account.
//
// A route handler rather than a Server Action: an export of a real account is
// bigger than the body a Server Action accepts, and the file has to travel
// as a plain POST anyway.
//
// The file is validated here, not in the browser — the browser's copy of the
// file is a convenience for the preview, never the gate.

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = ImportRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    const outcome = await applyImportDocument(parsed.data.document, parsed.data.mode);
    return NextResponse.json(outcome);
  } catch (err) {
    console.error("[import] failed:", err);
    return NextResponse.json({ error: "import_failed" }, { status: 500 });
  }
}
