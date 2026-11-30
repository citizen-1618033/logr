import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/pocketbase-server";
import { buildExportDocument } from "@/lib/data-transfer-server";

export const runtime = "nodejs";

// The whole account as one JSON file. Served as an attachment so the browser
// saves it rather than showing it.

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const document = await buildExportDocument();
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(document, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="logr-export-${stamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[export] failed:", err);
    return NextResponse.json({ error: "export_failed" }, { status: 500 });
  }
}
