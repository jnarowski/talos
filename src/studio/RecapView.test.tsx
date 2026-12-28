// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { YearGoal } from "../widgets/quarterlyFocus";
import weekFixture from "../widgets/fixtures/week.json";
import { parseWeek, type WeekData } from "../widgets/week";
import { measureStats } from "./recapUtils";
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
            summary: "The backfill rollback plan is written.",
            actions: [
              { date: "2027-02-10", source: "obsidian", title: "Captured backfill rollback notes", url: "obsidian://open?vault=Notes&file=Backfill" },
              { date: "2027-02-11", source: "todoist", title: "Confirm tenant cutover order", url: "todoist://task?id=101" },
            ],
          },
          {
            week: "2027-02-15",
            total: 4,
            bySource: { todoist: 1, obsidian: 1, linear: 1, meeting: 1 },
            summary: "Four more large tenants moved to the new index.",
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

describe("RecapView", () => {
  it("renders the 3 reflection beats, chapter rail, Mountain Ridge SVG with High/Low, and 5-day whisper strip", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const rail = el.querySelector(".recap-chapter-rail");
      expect(rail).not.toBeNull();
      expect(rail?.textContent).toContain("1. The Week");
      expect(rail?.textContent).toContain("2. Bigger Picture & Effort");
      expect(rail?.textContent).toContain("3. Weekly Feeds");
      expect(rail?.textContent).not.toContain("4.");

      expect(el.querySelector(".recap-beat-week")).not.toBeNull();
      expect(el.querySelector(".recap-beat-bigger-picture")).not.toBeNull();
      expect(el.querySelector(".recap-beat-feeds")).not.toBeNull();
      expect(el.querySelector("form, input, textarea")).toBeNull();

      // Beat 1: headline, lede, Mountain Ridge SVG, Peak & Dip, 5-day whisper strip
      expect(el.textContent).toContain("Seven of ten large tenants are now on the new search index");
      expect(el.textContent).toContain("p95 latency dropped from 410 ms to 240 ms");
      expect(el.querySelector('svg.recap-ridge-svg[role="img"]')?.getAttribute("aria-label")).toBe(
        "Weekly rhythm mountain ridge derived from daily focus and meeting hours",
      );
      expect(el.textContent).toContain("High");
      expect(el.textContent).toContain("Watching search p95 drop by nearly half on live tenants.");
      expect(el.textContent).toContain("Low");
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
      const tile = down.el.querySelector<HTMLElement>('[data-coach="protected-time"]');
      expect(tile?.textContent).toContain("1 h 15 min");
      expect(tile?.textContent).toContain("8 h 30 min less than last week");
      expect(tile?.textContent).toContain("All week: 40 prompts");
      await act(async () => void tile!.querySelector("button")!.click());
      const card = down.el.querySelector(".recap-coach-panel");
      expect(card?.textContent).toContain("Mornings 15 min · Evenings 0 min · Sunday 1 h");
      expect(card?.querySelectorAll(".recap-protected-bar")).toHaveLength(2);
      expect(up.el.querySelector(".recap-protected-change")?.textContent).toBe("8 h 30 min more than last week");
      expect(absent.el.querySelector('[data-coach="protected-time"]')).toBeNull();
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

  it("shows a row per coach above the week that opens in place", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const header = el.querySelector(".recap-coaches")!;
      expect(header.compareDocumentPosition(el.querySelector(".recap-beat-week")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const [t1, t2] = [...el.querySelectorAll<HTMLElement>(".recap-coach-row")];
      const toggle = (row: HTMLElement) => act(async () => void row.querySelector<HTMLButtonElement>(".recap-coach-toggle")!.click());
      expect(t1.textContent).toContain("Deep Work Shield");
      expect(t1.textContent).toContain("4/5");
      expect(t1.querySelector(".recap-coach-trend")).not.toBeNull();
      expect(t2.textContent).toContain("3/5");
      expect(t2.querySelector(".recap-coach-trend")).toBeNull();
      expect(el.querySelector(".recap-coach-panel")).toBeNull();

      await toggle(t1);
      const panel = () => t1.querySelector(".recap-coach-panel");
      expect(panel()?.textContent).toContain("Held uninterrupted 90-minute blocks Mon–Wed.");
      expect(panel()?.textContent).toContain("Opened Slack at 9:10 on Thursday");
      expect(panel()?.textContent).toContain("Rubric v1.2");
      expect(panel()?.querySelectorAll(".recap-coach-moment")).toHaveLength(3);
      await act(async () => void panel()!.querySelector<HTMLButtonElement>(".recap-coach-moments-toggle")!.click());
      expect(panel()?.querySelectorAll(".recap-coach-moment")).toHaveLength(4);

      expect(t2.querySelector(".recap-coach-panel")).toBeNull();
      await toggle(t1);
      expect(panel()).toBeNull();
    } finally {
      unmount();
    }
  });

  it("leads a coach row with its level out of 10, and says when a week had nothing to score", async () => {
    const week = makeRichWeek();
    const [base] = week.coaches!;
    week.coaches = [
      {
        ...base,
        slug: "ai-coach",
        level: { score: 7.5, name: "Multi-agent", week: 7 },
        history: [{ week: "2027-W07", level: 7.5, measures: [{ label: "Clear brief", hits: 9, chances: 11 }] }],
        practice: "Ask what already covers it.",
      },
      { ...base, slug: "executive-coach", hits: 0, chances: 0, trend: null, moments: [] },
    ];
    const { el, unmount } = await renderRecap({ week });
    try {
      const [ai, exec] = [...el.querySelectorAll<HTMLElement>(".recap-coach-row")];
      expect(ai.textContent).toContain("7.5/10");
      expect(ai.textContent).toContain("Level 7 · Multi-agent");
      expect(ai.textContent).toContain("scored 7 this week · 4/5 hits this week");
      expect(ai.textContent).toContain("Practice next: Ask what already covers it.");
      expect(exec.textContent).toContain("Nothing to score this week");
      expect(exec.textContent).not.toContain("0/0");
      await act(async () => void ai.querySelector("button")!.click());
      const panel = el.querySelector(".recap-coach-panel");
      expect(panel?.querySelectorAll(".recap-coach-measure")).toHaveLength(2);
      expect(panel?.textContent).toContain("82% in its one scored week");
    } finally {
      unmount();
    }
  });

  it("leads a coach without a level with its first measure over recent weeks, even in a week off", async () => {
    const week = makeRichWeek();
    const history = [1, 1, 2, 3, 4, 3, 2, 5].map((hits, i) => ({ week: `2026-W${42 + i}`, measures: [{ label: "Asked first", hits, chances: 10 }] }));
    week.coaches = [{ ...week.coaches![0], hits: 0, chances: 0, moments: [], history }];
    week.recap!.patterns = [{ title: "You opened with a fix in five of eight weeks." }];
    const { el, unmount } = await renderRecap({ week });
    try {
      const row = el.querySelector(".recap-coach-row")!;
      expect(row.textContent).toContain("35%");
      expect(row.textContent).toContain("Asked first over 4 scored weeks · 18% in the 4 before · nothing to score this week");
      expect(row.querySelector(".recap-coach-trend")).toBeNull();
      expect(el.querySelector(".recap-patterns")?.textContent).toContain("five of eight weeks");
      await act(async () => void row.querySelector("button")!.click());
      expect(row.querySelector(".recap-coach-history")?.textContent).toContain("no clear change");
    } finally {
      unmount();
    }
  });

  it("calls a change in a measure only with enough chances and a wide enough gap", () => {
    const weeks = (hits: number[], chances: number) => hits.map((h, i) => ({ week: `2026-W${40 + i}`, measures: [{ label: "x", hits: h, chances }] }));
    expect(measureStats(weeks([1, 1, 1, 1, 6, 6, 6, 6], 10), "x")?.change).toBe("up");
    expect(measureStats(weeks([6, 6, 6, 6, 1, 1, 1, 1], 10), "x")?.change).toBe("down");
    expect(measureStats(weeks([1, 1, 1, 1, 3, 3, 3, 3], 10), "x")?.change).toBe("none");
    expect(measureStats(weeks([0, 0, 0, 0, 5, 5, 5, 5], 5), "x")?.change).toBeNull();
    expect(measureStats(weeks([1, 2], 10), "x")).toEqual({ weeks: 2, rate: 0.15, before: null, change: null });
    expect(measureStats([], "x")).toBeNull();
  });

  it("shows a goal's summary of the week and earlier weeks once opened", async () => {
    const { el, unmount } = await renderRecap();
    try {
      const [first, second] = [...el.querySelectorAll(".recap-goal-card")];
      expect(first.querySelector(".recap-goal-summary")?.textContent).toBe("Four more large tenants moved to the new index.");
      expect(second.querySelector(".recap-goal-summary")).toBeNull();
      expect(first.querySelector(".recap-goal-story")).toBeNull();
      await act(async () => void first.querySelector<HTMLButtonElement>(".recap-goal-toggle")!.click());
      expect(first.querySelector(".recap-goal-story")?.textContent).toBe("Earlier weeksFeb 8The backfill rollback plan is written.");
    } finally {
      unmount();
    }
  });

  it("drops the feeds chapter when no feed belongs in the recap", async () => {
    const { el, unmount } = await renderRecap({ week: { ...makeRichWeek(), feeds: [] } });
    try {
      expect(el.querySelector(".recap-beat-feeds")).toBeNull();
      expect(el.querySelector(".recap-chapter-rail")?.textContent).not.toContain("Weekly Feeds");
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
  it("prefills practice and letGo from recap suggestions when plan is null or omits them, and preserves explicit or cleared plan values", () => {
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

    // 4. Fields cleared in the plan stay blank instead of restoring recap suggestions
    const cleared = applyDirectionEdits(base, { priorities: base.plan!.priorities, practice: "", letGo: "   " });
    const reloaded = makeInitialDirectionDraft(parseWeek(JSON.stringify(cleared))!);
    expect(reloaded.practice).toBe("");
    expect(reloaded.letGo).toBe("");
  });

  it("creates a draft plan when week.plan is null and unlinks focus blocks from removed priorities", () => {
    const base = makeRichWeek();
    const created = applyDirectionEdits(
      { ...base, plan: null },
      { priorities: [{ title: "Ship weekly studio polish" }], practice: "", letGo: "" },
    );
    expect(parseWeek(JSON.stringify(created))?.plan?.status).toBe("draft");

    const block = {
      id: "fb-1",
      title: "Deep work: ranking dashboard",
      date: "2027-02-18",
      start: "11:00",
      end: "12:30",
      priorityId: "p-ranking",
      calendarEventId: "cal-evt-999",
    };
    const edited = applyDirectionEdits(
      { ...base, plan: { ...base.plan!, focusBlocks: [block] } },
      { priorities: base.plan!.priorities.filter((p) => p.id !== "p-ranking"), practice: "", letGo: "" },
    );
    expect(edited.plan?.focusBlocks).toEqual([{ ...block, priorityId: null }]);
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
