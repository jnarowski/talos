import { beforeEach, describe, expect, it, vi } from "vitest";
import { type PendingTask, approvePending, dismissPending, donePending, fromTask, loadPending } from "./pendingTasks";
import { type Task, addTask, fetchProjects, fetchSections, fetchTasks, fetchTasksById, resolveTask } from "./todoist";

vi.mock("./todoist", () => ({
  addTask: vi.fn(),
  fetchProjects: vi.fn(async () => [{ id: "sp", name: "Spectora" }, { id: "qf", name: "Quarterly Focus" }]),
  fetchSections: vi.fn(async () => [{ id: "ship", project_id: "qf", name: "Ship Search" }]),
  fetchTasks: vi.fn(),
  fetchTasksById: vi.fn(),
  resolveTask: vi.fn(),
}));

const task = (over: Partial<Task> = {}): Task => ({
  id: "s1",
  content: "Send Q4 forecast to Barak",
  priority: 3,
  due: null,
  labels: ["Suggested"],
  description: "Barak asked for it.\nFinance closes Oct 31.\n\nDue: friday\nFrom [Board](https://x.dev/1)",
  ...over,
});

const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.mocked(addTask).mockReset().mockImplementation(async () => (calls.push("add"), { id: "t1" }) as never);
  vi.mocked(resolveTask).mockReset().mockImplementation(async () => void calls.push("resolve"));
  vi.mocked(fetchTasksById).mockReset().mockResolvedValue([task()]);
});

describe("fromTask", () => {
  it("splits the description into context, due and source", () => {
    expect(fromTask(task())).toEqual({
      task: task(),
      id: "s1",
      content: "Send Q4 forecast to Barak",
      meeting: "Board",
      url: "https://x.dev/1",
      context: "Barak asked for it.\nFinance closes Oct 31.",
      due: "friday",
      priority: 3,
      labels: ["Suggested"],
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
  it("reads suggested tasks in Review, not agents' own ideas", async () => {
    vi.mocked(fetchTasks).mockResolvedValue([task()]);
    expect((await loadPending()).map((t) => t.id)).toEqual(["s1"]);
    expect(fetchTasks).toHaveBeenCalledWith("@Suggested & /Review");
  });
});

describe("deciding", () => {
  const s = (): PendingTask => fromTask(task({ labels: ["Suggested", "work"] }));

  it("approving creates the task, then closes the suggestion as approved", async () => {
    await approvePending(s());
    expect(calls).toEqual(["add", "resolve"]);
    expect(addTask).toHaveBeenCalledWith({
      content: "Send Q4 forecast to Barak",
      description: "Barak asked for it.\nFinance closes Oct 31.\n\nFrom [Board](https://x.dev/1)",
      due_string: "friday",
      priority: 3,
      labels: ["work"],
    });
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "Approved"]);
  });

  it("carries the deadline, labels and place over to the task", async () => {
    const full = (where: string) =>
      fromTask(task({ labels: ["Suggested", "Delegated", "People - Ben"], deadline: { date: "2027-01-08" }, description: `Why.\n\nWhere: ${where}\nFrom [Board](https://x.dev/1)` }));
    const added = async (where: string) => {
      await approvePending(full(where));
      return vi.mocked(addTask).mock.lastCall![0];
    };
    expect(await added("Quarterly Focus / Ship Search")).toMatchObject({
      labels: ["Delegated", "People - Ben"], deadline_date: "2027-01-08", project_id: "qf", section_id: "ship",
      description: "Why.\n\nFrom [Board](https://x.dev/1)",
    });
    expect(await added("spectora")).toMatchObject({ project_id: "sp" });
    const lost = await added("Gone / Away");
    expect(lost).not.toHaveProperty("project_id");
    expect(lost.description).toBe("Why.\n\nWhere: Gone / Away\n\nFrom [Board](https://x.dev/1)");
    expect([fetchProjects, fetchSections].every((f) => vi.mocked(f).mock.calls.length > 0)).toBe(true);
  });

  it("adds the task undated, keeping the due phrase, when Todoist can't parse it", async () => {
    vi.mocked(addTask)
      .mockRejectedValueOnce(new Error('HTTP 400: {"error":"Invalid date format","error_code":42}'))
      .mockImplementationOnce(async () => (calls.push("add"), { id: "t1" }) as never);
    await approvePending({ ...s(), due: "start of next sprint" });
    expect(calls).toEqual(["add", "resolve"]);
    expect(addTask).toHaveBeenLastCalledWith({
      content: "Send Q4 forecast to Barak",
      description: "Barak asked for it.\nFinance closes Oct 31.\n\nDue: start of next sprint\nFrom [Board](https://x.dev/1)",
      priority: 3,
      labels: ["work"],
    });
  });

  it("hands over the new task before the suggestion has closed", async () => {
    let close = () => {};
    vi.mocked(resolveTask).mockReturnValue(new Promise<void>((r) => (close = r)));
    const onCreated = vi.fn(async () => {});
    const approving = approvePending(s(), onCreated);
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("t1"));
    close();
    await approving;
  });

  it("still closes the suggestion when opening the new task fails", async () => {
    await expect(approvePending(s(), async () => Promise.reject(new Error("no Todoist app")))).rejects.toThrow("no Todoist app");
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "Approved"]);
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

  it("also swaps the older lowercase label", async () => {
    await dismissPending(fromTask(task({ labels: ["suggested", "work"] })));
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "Dismissed"], "Dismissed.");
  });

  it("done closes it without creating a task", async () => {
    await donePending(s());
    expect(calls).toEqual(["resolve"]);
    expect(resolveTask).toHaveBeenCalledWith("s1", ["Suggested", "work"], "Already done.");
  });

  it("dismissing closes it without creating a task", async () => {
    await dismissPending(s());
    expect(calls).toEqual(["resolve"]);
    expect(resolveTask).toHaveBeenCalledWith("s1", ["work", "Dismissed"], "Dismissed.");
  });
});
