// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { YearGoal } from "../widgets/quarterlyFocus";
import weekFixture from "../widgets/fixtures/week.json";
import { parseWeek, type WeekData } from "../widgets/week";
import RecapView from "./RecapView";
import { applyDirectionEdits, buildRidgeGeometry, makeInitialDirectionDraft } from "./recapUtils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let writeResult: number | Error = 42;
const invokeMock = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
  if (cmd === "write_config_file") {
    if (writeResult instanceof Error) throw writeResult;
    return writeResult;
  }
  return undefined;
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args),
}));

const YEAR_GOALS: YearGoal[] = [
  { id: "make-search-fast", title: "Make search fast", success: "p95 under 200 ms for every customer.", done: false },
  { id: "lead-project", title: "Lead a project end to end", success: "Shipped from proposal to launch.", done: true },
];

function makeRichWeek(): WeekData {
  return {
    version: 1,
    period: {
      start: "2027-02-15",
      end: "2027-02-19",
      label: "Feb 15 – 19, 2027",
      week: "2027-W07",
    },
    updatedAt: "2027-02-19T16:00:00-07:00",
    workHours: { start: 9, end: 15, includeWeekend: false },
    plan: {
      status: "confirmed",
      confirmedAt: "2027-02-15T08:45:00-07:00",
      priorities: [
        {
          id: "p-indexing",
          title: "Cut over final three large tenants",
          goalId: "make-search-fast",
          projectId: "indexing-pipeline",
          done: false,
          url: "https://linear.app/acme/project/indexing-pipeline-abc123",
        },
        {
          id: "p-ranking",
          title: "Approve events column migration",
          goalId: "make-search-fast",
          projectId: "ranking-v2",
          done: false,
          url: null,
        },
      ],
      practice: "Finish one concrete milestone before opening Slack.",
      letGo: "Deferring telemetry cleanup until after Mar 15.",
      focusBlocks: [
        {
          id: "fb-1",
          title: "Deep work: ranking dashboard",
          date: "2027-02-18",
          start: "11:00",
          end: "12:30",
          goalId: "make-search-fast",
          priorityId: "p-ranking",
        },
      ],
      capacity: {
        workHours: 30,
        meetingHours: 10.5,
        focusHours: 8,
        openHours: 11.5,
        load: "balanced",
        note: null,
      },
    },
    recap: {
      headline: "Seven of ten large tenants are now on the new search index",
      lede: "p95 latency dropped from 410 ms to 240 ms after the backfill fix.",
      days: [
        { date: "2027-02-15", weekday: "Mon", summary: "Confirmed priorities and scoped backfill.", focusHours: 2.5, meetingHours: 2 },
        { date: "2027-02-16", weekday: "Tue", summary: "Cut over four tenants cleanly.", focusHours: 3, meetingHours: 1.5 },
        { date: "2027-02-17", weekday: "Wed", summary: "Reviewed backfill fix; p95 dropped to 240 ms.", focusHours: 3.5, meetingHours: 1 },
        { date: "2027-02-18", weekday: "Thu", summary: "Drafted events-column proposal.", focusHours: 1, meetingHours: 3.5 },
        { date: "2027-02-19", weekday: "Fri", summary: "Published weekly update and prepped next week.", focusHours: 2, meetingHours: 2 },
      ],
      high: "Watching search p95 drop by nearly half on live tenants.",
      low: "Thursday afternoon slipped into reactive schema threads.",
      moved: [
        {
          title: "Indexing pipeline",
          goalId: "make-search-fast",
          detail: "7 of 10 large tenants migrated.",
          url: "https://linear.app/acme/project/indexing-pipeline-abc123",
        },
      ],
      stuck: [
        {
          title: "Ranking v2 dashboard",
          goalId: "make-search-fast",
          detail: "Waiting on events table column.",
          url: null,
        },
      ],
      practice: "Protected three morning blocks before opening Slack.",
      letGo: "Skipped optional telemetry refactor.",
    },
    goals: [
      {
        id: "make-search-fast",
        title: "Make search fast",
        milestones: { done: 2, total: 3 },
        health: "onTrack",
        weeks: [
          {
            week: "2027-02-08",
            total: 2,
            bySource: { todoist: 1, obsidian: 1, linear: 0, meeting: 0 },
            actions: [
              { date: "2027-02-10", source: "obsidian", title: "Captured backfill rollback notes", url: "obsidian://open?vault=Notes&file=Backfill" },
              { date: "2027-02-11", source: "todoist", title: "Confirm tenant cutover order", url: "todoist://task?id=101" },
            ],
          },
          {
            week: "2027-02-15",
            total: 4,
            bySource: { todoist: 1, obsidian: 1, linear: 1, meeting: 1 },
            actions: [
              {
                date: "2027-02-16",
                source: "linear",
                title: "Migrated four large tenants to new index",
                url: "https://linear.app/acme/project/indexing-pipeline-abc123",
              },
              {
                date: "2027-02-17",
                source: "obsidian",
                title: "Logged latency benchmark comparison",
                url: "obsidian://open?vault=Notes&file=Benchmarks",
              },
              {
                date: "2027-02-18",
                source: "todoist",
                title: "Draft events-column migration ticket",
                url: "todoist://task?id=202",
              },
              {
                date: "2027-02-19",
                source: "meeting",
                title: "Search sync: aligned on final tenant wave",
                url: null,
              },
            ],
          },
        ],
      },
      {
        id: "get-stronger",
        title: "Get stronger",
        milestones: { done: 1, total: 4 },
        health: "atRisk",
        weeks: [
          {
            week: "2027-02-15",
            total: 1,
            bySource: { todoist: 1, obsidian: 0, linear: 0, meeting: 0 },
            actions: [{ date: "2027-02-18", source: "todoist", title: "Booked fall half marathon", url: null }],
          },
        ],
      },
    ],
    coaches: [
      {
        slug: "deep-work-shield",
        label: "Deep Work Shield",
        hits: 4,
        chances: 5,
        rubricVersion: "1.2",
        trend: "up",
        best: "Held uninterrupted 90-minute blocks Mon–Wed.",
        miss: "Opened Slack at 9:10 on Thursday before starting the schema doc.",
        moments: [
          { date: "2027-02-15", measure: "Morning maker block", hit: true, whatHappened: "Finished backfill scope before chat." },
          { date: "2027-02-16", measure: "Morning maker block", hit: true, whatHappened: "Cut over 4 tenants cleanly." },
          { date: "2027-02-17", measure: "Morning maker block", hit: true, whatHappened: "Reviewed Priya's fix undisturbed." },
          { date: "2027-02-18", measure: "Morning maker block", hit: false, whatHappened: "Jumped into reactive schema thread at 9:10." },
        ],
      },
      {
        slug: "evening-boundary",
        label: "Evening Boundary",
        hits: 3,
        chances: 5,
        rubricVersion: "2.0",
        trend: null,
        best: "Closed laptop by 5:15 PM on Monday and Wednesday.",
        miss: "Checked alerts after dinner on Tuesday.",
        moments: [
          { date: "2027-02-16", measure: "Laptop closed by 5:30", hit: false, whatHappened: "Monitored late tenant reindex from couch." },
        ],
      },
    ],
    feeds: [
      {
        id: "craft-notes",
        title: "Team & Craft Notes",
        placement: "recap",
        items: [{ title: "Query planner notes from Sam", subtitle: "Shared in #search-eng", date: "2027-02-18", url: "https://example.com/notes/1" }],
      },
      {
        id: "weekend-events",
        title: "Local Weekend Events",
        placement: "both",
        items: [{ title: "Saturday Farmers Market", subtitle: "9:00 AM · Civic Plaza", date: "2027-02-20", url: "https://example.com/events/market" }],
      },
      {
        id: "monday-plan-only",
        title: "Monday Triage Queue",
        placement: "plan",
        items: [{ title: "Should stay hidden in Recap", subtitle: "Plan-only item", date: "2027-02-22", url: null }],
      },
    ],
    personal: {
      energy: "steady — sharpest on Tuesday and Wednesday mornings",
      shifts: [{ date: "2027-02-17", text: "Felt calmer once the latency chart flattened out.", url: null }],
      themeMoments: [{ date: "2027-02-19", text: "Said no to an extra telemetry cleanup to finish one thing well.", url: null }],
      planningNote: "Keep Friday afternoon unbooked so recap finishes before 4 PM.",
    },
  };
}

beforeEach(() => {
  invokeMock.mockClear();
  writeResult = 42;
});

async function renderRecap(props: Partial<React.ComponentProps<typeof RecapView>> = {}) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  const week = props.week ?? makeRichWeek();
  await act(async () => {
    root.render(
      <RecapView
        week={week}
        yearGoals={props.yearGoals ?? YEAR_GOALS}
        yearLabel={props.yearLabel ?? "2027"}
        weekMtime={props.weekMtime ?? 10}
        onWeekSaved={props.onWeekSaved}
      />,
    );
  });
  return {
    el,
    unmount: () => {
      act(() => root.unmount());
      el.remove();
    },
  };
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("RecapView", () => {
  it("renders all 4 beats, chapter rail, Mountain Ridge SVG with Peak/Dip, and 5-day whisper strip", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const rail = el.querySelector(".recap-chapter-rail");
      expect(rail).not.toBeNull();
      expect(rail?.textContent).toContain("1. The Week");
      expect(rail?.textContent).toContain("2. Bigger Picture & Effort");
      expect(rail?.textContent).toContain("3. Weekly Monitors");
      expect(rail?.textContent).toContain("4. Next Week's Direction");

      expect(el.querySelector(".recap-beat-week")).not.toBeNull();
      expect(el.querySelector(".recap-beat-bigger-picture")).not.toBeNull();
      expect(el.querySelector(".recap-beat-monitors")).not.toBeNull();
      expect(el.querySelector(".recap-beat-direction")).not.toBeNull();

      // Beat 1: headline, lede, Mountain Ridge SVG, Peak & Dip, 5-day whisper strip
      expect(el.textContent).toContain("Seven of ten large tenants are now on the new search index");
      expect(el.textContent).toContain("p95 latency dropped from 410 ms to 240 ms");
      expect(el.querySelector('svg.recap-ridge-svg[role="img"]')?.getAttribute("aria-label")).toBe(
        "Weekly rhythm mountain ridge derived from daily focus and meeting hours",
      );
      expect(el.textContent).toContain("Peak");
      expect(el.textContent).toContain("Watching search p95 drop by nearly half on live tenants.");
      expect(el.textContent).toContain("Dip");
      expect(el.textContent).toContain("Thursday afternoon slipped into reactive schema threads.");
      expect(el.querySelectorAll(".recap-day-whisper")).toHaveLength(5);
    } finally {
      unmount();
    }
  });

  it("charts protected time with the change from last week, and omits it when absent", async () => {
    const weeks = [
      { week: "2027-W06", morning: 60, evening: 180, sunday: 345 },
      { week: "2027-W07", morning: 15, evening: 0, sunday: 60 },
    ];
    const render = (w: typeof weeks) => renderRecap({ week: { ...makeRichWeek(), protectedTime: { title: "AI in family time", note: "All week: 40 prompts", weeks: w } } });
    const down = await render(weeks);
    const up = await render([...weeks].reverse());
    const absent = await renderRecap();
    try {
      const card = down.el.querySelector(".recap-protected-time");
      expect(card?.textContent).toContain("1 h 15 min");
      expect(card?.textContent).toContain("8 h 30 min less than last week");
      expect(card?.textContent).toContain("Mornings 15 min · Evenings 0 min · Sunday 1 h");
      expect(card?.textContent).toContain("All week: 40 prompts");
      expect(card?.querySelectorAll(".recap-protected-bar")).toHaveLength(2);
      expect(up.el.querySelector(".recap-protected-change")?.textContent).toBe("8 h 30 min more than last week");
      expect(absent.el.querySelector(".recap-protected-time")).toBeNull();
    } finally {
      down.unmount();
      up.unmount();
      absent.unmount();
    }
  });

  it("renders yearly goals compass when present and omits it cleanly when absent", async () => {
    const withGoals = await renderRecap({ yearGoals: YEAR_GOALS });
    try {
      const compass = withGoals.el.querySelector(".recap-year-goals");
      expect(compass).not.toBeNull();
      expect(compass?.textContent).toContain("Make search fast");
      expect(compass?.textContent).toContain("Lead a project end to end");
    } finally {
      withGoals.unmount();
    }

    const withoutGoals = await renderRecap({ yearGoals: [] });
    try {
      expect(withoutGoals.el.querySelector(".recap-year-goals")).toBeNull();
    } finally {
      withoutGoals.unmount();
    }
  });

  it("renders quarterly goals with milestone rings, 13-week effort bars, and expands exact actions[] trace on click", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const goalCards = el.querySelectorAll(".recap-goal-card");
      expect(goalCards).toHaveLength(2);
      const firstGoal = goalCards[0];
      expect(firstGoal.querySelector(".recap-milestone-ring")?.textContent).toContain("2/3");
      expect(firstGoal.textContent).toContain("On track");
      expect(firstGoal.querySelectorAll(".recap-effort-bar")).toHaveLength(13);

      // Trace is collapsed initially
      expect(firstGoal.querySelector(".recap-goal-trace")).toBeNull();

      // Clicking goal header expands the exact actions[] trace for the latest active week
      const toggle = firstGoal.querySelector<HTMLButtonElement>(".recap-goal-toggle");
      expect(toggle).not.toBeNull();
      await act(async () => void toggle!.click());

      const trace = firstGoal.querySelector(".recap-goal-trace");
      expect(trace).not.toBeNull();
      expect(trace?.textContent).toContain("Migrated four large tenants to new index");
      expect(trace?.textContent).toContain("Logged latency benchmark comparison");
      expect(trace?.textContent).toContain("Draft events-column migration ticket");
      expect(trace?.textContent).toContain("Search sync: aligned on final tenant wave");

      // Clicking an action link opens via open_external
      const actionLink = trace!.querySelector<HTMLButtonElement>(".recap-action-link");
      expect(actionLink).not.toBeNull();
      await act(async () => void actionLink!.click());
      expect(invokeMock).toHaveBeenCalledWith("open_external", {
        url: "https://linear.app/acme/project/indexing-pipeline-abc123",
      });

      // Clicking an earlier week bar switches the trace to that week's actions
      const earlierBar = [...firstGoal.querySelectorAll<HTMLButtonElement>(".recap-effort-bar")].find((b) =>
        b.dataset.week === "2027-02-08",
      );
      expect(earlierBar).toBeDefined();
      await act(async () => void earlierBar!.click());
      expect(firstGoal.querySelector(".recap-goal-trace")?.textContent).toContain("Captured backfill rollback notes");
      expect(firstGoal.querySelector(".recap-goal-trace")?.textContent).toContain("Confirm tenant cutover order");
    } finally {
      unmount();
    }
  });

  it("renders coaches with exact hits/chances, inline moments, expand toggle, and omits trend when trend is null", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const cards = el.querySelectorAll(".recap-coach-card");
      expect(cards).toHaveLength(2);

      // Coach 1: trend "up", 4/5, rubric v1.2, best, miss, 3 inline moments + expand for 4th
      const c1 = cards[0];
      expect(c1.textContent).toContain("Deep Work Shield");
      expect(c1.textContent).toContain("4/5");
      expect(c1.textContent).toContain("1.2");
      expect(c1.textContent).not.toContain("80%");
      expect(c1.querySelector(".recap-coach-trend")).not.toBeNull();
      expect(c1.textContent).toContain("Held uninterrupted 90-minute blocks Mon–Wed.");
      expect(c1.textContent).toContain("Opened Slack at 9:10 on Thursday");
      expect(c1.querySelectorAll(".recap-coach-moment")).toHaveLength(3);

      const expandBtn = c1.querySelector<HTMLButtonElement>(".recap-coach-moments-toggle");
      expect(expandBtn).not.toBeNull();
      await act(async () => void expandBtn!.click());
      expect(c1.querySelectorAll(".recap-coach-moment")).toHaveLength(4);
      expect(c1.textContent).toContain("Jumped into reactive schema thread at 9:10.");

      // Coach 2: trend null -> MUST omit trend indicator completely
      const c2 = cards[1];
      expect(c2.textContent).toContain("Evening Boundary");
      expect(c2.textContent).toContain("3/5");
      expect(c2.textContent).toContain("2.0");
      expect(c2.querySelector(".recap-coach-trend")).toBeNull();
      expect(c2.querySelectorAll(".recap-coach-moment")).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it("filters week.feeds[] strictly to recap and both placements, excluding plan-only feeds", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const feedCards = el.querySelectorAll(".recap-feed-card");
      expect(feedCards).toHaveLength(2);
      expect(el.textContent).toContain("Team & Craft Notes");
      expect(el.textContent).toContain("Local Weekend Events");
      expect(el.textContent).not.toContain("Monday Triage Queue");
      expect(el.textContent).not.toContain("Should stay hidden in Recap");
    } finally {
      unmount();
    }
  });

  it("toggles hide/blur on personal context card and omits card cleanly when personal is absent", async () => {
    const withPersonal = await renderRecap();
    try {
      const card = withPersonal.el.querySelector(".recap-personal-card");
      expect(card).not.toBeNull();
      const body = card!.querySelector(".recap-personal-body");
      expect(body?.getAttribute("data-blurred")).toBe("false");
      expect(card?.textContent).toContain("Felt calmer once the latency chart flattened out.");

      const toggle = card!.querySelector<HTMLButtonElement>(".recap-personal-toggle");
      expect(toggle).not.toBeNull();
      await act(async () => void toggle!.click());
      expect(card!.querySelector(".recap-personal-body")?.getAttribute("data-blurred")).toBe("true");
      expect(card?.textContent).toContain("Personal notes hidden");
      expect(card?.textContent).not.toContain("Felt calmer once the latency chart flattened out.");

      await act(async () => void toggle!.click());
      expect(card!.querySelector(".recap-personal-body")?.getAttribute("data-blurred")).toBe("false");
      expect(card?.textContent).toContain("Felt calmer once the latency chart flattened out.");
    } finally {
      withPersonal.unmount();
    }

    const { personal: _p, ...noPersonalWeek } = makeRichWeek();
    const withoutPersonal = await renderRecap({ week: noPersonalWeek });
    try {
      expect(withoutPersonal.el.querySelector(".recap-personal-card")).toBeNull();
    } finally {
      withoutPersonal.unmount();
    }
  });

  it("edits Next Week's Priorities, One Thing to Practice, and One Thing to Let Go and persists via writeConfigFile", async () => {
    const onWeekSaved = vi.fn();
    const { el, unmount } = await renderRecap({ onWeekSaved });
    try {
      const priority1 = el.querySelector<HTMLInputElement>('input[aria-label="Priority 1"]')!;
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const letGo = el.querySelector<HTMLTextAreaElement>("#recap-let-go")!;
      const addPriorityBtn = el.querySelector<HTMLButtonElement>(".recap-add-priority")!;

      await act(async () => {
        setInputValue(priority1, "Finish final 3 tenant migrations");
        addPriorityBtn.click();
      });

      const priority3 = el.querySelector<HTMLInputElement>('input[aria-label="Priority 3"]')!;
      expect(priority3).not.toBeNull();

      await act(async () => {
        setInputValue(priority3, "Run 3x before Friday");
        setInputValue(practice, "Write a 2-sentence shutdown note every afternoon.");
        setInputValue(letGo, "Deferring admin dashboard cleanup to Q2.");
      });

      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      expect(saveBtn.disabled).toBe(false);

      await act(async () => void saveBtn.click());

      expect(invokeMock).toHaveBeenCalledWith(
        "write_config_file",
        expect.objectContaining({
          name: "week.json",
          expectedMtime: 10,
        }),
      );

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      const payload = writeCall[1] as { content: string };
      const parsed = parseWeek(payload.content);
      expect(parsed).not.toBeNull();
      expect(parsed?.plan?.status).toBe("draft");
      expect(parsed?.plan?.confirmedAt).toBeNull();
      expect(parsed?.plan?.focusBlocks).toHaveLength(1);
      expect(parsed?.plan?.priorities.map((p) => p.title)).toEqual([
        "Finish final 3 tenant migrations",
        "Approve events column migration",
        "Run 3x before Friday",
      ]);
      // Preserves existing priority metadata on edited row
      expect(parsed?.plan?.priorities[0].id).toBe("p-indexing");
      expect(parsed?.plan?.priorities[0].goalId).toBe("make-search-fast");
      expect(parsed?.plan?.practice).toBe("Write a 2-sentence shutdown note every afternoon.");
      expect(parsed?.plan?.letGo).toBe("Deferring admin dashboard cleanup to Q2.");
      // Preserves untouched sections
      expect(parsed?.recap?.headline).toBe("Seven of ten large tenants are now on the new search index");
      expect(parsed?.coaches).toHaveLength(2);
      expect(parsed?.personal?.energy).toContain("steady");

      expect(onWeekSaved).toHaveBeenCalledWith(parsed, 42);
      expect(el.querySelector(".recap-save-status")?.textContent).toContain("Saved");
    } finally {
      unmount();
    }
  });

  it("shows a clean error state when writeConfigFile fails", async () => {
    writeResult = new Error("conflict");
    const { el, unmount } = await renderRecap();
    try {
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      await act(async () => {
        setInputValue(practice, "New practice text");
      });
      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      await act(async () => void saveBtn.click());

      expect(el.querySelector(".recap-save-error")?.textContent).toContain("changed on disk");
    } finally {
      unmount();
    }
  });

  it("renders a 7-day whisper strip when includeWeekend is true with 7 recap days and supports omitted feed placement", async () => {
    const base = makeRichWeek();
    const weekendWeek: WeekData = {
      ...base,
      workHours: { start: 9, end: 15, includeWeekend: true },
      recap: {
        ...base.recap!,
        days: [
          ...base.recap!.days,
          { date: "2027-02-20", weekday: "Sat", summary: "Morning trail run and market." },
          { date: "2027-02-21", weekday: "Sun", summary: "Rest and slow coffee." },
        ],
      },
      feeds: [
        {
          id: "default-both-feed",
          title: "Community Digest",
          items: [{ title: "Default placement item", subtitle: null, date: "2027-02-20", url: null }],
        },
      ],
    };

    const { el, unmount } = await renderRecap({ week: weekendWeek });
    try {
      expect(el.querySelectorAll(".recap-day-whisper")).toHaveLength(7);
      expect(el.textContent).toContain("Morning trail run and market.");
      expect(el.textContent).toContain("Community Digest");
    } finally {
      unmount();
    }
  });

  it("creates a valid draft plan when saving direction edits while week.plan is null", async () => {
    const { plan: _plan, ...weekWithoutPlan } = makeRichWeek();
    const { el, unmount } = await renderRecap({ week: { ...weekWithoutPlan, plan: null } });
    try {
      const p1 = el.querySelector<HTMLInputElement>('input[aria-label="Priority 1"]')!;
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      await act(async () => {
        setInputValue(p1, "Ship weekly studio polish");
        setInputValue(practice, "Keep mornings quiet until 10:30.");
      });

      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      await act(async () => void saveBtn.click());

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      const parsed = parseWeek((writeCall[1] as { content: string }).content);
      expect(parsed).not.toBeNull();
      expect(parsed?.plan?.status).toBe("draft");
      expect(parsed?.plan?.priorities.map((p) => p.title)).toEqual(["Ship weekly studio polish"]);
      expect(parsed?.plan?.practice).toBe("Keep mornings quiet until 10:30.");
    } finally {
      unmount();
    }
  });

  it("announces daily highlight counts when the ridge has no recorded hours", async () => {
    const week = makeRichWeek();
    week.recap!.days = week.recap!.days.map(({ date, weekday, summary }, i) => ({
      date,
      weekday,
      summary,
      highlights: i === 1 ? ["Cut over four tenants"] : [],
    }));
    const { el, unmount } = await renderRecap({ week });
    try {
      expect(el.querySelector('svg.recap-ridge-svg[role="img"]')?.getAttribute("aria-label")).toBe(
        "Weekly rhythm mountain ridge derived from daily highlight counts",
      );
    } finally {
      unmount();
    }
  });

  // Regression tests for Pass 1 review findings
  it("does not pin Peak/Dip labels onto arbitrary weekdays on week fixture and uses a neutral horizon for metric-less weeks", async () => {
    // 1. src/widgets/fixtures/week.json has Thursday's staging deploy as recap.high, while Monday has higher focusHours.
    const parsedFixture = parseWeek(JSON.stringify(weekFixture))!;
    const fixtureRender = await renderRecap({ week: parsedFixture });
    try {
      const svg = fixtureRender.el.querySelector("svg.recap-ridge-svg")!;
      expect(svg).not.toBeNull();
      expect(svg.getAttribute("data-has-signal")).toBe("true");
      // Must NOT stamp PEAK / DIP onto arbitrary weekday columns on the SVG
      expect(svg.textContent).not.toContain("PEAK");
      expect(svg.textContent).not.toContain("DIP");
      // Authoritative Peak and Dip callouts still render recap.high / recap.low verbatim
      expect(fixtureRender.el.querySelector(".recap-peak-callout")?.textContent).toContain(parsedFixture.recap!.high!);
      expect(fixtureRender.el.querySelector(".recap-dip-callout")?.textContent).toContain(parsedFixture.recap!.low!);
    } finally {
      fixtureRender.unmount();
    }

    // 2. Metric-less week (no focusHours, no meetingHours, no highlights) renders flat neutral horizon with zero invented extrema
    const base = makeRichWeek();
    const metriclessWeek: WeekData = {
      ...base,
      recap: {
        ...base.recap!,
        days: base.recap!.days.map(({ date, weekday, summary }) => ({ date, weekday, summary })),
      },
    };
    const geom = buildRidgeGeometry(metriclessWeek.recap!.days);
    expect(geom.hasSignal).toBe(false);
    expect(new Set(geom.points.map((p) => p.y)).size).toBe(1);

    const metriclessRender = await renderRecap({ week: metriclessWeek });
    try {
      const svg = metriclessRender.el.querySelector("svg.recap-ridge-svg")!;
      expect(svg.getAttribute("data-has-signal")).toBe("false");
      expect(svg.getAttribute("aria-label")).toBe("Weekly rhythm neutral horizon");
      expect(svg.textContent).not.toContain("PEAK");
      expect(svg.textContent).not.toContain("DIP");
      expect(metriclessRender.el.querySelector(".recap-peak-callout")?.textContent).toContain(metriclessWeek.recap!.high!);
      expect(metriclessRender.el.querySelector(".recap-dip-callout")?.textContent).toContain(metriclessWeek.recap!.low!);
    } finally {
      metriclessRender.unmount();
    }
  });

  it("blocks saving 0 non-empty priorities with inline validation and reconciles dangling focusBlock priorityIds on removal", async () => {
    const base = makeRichWeek();
    const weekWithCalBlock: WeekData = {
      ...base,
      plan: {
        ...base.plan!,
        focusBlocks: [
          {
            id: "fb-1",
            title: "Deep work: ranking dashboard",
            date: "2027-02-18",
            start: "11:00",
            end: "12:30",
            goalId: "make-search-fast",
            priorityId: "p-ranking",
            calendarId: "work",
            calendarEventId: "cal-evt-999",
            notes: "Keep scheduled event",
          },
        ],
      },
    };

    // Part A: Clearing all priorities blocks saving with clear inline validation
    const { el, unmount } = await renderRecap({ week: weekWithCalBlock });
    try {
      const p1 = el.querySelector<HTMLInputElement>('input[aria-label="Priority 1"]')!;
      const p2 = el.querySelector<HTMLInputElement>('input[aria-label="Priority 2"]')!;
      await act(async () => {
        setInputValue(p1, "   ");
        setInputValue(p2, "");
      });

      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      await act(async () => void saveBtn.click());

      expect(invokeMock).not.toHaveBeenCalledWith("write_config_file", expect.anything());
      expect(el.querySelector(".recap-validation-error")?.textContent).toContain("at least 1 priority");
    } finally {
      unmount();
    }

    // Part B: Removing priority p-ranking reconciles focusBlock.priorityId -> null while preserving block & calendarEventId
    invokeMock.mockClear();
    const res2 = await renderRecap({ week: weekWithCalBlock });
    try {
      const removeP2 = res2.el.querySelector<HTMLButtonElement>('button[aria-label="Remove priority 2"]')!;
      await act(async () => void removeP2.click());

      const saveBtn = res2.el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      await act(async () => void saveBtn.click());

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      expect(writeCall).toBeDefined();
      const parsed = parseWeek((writeCall[1] as { content: string }).content);
      expect(parsed).not.toBeNull();
      expect(parsed?.plan?.priorities.map((p) => p.id)).toEqual(["p-indexing"]);
      expect(parsed?.plan?.focusBlocks).toHaveLength(1);
      expect(parsed?.plan?.focusBlocks[0].id).toBe("fb-1");
      expect(parsed?.plan?.focusBlocks[0].calendarEventId).toBe("cal-evt-999");
      expect(parsed?.plan?.focusBlocks[0].priorityId).toBeNull();
    } finally {
      res2.unmount();
    }
  });

  it("caps rendered SVG segments for huge milestone totals while keeping exact done/total readout", async () => {
    const base = makeRichWeek();
    const hugeGoalWeek: WeekData = {
      ...base,
      goals: [
        {
          ...base.goals![0],
          milestones: { done: 12, total: 4294967296 },
        },
      ],
    };

    const { el, unmount } = await renderRecap({ week: hugeGoalWeek });
    try {
      const ring = el.querySelector(".recap-milestone-ring")!;
      expect(ring).not.toBeNull();
      expect(ring.textContent).toContain("12/4294967296");
      const shapes = ring.querySelectorAll("svg circle, svg path");
      expect(shapes.length).toBeLessThanOrEqual(2);
    } finally {
      unmount();
    }
  });

  it("unmounts interactive personal journal links when Personal Context is hidden so they cannot be focused or activated", async () => {
    const base = makeRichWeek();
    const weekWithPersonalLinks: WeekData = {
      ...base,
      personal: {
        energy: "steady",
        shifts: [{ date: "2027-02-17", text: "Private reflection entry", url: "obsidian://open?vault=Notes&file=Journal" }],
        themeMoments: [{ date: "2027-02-19", text: "Theme reflection", url: "https://example.com/private-note" }],
        planningNote: "Private note",
      },
    };

    const { el, unmount } = await renderRecap({ week: weekWithPersonalLinks });
    try {
      // Visible initially: interactive links exist inside personal body
      expect(el.querySelectorAll(".recap-personal-body button")).toHaveLength(2);

      // Hide Personal Context
      const toggle = el.querySelector<HTMLButtonElement>(".recap-personal-toggle")!;
      await act(async () => void toggle.click());

      const body = el.querySelector(".recap-personal-body")!;
      expect(body.getAttribute("data-blurred")).toBe("true");
      expect(body.querySelectorAll("button, a, [tabindex]")).toHaveLength(0);
      expect(body.textContent).not.toContain("Private reflection entry");
      expect(body.textContent).not.toContain("Theme reflection");
      expect(invokeMock).not.toHaveBeenCalledWith("open_external", expect.anything());

      // Show again: links are restored cleanly
      await act(async () => void toggle.click());
      const links = el.querySelectorAll<HTMLButtonElement>(".recap-personal-body button");
      expect(links).toHaveLength(2);
      await act(async () => void links[0].click());
      expect(invokeMock).toHaveBeenCalledWith("open_external", {
        url: "obsidian://open?vault=Notes&file=Journal",
      });
    } finally {
      unmount();
    }
  });

  // Regression tests for Wave 1 holistic review findings (#4 and #5)
  it("prefills practice and letGo from recap suggestions when plan is null or omits them, persists them on save, and preserves explicit plan values", async () => {
    // 1. When plan omits practice/letGo, prefill from recap.practice and recap.letGo (including after JSON round-trip)
    const base = makeRichWeek();
    const { practice: _planPractice, letGo: _planLetGo, ...planWithoutSuggestions } = base.plan!;
    const weekWithOmittedPlanSuggestions = parseWeek(
      JSON.stringify({
        ...base,
        plan: {
          ...planWithoutSuggestions,
          status: "draft",
          confirmedAt: null,
        },
      }),
    )!;
    expect(weekWithOmittedPlanSuggestions.plan?.practice).toBeUndefined();
    expect(weekWithOmittedPlanSuggestions.plan?.letGo).toBeUndefined();
    const draftFromOmittedPlan = makeInitialDirectionDraft(weekWithOmittedPlanSuggestions);
    expect(draftFromOmittedPlan.practice).toBe("Protected three morning blocks before opening Slack.");
    expect(draftFromOmittedPlan.letGo).toBe("Skipped optional telemetry refactor.");

    // 2. When plan is null, prefill from recap.practice and recap.letGo
    const weekWithoutPlan: WeekData = { ...base, plan: null };
    const draftWithoutPlan = makeInitialDirectionDraft(weekWithoutPlan);
    expect(draftWithoutPlan.practice).toBe("Protected three morning blocks before opening Slack.");
    expect(draftWithoutPlan.letGo).toBe("Skipped optional telemetry refactor.");

    // 3. When plan already sets practice/letGo, preserve plan values over recap suggestions
    const draftWithPlanValues = makeInitialDirectionDraft(base);
    expect(draftWithPlanValues.practice).toBe("Finish one concrete milestone before opening Slack.");
    expect(draftWithPlanValues.letGo).toBe("Deferring telemetry cleanup until after Mar 15.");

    // 4. RecapView displays Friday's suggested practice/letGo ready to edit and persists them instead of null
    const { el, unmount } = await renderRecap({ week: weekWithOmittedPlanSuggestions });
    try {
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const letGo = el.querySelector<HTMLTextAreaElement>("#recap-let-go")!;
      expect(practice.value).toBe("Protected three morning blocks before opening Slack.");
      expect(letGo.value).toBe("Skipped optional telemetry refactor.");

      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      expect(saveBtn.disabled).toBe(false);
      await act(async () => void saveBtn.click());

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      expect(writeCall).toBeDefined();
      const parsed = parseWeek((writeCall[1] as { content: string }).content);
      expect(parsed).not.toBeNull();
      expect(parsed?.plan?.practice).toBe("Protected three morning blocks before opening Slack.");
      expect(parsed?.plan?.letGo).toBe("Skipped optional telemetry refactor.");
    } finally {
      unmount();
    }
  });

  it("keeps explicitly cleared practice and letGo blank across save, JSON round-trip, and reload instead of restoring recap suggestions", async () => {
    const base = makeRichWeek();
    expect(base.recap?.practice).toBe("Protected three morning blocks before opening Slack.");
    expect(base.recap?.letGo).toBe("Skipped optional telemetry refactor.");

    // Clear both fields in RecapView and save
    const first = await renderRecap({ week: base });
    let savedJson = "";
    try {
      const practice = first.el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const letGo = first.el.querySelector<HTMLTextAreaElement>("#recap-let-go")!;
      await act(async () => {
        setInputValue(practice, "");
        setInputValue(letGo, "   ");
      });

      const saveBtn = first.el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      expect(saveBtn.disabled).toBe(false);
      await act(async () => void saveBtn.click());

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      expect(writeCall).toBeDefined();
      savedJson = (writeCall[1] as { content: string }).content;
    } finally {
      first.unmount();
    }

    // Round-trip through JSON.stringify -> parseWeek -> makeInitialDirectionDraft
    const parsedFromDisk = parseWeek(savedJson);
    expect(parsedFromDisk).not.toBeNull();
    expect(parsedFromDisk?.plan?.practice).toBeNull();
    expect(parsedFromDisk?.plan?.letGo).toBeNull();

    const roundTripped = parseWeek(JSON.stringify(parsedFromDisk))!;
    expect(roundTripped.plan?.practice).toBeNull();
    expect(roundTripped.plan?.letGo).toBeNull();

    const reloadedDraft = makeInitialDirectionDraft(roundTripped);
    expect(reloadedDraft.practice).toBe("");
    expect(reloadedDraft.letGo).toBe("");

    // Re-rendering RecapView with the reloaded week keeps both fields blank and clean (not dirty)
    const reloaded = await renderRecap({ week: roundTripped });
    try {
      expect(reloaded.el.querySelector<HTMLTextAreaElement>("#recap-practice")!.value).toBe("");
      expect(reloaded.el.querySelector<HTMLTextAreaElement>("#recap-let-go")!.value).toBe("");
      expect(reloaded.el.querySelector<HTMLButtonElement>(".recap-save-direction")!.disabled).toBe(true);
    } finally {
      reloaded.unmount();
    }
  });

  it("enables Save direction when clearing prefilled recap suggestions on a plan that omits practice and letGo without changing priorities", async () => {
    const base = makeRichWeek();
    const { practice: _planPractice, letGo: _planLetGo, ...planWithoutSuggestions } = base.plan!;
    const weekWithOmittedSuggestions = parseWeek(
      JSON.stringify({
        ...base,
        plan: {
          ...planWithoutSuggestions,
          status: "draft",
          confirmedAt: null,
        },
      }),
    )!;
    expect(weekWithOmittedSuggestions.plan?.practice).toBeUndefined();
    expect(weekWithOmittedSuggestions.plan?.letGo).toBeUndefined();

    const onWeekSaved = vi.fn();
    const first = await renderRecap({ week: weekWithOmittedSuggestions, onWeekSaved });
    let savedJson = "";
    try {
      const practice = first.el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const letGo = first.el.querySelector<HTMLTextAreaElement>("#recap-let-go")!;
      expect(practice.value).toBe("Protected three morning blocks before opening Slack.");
      expect(letGo.value).toBe("Skipped optional telemetry refactor.");

      // Clear BOTH prefilled inputs without touching priorities
      await act(async () => {
        setInputValue(practice, "");
        setInputValue(letGo, "");
      });

      const saveBtn = first.el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      expect(saveBtn.disabled).toBe(false);
      expect(first.el.textContent).not.toContain("Synced with week.json");

      await act(async () => void saveBtn.click());

      expect(onWeekSaved).toHaveBeenCalledTimes(1);
      const savedWeekArg = onWeekSaved.mock.calls[0][0] as WeekData;
      expect(savedWeekArg.plan?.practice).toBeNull();
      expect(savedWeekArg.plan?.letGo).toBeNull();

      const writeCall = invokeMock.mock.calls.find(([cmd]) => cmd === "write_config_file")!;
      expect(writeCall).toBeDefined();
      savedJson = (writeCall[1] as { content: string }).content;
    } finally {
      first.unmount();
    }

    // Round-trip via JSON.stringify -> parseWeek and reload RecapView
    const parsed = parseWeek(savedJson)!;
    expect(parsed.plan?.practice).toBeNull();
    expect(parsed.plan?.letGo).toBeNull();
    const roundTripped = parseWeek(JSON.stringify(parsed))!;
    expect(roundTripped.plan?.practice).toBeNull();
    expect(roundTripped.plan?.letGo).toBeNull();

    const reloaded = await renderRecap({ week: roundTripped });
    try {
      expect(reloaded.el.querySelector<HTMLTextAreaElement>("#recap-practice")!.value).toBe("");
      expect(reloaded.el.querySelector<HTMLTextAreaElement>("#recap-let-go")!.value).toBe("");
      expect(reloaded.el.querySelector<HTMLButtonElement>(".recap-save-direction")!.disabled).toBe(true);
      expect(reloaded.el.textContent).toContain("Synced with week.json");
    } finally {
      reloaded.unmount();
    }
  });

  it("resets status to draft and confirmedAt to null when editing direction on a previously confirmed plan", () => {
    const confirmedWeek = makeRichWeek();
    expect(confirmedWeek.plan?.status).toBe("confirmed");
    expect(confirmedWeek.plan?.confirmedAt).toBe("2027-02-15T08:45:00-07:00");

    const updated = applyDirectionEdits(
      confirmedWeek,
      {
        priorities: confirmedWeek.plan!.priorities,
        practice: "Updated practice after confirmation.",
        letGo: "Updated let-go after confirmation.",
      },
      "2027-02-19T17:30:00-07:00",
    );

    expect(updated.updatedAt).toBe("2027-02-19T17:30:00-07:00");
    expect(updated.plan?.status).toBe("draft");
    expect(updated.plan?.confirmedAt).toBeNull();
    expect(updated.plan?.practice).toBe("Updated practice after confirmation.");
    expect(updated.plan?.letGo).toBe("Updated let-go after confirmation.");
    expect(updated.plan?.capacity).toEqual(confirmedWeek.plan?.capacity);
    expect(updated.plan?.focusBlocks).toEqual(confirmedWeek.plan?.focusBlocks);
    expect(parseWeek(JSON.stringify(updated))).not.toBeNull();
  });
});
