import { describe, expect, it } from "vitest";
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  activityKey,
  clientKey,
  invoiceItemKey,
  invoiceKey,
  parseExportDocument,
  projectKey,
  sessionKey,
  summarizeDocument,
  taskKey,
  totalCreated,
  type ExportDocument,
} from "./data-transfer";

function document(over: Partial<ExportDocument> = {}): ExportDocument {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: "2026-02-03T10:00:00.000Z",
    settings: null,
    clients: [],
    projects: [],
    tasks: [],
    sessions: [],
    invoices: [],
    invoice_items: [],
    activities: [],
    ...over,
  };
}

describe("match keys", () => {
  it("treats a client with a different name as a different client", () => {
    expect(clientKey("Acme")).not.toBe(clientKey("Globex"));
  });

  it("ignores case and surrounding space in a client name", () => {
    expect(clientKey("  Acme ")).toBe(clientKey("acme"));
  });

  it("separates a project from its client", () => {
    expect(projectKey("c1", "Site")).not.toBe(projectKey("c2", "Site"));
  });

  it("separates a task from its project", () => {
    expect(taskKey("p1", "Fix")).not.toBe(taskKey("p2", "Fix"));
  });

  it("gives the no-project task bucket its own key", () => {
    expect(taskKey(null, "Fix")).not.toBe(taskKey("p1", "Fix"));
  });

  it("separates a session by its length", () => {
    expect(sessionKey("2026-02-03T10:00:00Z", 60, "Work")).not.toBe(
      sessionKey("2026-02-03T10:00:00Z", 120, "Work"),
    );
  });

  it("ignores case in an invoice number", () => {
    expect(invoiceKey("INV-01")).toBe(invoiceKey("inv-01"));
  });

  it("separates a line item by the session it bills", () => {
    expect(invoiceItemKey("i1", "s1", "Work")).not.toBe(invoiceItemKey("i1", "s2", "Work"));
  });

  it("separates an activity by when it happened", () => {
    expect(activityKey("c1", "call", "Intro", "2026-02-03T10:00:00Z")).not.toBe(
      activityKey("c1", "call", "Intro", "2026-02-04T10:00:00Z"),
    );
  });
});

describe("parseExportDocument", () => {
  it("rejects a file that is not JSON", () => {
    expect(parseExportDocument("not json")).toEqual({ ok: false, reason: "not_json" });
  });

  it("rejects JSON that is not a Logr export", () => {
    expect(parseExportDocument('{"format":"something-else","version":1}')).toEqual({
      ok: false,
      reason: "not_logr_export",
    });
  });

  it("rejects a file from a newer version", () => {
    const text = JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION + 1 });
    expect(parseExportDocument(text)).toEqual({ ok: false, reason: "unsupported_version" });
  });

  it("rejects an export whose records do not read", () => {
    const text = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      clients: [{ id: "c1", name: 42 }],
    });
    expect(parseExportDocument(text)).toEqual({ ok: false, reason: "invalid" });
  });

  it("accepts an export and fills in the collections it leaves out", () => {
    const text = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      clients: [{ id: "c1", name: "Acme" }],
    });
    const result = parseExportDocument(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.clients).toHaveLength(1);
    expect(result.document.sessions).toEqual([]);
  });

  it("accepts an export that carries every collection", () => {
    const text = JSON.stringify(
      document({
        clients: [{ id: "c1", name: "Acme" }],
        projects: [
          { id: "p1", client_id: "c1", name: "Site", billing_type: "hourly", status: "active" },
        ],
        sessions: [
          {
            id: "s1",
            name: "Work",
            started_at: "2026-02-03T10:00:00.000Z",
            duration_seconds: 60,
            rate: 10,
            billing_type: "hourly",
            payment_status: "unpaid",
          },
        ],
      }),
    );
    const result = parseExportDocument(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.sessions[0].duration_seconds).toBe(60);
    expect(result.document.projects[0].client_id).toBe("c1");
  });
});

describe("summarizeDocument", () => {
  it("counts every collection together", () => {
    const summary = summarizeDocument(
      document({
        clients: [{ id: "c1", name: "Acme" }, { id: "c2", name: "Globex" }],
        sessions: [
          {
            id: "s1",
            name: "Work",
            started_at: "2026-02-03T10:00:00.000Z",
            duration_seconds: 60,
            rate: 10,
            billing_type: "hourly",
            payment_status: "unpaid",
          },
        ],
      }),
    );
    expect(summary.clients).toBe(2);
    expect(summary.sessions).toBe(1);
    expect(summary.total).toBe(3);
  });

  it("reports when the file was written", () => {
    expect(summarizeDocument(document()).exportedAt).toBe("2026-02-03T10:00:00.000Z");
  });

  it("says nothing about the date when the file does not carry one", () => {
    const summary = summarizeDocument(document({ exported_at: undefined }));
    expect(summary.exportedAt).toBeNull();
  });
});

describe("totalCreated", () => {
  it("adds up everything an import wrote", () => {
    expect(
      totalCreated({
        mode: "merge",
        created: {
          clients: 1,
          projects: 2,
          tasks: 3,
          sessions: 4,
          invoices: 5,
          invoiceItems: 6,
          activities: 7,
        },
        skipped: 0,
        removed: 0,
      }),
    ).toBe(28);
  });
});
