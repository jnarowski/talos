import { beforeEach, describe, expect, it, vi } from "vitest";
import { type PendingTask, approvePending, dismissPending, donePending, fromTask, loadPending, quickAddText } from "./pendingTasks";
import { type Task, addTask, createTask, describeAndMove, fetchTasks, fetchTasksById, resolveTask } from "./todoist";

vi.mock("./todoist", () => ({
  addTask: vi.fn(),
  createTask: vi.fn(),
  describeAndMove: vi.fn(),
  fetchTasks: vi.fn(),
  fetchTasksById: vi.fn(),
  resolveTask: vi.fn(),
}));

const task = (over: Partial<Task> = {}): Task => ({
  id: "s1",
  content: "Send Q4 forecast to Barak",
  priority: 3,
  due: null,
  labels: ["suggested"],
  description: "Barak asked for it.\nFinance closes Oct 31.\n\nDue: friday\nFrom [Board](https://x.dev/1)",
  ...over,
});

const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.mocked(addTask).mockReset().mockImplementation(async () => void calls.push("add") as never);
  vi.mocked(createTask).mockReset().mockImplementation(async () => (calls.push("quick"), { id: "t1" }) as never);
  vi.mocked(describeAndMove).mockReset().mockImplementation(async () => void calls.push("update"));
  vi.mocked(resolveTask).mockReset().mockImplementation(async () => void calls.push("resolve"));
  vi.mocked(fetchTasksById).mockReset().mockResolvedValue([task()]);
});

describe("fromTask", () => {
  it("splits the description into context, due and source", () => {
    expect(fromTask(task())).toEqual({
      id: "s1",
      content: "Send Q4 forecast to Barak",
      meeting: "Board",
      url: "https://x.dev/1",
      context: "Barak asked for it.\nFinance closes Oct 31.",
      due: "friday",
      priority: 3,
      labels: ["suggested"],
    });
  });

  it("reads a source without a link, and no due or context", () => {
    const t = fromTask(task({ description: "From Slack: DM with Lulu" }));
    expect([t.meeting, t.url, t.due, t.context]).toEqual(["Slack: DM with Lulu", undefined, undefined, undefined]);
  });

  it("falls back to a generic source when the description has none", () => {
    expect(fromTask(task({ description: undefined })).meeting).toBe("Suggested");
  });
});

describe("loadPending", () => {
  it("reads the suggested label", async () => {
    vi.mocked(fetchTasks).mockResolvedValue([task()]);
    expect((await loadPending()).map((t) => t.id)).toEqual(["s1"]);
    expect(fetchTasks).toHaveBeenCalledWith("@suggested");
  });
});

describe("quickAddText", () => {
  it("appends the due date and priority the way quick-add reads them", () => {
    expect(quickAddText(fromTask(task()))).toBe("Send Q4 forecast to Barak friday p2");
    expect(quickAddText(fromTask(task({ priority: 1, description: "" })))).toBe("Send Q4 forecast to Barak");
  });
});

describe("deciding", () => {
  const s = (): PendingTask => fromTask(task({ labels: ["suggested", "work"] }));

  it("approving creates the task, then closes the suggestion as approved", async () => {
    await approvePending(s());
    expect(calls).toEqual(["add", "resolve"]);
    expect(addTask).toHaveBeenCalledWith({
      content: "Send Q4 forecast to Barak",
      description: "Barak asked for it.\nFinance closes Oct 31.\n\nFrom [Board](https://x.dev/1)",
      due_string: "friday",
      priority: 3,
    });
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "approved"]);
  });

  it("quick-adds an edited line, then sets the edited description and project", async () => {
    await approvePending(s(), { text: "Send it wed 2pm @work", context: " New notes ", projectId: "p9" });
    expect(calls).toEqual(["quick", "resolve", "update"]);
    expect(createTask).toHaveBeenCalledWith("Send it wed 2pm @work");
    expect(describeAndMove).toHaveBeenCalledWith("t1", "New notes\n\nFrom [Board](https://x.dev/1)", "p9");
  });

  it("adds the task undated, keeping the due phrase, when Todoist can't parse it", async () => {
    vi.mocked(addTask)
      .mockRejectedValueOnce(new Error('HTTP 400: {"error":"Invalid date format","error_code":42}'))
      .mockImplementationOnce(async () => void calls.push("add") as never);
    await approvePending({ ...s(), due: "start of next sprint" });
    expect(calls).toEqual(["add", "resolve"]);
    expect(addTask).toHaveBeenLastCalledWith({
      content: "Send Q4 forecast to Barak",
      description: "Barak asked for it.\nFinance closes Oct 31.\n\nDue: start of next sprint\nFrom [Board](https://x.dev/1)",
      priority: 3,
    });
  });

  it("leaves the suggestion open when creating the task fails", async () => {
    vi.mocked(addTask).mockRejectedValue(new Error("HTTP 500"));
    await expect(approvePending(s())).rejects.toThrow("HTTP 500");
    expect(resolveTask).not.toHaveBeenCalled();
  });

  it("doesn't create a task for a suggestion already resolved elsewhere", async () => {
    vi.mocked(fetchTasksById).mockResolvedValue([]);
    await approvePending(s());
    expect(calls).toEqual([]);
  });

  it("done closes it without creating a task", async () => {
    await donePending(s());
    expect(calls).toEqual(["resolve"]);
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "done"]);
  });

  it("dismissing closes it without creating a task", async () => {
    await dismissPending(s());
    expect(calls).toEqual(["resolve"]);
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "dismissed"]);
  });
});
