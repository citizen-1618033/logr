"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { useAppData } from "@/contexts/data-context";
import { taskPickerOptions } from "@/domain/task-picker";
import { useT } from "@/i18n";
import { projectToneStyle } from "@/lib/project-tone";
import { cn } from "@/lib/utils";
import type { Task } from "@/types/database";

export interface TaskPickerProps {
  /** The selected task's id, or null when no task is attached. */
  value: string | null;
  /** Called when the selection changes: the task's id (null when cleared) and its name. */
  onChange: (taskId: string | null, name: string) => void;
  /** Called when the user chooses to create a task with the typed name. */
  onCreate?: (name: string) => Promise<void> | void;
  /** Limit the list to this project. The "no project" bucket stays on offer. */
  projectId?: string | null;
  /** Offer to create a task from the typed text (D9). Needs `onCreate`. */
  allowCreate?: boolean;
  placeholder?: string;
  /**
   * The text in the field. Pass it to control the field from the outside —
   * the picker then never touches the text on its own. Leave it out and the
   * picker keeps the text, showing the selected task's title until the user
   * types.
   */
  text?: string;
  /** Called on every keystroke in the field. */
  onTextChange?: (text: string) => void;
  /** Called when Enter is pressed and no option is active. */
  onSubmit?: () => void;
  /** A read-only field: the task is attached, the text cannot be edited (D7). */
  readOnly?: boolean;
  /** "solid" is a bordered field, "ghost" a borderless one for the title bar. */
  variant?: "solid" | "ghost";
  disabled?: boolean;
  /** The accessible name of the field. */
  ariaLabel?: string;
  className?: string;
}

/** A row in the list: a task, or the offer to create one. */
type Row = { kind: "task"; task: Task } | { kind: "create"; name: string };

const fieldBase =
  "w-full min-w-0 rounded-md text-ink outline-none placeholder:text-placeholder focus-visible:border-tertiary disabled:cursor-not-allowed disabled:opacity-50";

const fieldSolid = `${fieldBase} h-7 border border-line bg-card px-2 text-[13px] hover:border-gray-300`;

const fieldGhost = `${fieldBase} h-6 border-0 bg-transparent px-1.5 text-[12.5px]`;

const rowClass =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] text-ink";

/**
 * A combobox for choosing — and optionally creating — a task.
 *
 * The field is the combobox: it holds the typed text, the list below it is
 * the listbox, and `aria-activedescendant` points at the active option so
 * the keyboard never has to leave the field.
 *
 * Creating a task is always deliberate (D9): the typed text never creates
 * anything on its own, it only puts a "Create task «X»" row on the list,
 * and the task exists once that row is chosen.
 */
export function TaskPicker({
  value,
  onChange,
  onCreate,
  projectId,
  allowCreate = false,
  placeholder,
  text,
  onTextChange,
  onSubmit,
  readOnly = false,
  variant = "solid",
  disabled = false,
  ariaLabel,
  className,
}: TaskPickerProps) {
  const { tasks, projects } = useAppData();
  const t = useT();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = value ? tasks.find((task) => task.id === value) ?? null : null;
  const selectedName = selected?.name ?? "";

  const controlled = text !== undefined;
  /** What the user typed. The field falls back to the attached task's title
   *  or to the caller's text while nothing was typed. */
  const [draft, setDraft] = useState(selectedName);
  const [open, setOpen] = useState(false);
  /** True once the user typed — until then the field shows a task's title
   *  and the list must not be filtered by it. */
  const [typed, setTyped] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [creating, setCreating] = useState(false);

  // A task attached from the outside (the board started the clock on it)
  // changes what the field shows. Adjusting the state while rendering is
  // React's own pattern for "the props changed under me" — an effect would
  // paint the old title first.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setTyped(false);
    setActiveIndex(-1);
    if (!controlled) setDraft(selectedName);
  }

  /**
   * What the field shows: what the user typed, else the attached task's
   * title, else the text the caller owns. A task's title is what the field
   * shows — but it is never in the way of typing, because the first thing
   * typed replaces it.
   */
  const display = typed ? draft : selected ? selectedName : controlled ? text : draft;
  const query = typed ? draft : "";

  // The create handler is read through a ref: a caller that passes a new
  // function on every render must not invalidate the list on every tick.
  const onCreateRef = useRef(onCreate);
  useEffect(() => {
    onCreateRef.current = onCreate;
  }, [onCreate]);

  // What the list offers depends on whether creation is possible, not on
  // which function would do it — so a new function on every render does not
  // rebuild the list.
  const canCreate = allowCreate && !!onCreate;

  const options = useMemo(
    () => taskPickerOptions(tasks, { query, projectId }, canCreate),
    [tasks, query, projectId, canCreate],
  );

  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = options.tasks.map((task) => ({ kind: "task", task }));
    if (options.createName) list.push({ kind: "create", name: options.createName });
    return list;
  }, [options]);

  const optionId = useCallback(
    (index: number) => `${listboxId}-option-${index}`,
    [listboxId],
  );

  const choose = useCallback(
    (task: Task) => {
      setTyped(false);
      setActiveIndex(-1);
      setOpen(false);
      if (!controlled) setDraft(task.name);
      onChange(task.id, task.name);
    },
    [controlled, onChange],
  );

  const create = useCallback(
    async (name: string) => {
      const createTask = onCreateRef.current;
      if (!createTask) return;
      setCreating(true);
      try {
        await createTask(name);
        setTyped(false);
        setActiveIndex(-1);
        setOpen(false);
        if (!controlled) setDraft(name);
      } catch {
        /* the caller reports the failure — the row stays on the list */
      } finally {
        setCreating(false);
      }
    },
    [controlled],
  );

  const clear = useCallback(() => {
    setTyped(false);
    setActiveIndex(-1);
    setOpen(false);
    if (!controlled) setDraft("");
    onChange(null, "");
  }, [controlled, onChange]);

  const move = useCallback(
    (delta: number) => {
      const count = rows.length;
      if (count === 0) return;
      setActiveIndex((previous) => {
        if (previous < 0) return delta > 0 ? 0 : count - 1;
        return (previous + delta + count) % count;
      });
    },
    [rows.length],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(
          rows.length === 0 ? -1 : event.key === "ArrowDown" ? 0 : rows.length - 1,
        );
      } else {
        move(event.key === "ArrowDown" ? 1 : -1);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const row = activeIndex >= 0 ? rows[activeIndex] : null;
      if (row) {
        if (row.kind === "task") choose(row.task);
        else void create(row.name);
        return;
      }
      onSubmit?.();
      return;
    }
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    setTyped(true);
    setActiveIndex(-1);
    setOpen(true);
    setDraft(event.target.value);
    onTextChange?.(event.target.value);
  };

  const handleBlur = () => {
    setOpen(false);
    setActiveIndex(-1);
    // What was typed was a search, not a choice: the field falls back to
    // the attached task's title, or to the text the caller owns.
    setTyped(false);
  };

  const handleFocus = () => {
    setOpen(true);
    // The next keystroke replaces the title of the attached task instead of
    // landing behind it.
    inputRef.current?.select();
  };

  const active = activeIndex >= 0 && activeIndex < rows.length ? rows[activeIndex] : null;
  const activeId = active ? optionId(activeIndex) : undefined;

  return (
    <div className={cn("relative min-w-0", className)}>
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={open ? activeId : undefined}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-label={ariaLabel ?? t("tasks.pickerLabel")}
          autoComplete="off"
          spellCheck={false}
          value={display}
          placeholder={placeholder ?? t("tasks.pickerPlaceholder")}
          readOnly={readOnly}
          disabled={disabled}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          onFocus={handleFocus}
          onBlur={handleBlur}
          className={variant === "ghost" ? fieldGhost : fieldSolid}
        />
        {selected && !disabled && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={clear}
            aria-label={t("tasks.clearTask")}
            title={t("tasks.clearTask")}
            className="app-focus flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-tertiary hover:bg-wash hover:text-heading"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="app-pop-in app-portal absolute top-full left-0 z-50 mt-1 max-h-[260px] w-full min-w-[240px] overflow-auto rounded-lg border border-(--cal-raised-line) bg-popover p-1 shadow-dropdown">
          <ul id={listboxId} role="listbox" aria-label={t("tasks.pickerLabel")}>
            {rows.map((item, index) => {
              const isActive = index === activeIndex;
              if (item.kind === "create") {
                return (
                  <li
                    key="create"
                    id={optionId(index)}
                    role="option"
                    aria-selected={false}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => void create(item.name)}
                    className={cn(rowClass, isActive && "bg-wash")}
                  >
                    <Plus aria-hidden="true" className="size-3.5 shrink-0 text-tertiary" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("tasks.createOption").replace("{name}", item.name)}
                    </span>
                  </li>
                );
              }
              const projectName = item.task.project_id
                ? projectNames.get(item.task.project_id) ?? t("tasks.noProject")
                : t("tasks.noProject");
              return (
                <li
                  key={item.task.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={item.task.id === value}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(item.task)}
                  className={cn(rowClass, isActive && "bg-wash")}
                >
                  <span
                    aria-hidden="true"
                    style={projectToneStyle(item.task.project_id)}
                    className="size-2 shrink-0 rounded-full bg-(--bar)"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.task.name}</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="max-w-[110px] truncate rounded-[5px] bg-wash px-1.5 py-px text-[11px] text-tertiary">
                      {projectName}
                    </span>
                    <span className="text-[11px] text-tertiary/80">
                      {t(`tasks.${item.task.status}`)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>

          {rows.length === 0 && (
            <p className="px-2 py-2 text-md text-muted-foreground">
              {t("tasks.pickerEmpty")}
            </p>
          )}

          {creating && (
            <p className="px-2 py-1.5 text-[11.5px] text-tertiary">{t("common.loading")}</p>
          )}
        </div>
      )}
    </div>
  );
}
