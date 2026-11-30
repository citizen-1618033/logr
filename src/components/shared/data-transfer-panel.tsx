"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { segmentedList, segmentedTab } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { useAppData } from "@/contexts/data-context";
import { useT } from "@/i18n";
import {
  parseExportDocument,
  summarizeDocument,
  totalCreated,
  type ExportDocument,
  type ImportMode,
  type ImportOutcome,
  type ParseFailure,
} from "@/domain/data-transfer";

/** Why a file was turned away, in the app's own words. */
const FAILURE_KEYS: Record<ParseFailure, string> = {
  not_json: "data.errorNotJson",
  not_logr_export: "data.errorNotExport",
  unsupported_version: "data.errorVersion",
  invalid: "data.errorInvalid",
};

const MODES: ImportMode[] = ["merge", "replace"];

/** The settings page's data section: take the account out as a file, and put
 *  a file back in. */
export function DataTransferPanel() {
  const { reload } = useAppData();
  const { toast } = useToast();
  const t = useT();

  const [exporting, setExporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const response = await fetch("/api/data/export");
      if (!response.ok) throw new Error("export failed");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `logr-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast(t("data.exportDone"), "success");
    } catch {
      toast(t("data.exportFailed"), "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-md font-semibold text-heading">{t("data.title")}</h2>
      <p className="text-md text-muted-foreground">{t("data.description")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => { void handleExport(); }} disabled={exporting}>
          <Download aria-hidden="true" />
          {exporting ? t("data.exporting") : t("data.export")}
        </Button>
        <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
          <Upload aria-hidden="true" />
          {t("data.import")}
        </Button>
      </div>
      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setImportOpen(false);
          reload();
        }}
      />
    </section>
  );
}

/** The import flow: pick a file, see what is in it, choose what happens to the
 *  data that is already here, then run it. */
function ImportDialog({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const t = useT();

  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [document, setDocument] = useState<ExportDocument | null>(null);
  const [failure, setFailure] = useState<ParseFailure | null>(null);
  const [mode, setMode] = useState<ImportMode>("merge");
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setFileName(null);
    setDocument(null);
    setFailure(null);
    setMode("merge");
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFile = async (file: File | null) => {
    setFileName(file?.name ?? null);
    setDocument(null);
    setFailure(null);
    if (!file) return;
    const parsed = parseExportDocument(await file.text());
    if (parsed.ok) {
      setDocument(parsed.document);
      return;
    }
    setFailure(parsed.reason);
  };

  const handleImport = async () => {
    if (!document || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, document }),
      });
      if (!response.ok) throw new Error("import failed");
      const outcome = (await response.json()) as ImportOutcome;

      const created = totalCreated(outcome);
      const parts = [t("data.importDone").replace("{n}", String(created))];
      if (outcome.skipped > 0) {
        parts.push(t("data.importSkipped").replace("{n}", String(outcome.skipped)));
      }
      toast(parts.join(", "), "success");
      reset();
      onImported();
    } catch {
      toast(t("data.importFailed"), "error");
    } finally {
      setBusy(false);
    }
  };

  const summary = document ? summarizeDocument(document) : null;

  return (
    <Dialog open={open} onClose={handleClose} title={t("data.importTitle")}>
      <div className="flex flex-col gap-4">
        <p className="text-md-minus text-muted-foreground">{t("data.importHint")}</p>

        <label className="flex flex-col gap-1.5">
          <span className="text-md-minus text-muted-foreground">{t("data.chooseFile")}</span>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => { void handleFile(e.target.files?.[0] ?? null); }}
            className="rounded-[10px] border border-line bg-card px-3 py-2 text-md text-ink shadow-rested file:mr-3 file:border-0 file:bg-wash file:px-2 file:py-1 file:text-sm file:font-medium file:text-ink focus:outline-none focus:ring-1 focus:ring-line"
          />
          {fileName && <span className="text-md-minus text-muted-foreground tnum">{fileName}</span>}
        </label>

        {failure && (
          <p className="border border-line bg-wash px-3 py-2.5 text-md text-destructive">
            {t(FAILURE_KEYS[failure])}
          </p>
        )}

        {summary && (
          <div className="border border-line bg-wash px-3 py-2.5 text-md text-heading">
            <p className="font-medium">
              {t("data.fileSummary").replace("{n}", String(summary.total))}
            </p>
            <p className="text-md-minus text-muted-foreground">
              {[
                `${summary.clients} ${t("sidebar.clients")}`,
                `${summary.projects} ${t("sidebar.projects")}`,
                `${summary.tasks} ${t("sidebar.tasks")}`,
                `${summary.sessions} ${t("sidebar.sessions")}`,
                `${summary.invoices} ${t("sidebar.invoices")}`,
              ].join(" · ")}
            </p>
            {summary.exportedAt && (
              <p className="text-md-minus text-muted-foreground">
                {t("data.exportedAt").replace("{date}", summary.exportedAt.slice(0, 10))}
              </p>
            )}
          </div>
        )}

        {document && (
          <div className="flex flex-col gap-2">
            <span className="text-md-minus text-muted-foreground">{t("data.mode")}</span>
            <div className={segmentedList} role="radiogroup" aria-label={t("data.mode")}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  className={segmentedTab}
                  data-state={mode === m ? "active" : "inactive"}
                  onClick={() => setMode(m)}
                >
                  {t(m === "merge" ? "data.modeMerge" : "data.modeReplace")}
                </button>
              ))}
            </div>
            <p className="text-md-minus text-muted-foreground">
              {t(mode === "merge" ? "data.modeMergeHint" : "data.modeReplaceHint")}
            </p>
            {mode === "replace" && (
              <p className="text-md-minus font-medium text-destructive">{t("data.modeReplaceWarning")}</p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="outline" onClick={handleClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!document || busy}
            onClick={() => { void handleImport(); }}
          >
            {busy ? t("data.importing") : t("data.startImport")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
