import { FileUp, List, Trash2 } from "lucide-react";
import { useRef, useState, useCallback, type ChangeEvent } from "react";
import { z } from "zod";
import type { DashboardStudent } from "../shared/teacher-dashboard";
import Dialog from "./Dialog";

const storageKey = "wl-local-roster-v1";
const rosterSchema = z.strictObject({
  schema_version: z.literal(1),
  records: z
    .array(
      z.strictObject({
        id: z.string().regex(/^\d{2,6}$/),
        class_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        name: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .regex(/^[^\u0000-\u001F\u007F]+$/u),
      }),
    )
    .min(1)
    .max(3000),
});

function parseRoster(content: string) {
  const { records } = rosterSchema.parse(
    JSON.parse(content.replace(/^\uFEFF/, "")),
  );
  const entries = new Map(records.map((row) => [row.id, row]));
  if (entries.size !== records.length) throw new Error("名册中有重复学号");
  return entries;
}

function loadRoster(): ReturnType<typeof parseRoster> {
  if (window.isSecureContext) {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return parseRoster(saved);
    } catch {
      // A stale file or unavailable storage leaves the page in alias mode.
    }
  }
  return new Map();
}

export function useLocalRoster() {
  const [entries, setEntries] = useState(loadRoster);
  const [showNames, setShowNames] = useState(false);

  function importRoster(content: string) {
    const incoming = parseRoster(content);
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        schema_version: 1,
        records: [...incoming.values()],
      }),
    );
    setEntries(incoming);
    setShowNames(true);
  }

  function clearRoster() {
    setEntries(new Map());
    setShowNames(false);
    localStorage.removeItem(storageKey);
  }

  const nameFor = useCallback(
    (student: DashboardStudent) => {
      if (!showNames) return null;
      const row = entries.get(student.id);
      return (
        (row?.class_id === student.classId ? row.name : null) ?? student.name
      );
    },
    [entries, showNames],
  );

  return {
    size: entries.size,
    showNames,
    setShowNames,
    nameFor,
    importRoster,
    clearRoster,
  };
}

export function LocalRosterControls({
  roster,
  hasTeacherNames,
  onViewChange,
}: {
  roster: ReturnType<typeof useLocalRoster>;
  hasTeacherNames: boolean;
  onViewChange: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [managing, setManaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canImport = window.isSecureContext;
  const hasNames = Boolean(roster.size || hasTeacherNames);
  if (!canImport && !hasNames) return null;

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 1024 * 1024) throw new Error("名册文件过大");
      roster.importRoster(await file.text());
      onViewChange();
      setManaging(false);
    } catch (cause) {
      const message =
        cause instanceof z.ZodError || cause instanceof SyntaxError
          ? "无法读取，请选择学号、班级和姓名对照 JSON"
          : cause instanceof DOMException
            ? "浏览器暂时无法读取或保存名册"
            : cause instanceof Error
              ? cause.message
              : "导入失败";
      setError(message);
      setManaging(true);
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    try {
      roster.clearRoster();
      onViewChange();
      setManaging(false);
    } catch {
      setError("浏览器暂时无法清除名册");
    }
  }

  return (
    <div className="local-roster-controls">
      {hasNames && (
        <div className="local-roster-modes" role="group" aria-label="姓名显示">
          <button
            type="button"
            aria-pressed={roster.showNames}
            onClick={() => {
              if (roster.showNames) return;
              roster.setShowNames(true);
              onViewChange();
            }}
          >
            姓名
          </button>
          <button
            type="button"
            aria-pressed={!roster.showNames}
            onClick={() => {
              if (!roster.showNames) return;
              roster.setShowNames(false);
              onViewChange();
            }}
          >
            代号
          </button>
        </div>
      )}
      {canImport && (
        <>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            aria-label="姓名对照文件"
            hidden
            onChange={readFile}
          />
          <button
            type="button"
            className={
              roster.size
                ? "icon-button local-roster-manage"
                : "text-button local-roster-import"
            }
            aria-label={roster.size ? "管理本机名册" : "导入姓名对照"}
            title={roster.size ? "管理本机名册" : "导入姓名对照"}
            disabled={busy}
            onClick={() => {
              setError("");
              if (roster.size) setManaging(true);
              else fileInput.current?.click();
            }}
          >
            {roster.size ? (
              <List size={17} />
            ) : (
              <>
                <FileUp size={16} /> 导入姓名对照
              </>
            )}
          </button>
          <Dialog
            open={managing}
            title="本机名册"
            className="local-roster-dialog"
            onClose={() => setManaging(false)}
          >
            {roster.size > 0 && <p className="muted">{roster.size} 人</p>}
            {error && <p role="alert">{error}</p>}
            <div className="local-roster-actions">
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <FileUp size={17} /> {roster.size ? "更换名册" : "导入名册"}
              </button>
              {roster.size > 0 && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={clear}
                >
                  <Trash2 size={17} /> 清除名册
                </button>
              )}
            </div>
          </Dialog>
        </>
      )}
    </div>
  );
}
