const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const fileName = (path: unknown) => str(path)?.split("/").pop();
const host = (url: unknown) => {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return undefined;
  }
};
const words = (s: string) => s.replace(/[_-]+/g, " ").trim();

/** Claude's bookkeeping, which says nothing about the work. */
const HIDDEN = new Set(["ToolSearch", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "TaskOutput"]);

/** One short line for a tool Claude used ("Reading minutes.md"), or null for ones not worth showing. */
export function stepLabel(tool: string, input: unknown): string | null {
  if (HIDDEN.has(tool)) return null;
  const i = (input ?? {}) as Record<string, unknown>;
  const mcp = tool.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const server = words(mcp[1].replace(/^claude_ai_/, "").replace(/^plugin_[^_]+_/, ""));
    const name = server[0].toUpperCase() + server.slice(1);
    // "slack_read_channel" on Slack reads better as "read channel".
    const action = words(mcp[2]).replace(new RegExp(`^${server} `, "i"), "");
    return `${name}: ${action}`;
  }
  switch (tool) {
    case "Read":
      return `Reading ${fileName(i.file_path) ?? "a file"}`;
    case "Edit":
    case "Write":
    case "NotebookEdit":
      return `Editing ${fileName(i.file_path ?? i.notebook_path) ?? "a file"}`;
    case "Bash":
      return str(i.description) ?? "Running a command";
    case "Grep":
    case "Glob":
      return "Searching files";
    case "WebSearch":
      return `Searching the web${str(i.query) ? ` for “${i.query}”` : ""}`;
    case "WebFetch":
      return `Reading ${host(i.url) ?? "a web page"}`;
    case "Skill":
      return str(i.skill) ? `Using the ${i.skill} skill` : "Using a skill";
    case "Task":
    case "Agent":
      return str(i.description) ?? "Working on a side task";
    default:
      return tool;
  }
}
