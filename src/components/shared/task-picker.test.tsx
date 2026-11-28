// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Task } from "@/types/database";

const state = vi.hoisted(() => ({
  tasks: [] as Task[],
  projects: [] as Project[],
  strings: {} as Record<string, string>,
}));

vi.mock("@/contexts/data-context", () => ({
  useAppData: () => ({ tasks: state.tasks, projects: state.projects }),
}));

vi.mock("@/i18n", () => ({
  useT: () => (key: string) => state.strings[key] ?? key,
}));

const { TaskPicker } = await import("./task-picker");

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: "t1",
    user_id: "u1",
    project_id: "p1",
    name: "Fix the login loop",
    description: null,
    status: "todo",
    priority: "normal",
    estimate_minutes: null,
    due_date: null,
    position: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

const projects: Project[] = [
  {
    id: "p1",
    user_id: "u1",
    client_id: "c1",
    name: "Website",
    billing_type: "hourly",
    rate: 80,
    fixed_budget: null,
    status: "active",
    jira_avatar_url: null,
    created_at: "",
  },
  {
    id: "p2",
    user_id: "u1",
    client_id: "c1",
    name: "Audit",
    billing_type: "fixed",
    rate: 120,
    fixed_budget: null,
    status: "active",
    jira_avatar_url: null,
    created_at: "",
  },
];

const tasks: Task[] = [
  makeTask({ id: "t1", name: "Fix the login loop", project_id: "p1", status: "todo" }),
  makeTask({ id: "t2", name: "Ship the release", project_id: "p2", status: "in_progress" }),
  makeTask({ id: "t3", name: "Write the docs", project_id: null, status: "done" }),
];

function setup(props: Partial<React.ComponentProps<typeof TaskPicker>> = {}) {
  const onChange = vi.fn();
  const onCreate = vi.fn();
  render(
    <TaskPicker value={null} onChange={onChange} {...props} />,
  );
  const input = screen.getByRole("combobox") as HTMLInputElement;
  return { input, onChange, onCreate: props.onCreate ?? onCreate };
}

describe("TaskPicker", () => {
  beforeEach(() => {
    state.tasks = tasks;
    state.projects = projects;
    state.strings = {
      "tasks.pickerLabel": "Task",
      "tasks.pickerEmpty": "No tasks yet",
      "tasks.createOption": "Create task «{name}»",
      "tasks.clearTask": "Remove task",
      "tasks.noProject": "No project",
      "tasks.todo": "To do",
      "tasks.in_progress": "In progress",
      "tasks.done": "Done",
    };
  });

  it("is a combobox that opens on focus", () => {
    const { input } = setup();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-controls")).toBeTruthy();

    fireEvent.focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Fix the login loopWebsiteTo do",
      "Ship the releaseAuditIn progress",
      "Write the docsNo projectDone",
    ]);
  });

  it("filters the list as the user types", () => {
    const { input } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "ship" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("Ship the release");
  });

  it("moves the active option with the arrow keys and picks it with Enter", () => {
    const { input, onChange } = setup();
    fireEvent.focus(input);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("t1", "Fix the login loop");
  });

  it("closes the list on Escape", () => {
    const { input } = setup();
    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("offers to create a task, and creates it only when the row is chosen", async () => {
    const onCreate = vi.fn();
    const { input, onChange } = setup({ allowCreate: true, onCreate });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "New thing" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toBe("Create task «New thing»");
    // Typing alone creates nothing.
    expect(onCreate).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(options[0]);
    });
    expect(onCreate).toHaveBeenCalledWith("New thing");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not offer to create a task that already exists", () => {
    const onCreate = vi.fn();
    const { input } = setup({ allowCreate: true, onCreate });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Ship the release" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("Ship the release");
  });

  it("never offers to create a task without an onCreate handler", () => {
    const { input } = setup({ allowCreate: true });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "New thing" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("filters to the project and keeps the no-project bucket", () => {
    const { input } = setup({ projectId: "p1" });
    fireEvent.focus(input);

    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Fix the login loopWebsiteTo do",
      "Write the docsNo projectDone",
    ]);
  });

  it("clears the selection", () => {
    const { onChange } = setup({ value: "t1" });
    fireEvent.click(screen.getByRole("button", { name: "Remove task" }));
    expect(onChange).toHaveBeenCalledWith(null, "");
  });

  it("shows the selected task's title", () => {
    const { input } = setup({ value: "t1" });
    expect(input.value).toBe("Fix the login loop");
  });

  it("shows the task's title even when the caller owns the text", () => {
    const { input } = setup({ value: "t1", text: "the caller's text" });
    expect(input.value).toBe("Fix the login loop");
  });

  it("shows the caller's text when no task is attached", () => {
    const { input } = setup({ text: "the caller's text" });
    expect(input.value).toBe("the caller's text");
  });

  it("lets the user search over the task's title", () => {
    const { input } = setup({ value: "t1", text: "the caller's text" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "ship" } });
    expect(input.value).toBe("ship");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("Ship the release");
  });

  it("calls onSubmit when Enter is pressed without an active option", () => {
    const onSubmit = vi.fn();
    const { input } = setup({ onSubmit });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
