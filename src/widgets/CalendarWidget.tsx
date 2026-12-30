import { type ReactNode, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CalendarDays, FileText, GitPullRequest, Link, type LucideIcon, Mail, NotebookPen, SquareKanban, Video } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePopover } from "../sdk/popover";
import { useSource } from "../sdk/useSource";
import {
  eventState,
  fantasticalDayUrl,
  fetchCalendars,
  fetchEvents,
  groupEvents,
  meetingLink,
  plainNotes,
  startTime,
  startsIn,
  timeRange,
  type CalEvent,
} from "./calendar";
import { inlineMarkdown } from "./inlineMarkdown";
import { type LinkKind, type MeetingPrep, linkKind } from "./meetingPrep";
import { taskUrl } from "./todoist";
import type { ConfigField, PopoverProps, WidgetModule, WidgetProps } from "./types";

// Upcoming events from every account in macOS Calendar (via EventKit, so no per-service sync).
// Click an event for details (Join button for Zoom/Meet/Teams); click a day to open it in Fantastical.
function CalendarWidget({ config, setAttention }: WidgetProps) {
  const days = Math.min(14, Math.max(1, Number(config.days ?? 3)));
  const calendars = (config.calendars as string[] | undefined) ?? [];
  const { data, error } = useSource(() => fetchEvents(days, calendars), {
    intervalSec: 60,
    key: `${days}|${calendars.join(",")}`,
  });
  const [openError, setOpenError] = useState<string | null>(null);
  /** The clicked event's details show in a popover beside the widget (see EventPopover). */
  const popover = usePopover("calendar");

  useEffect(() => {
    if (error && !data) setAttention("warn", "Calendar unavailable");
    else setAttention("ok");
  }, [error, data]);

  const now = new Date();
  const groups = data ? groupEvents(data, now, Boolean(config.showPast)) : [];
  const next = groups.flatMap((g) => g.events).find((e) => !e.allDay && eventState(e, now) !== "past");
  const openUrl = (url: string) => invoke("open_external", { url }).catch((e) => setOpenError(String(e)));
  const open = (day: string) => openUrl(fantasticalDayUrl(day));

  return (
    <div className="cal">
      {error && !data && <div className="status-msg">⚠︎ {error}</div>}
      {!error && !data && <div className="status-msg">Loading…</div>}
      {data && groups.length === 0 && <div className="status-msg">Nothing scheduled</div>}
      {openError && <div className="status-msg">⚠︎ {openError}</div>}
      {groups.map((g) => (
        <div key={g.day} className="cal-group">
          <div className="cal-day" onClick={() => open(g.day)}>
            {g.label}
          </div>
          {g.events.map((e) => (
            <EventRow key={e.id} event={e} day={g.day} next={e.id === next?.id} now={now} popover={popover} onOpenUrl={openUrl} />
          ))}
        </div>
      ))}
    </div>
  );
}

export type EventData = { event: CalEvent; day: string; prep?: MeetingPrep | null };

type EventRowProps = {
  event: CalEvent;
  day: string;
  /** The one timed event worth attention; the rest stay a quiet single line. */
  next: boolean;
  now: Date;
  popover: ReturnType<typeof usePopover>;
  onOpenUrl: (url: string) => void;
  /** The daily brief's research for this meeting (Agenda only): marks the row and shows in the popover. */
  prep?: MeetingPrep | null;
};

/** One event; click for details in a popover. Join shows on the next event and any in progress. */
export function EventRow({ event: e, day, next, now, popover, onOpenUrl, prep }: EventRowProps) {
  const isOpen = popover.openKey === e.id;
  const state = eventState(e, now);
  const join = (next || state === "now") && meetingLink(e);
  return (
    <div
      className={`cal-event ${state}${next ? " next" : ""}${isOpen ? " open" : ""}`}
      onClick={(ev) => (isOpen ? popover.close() : popover.open(e.id, ev.currentTarget, { event: e, day, prep } satisfies EventData))}
    >
      <span className="cal-dot" style={{ background: e.color || "currentColor" }} />
      <div className="cal-body">
        <div className="cal-title">{e.title}</div>
        {next && <div className="cal-meta">{startsIn(e, now) || timeRange(e)}</div>}
      </div>
      {prep && <NotebookPen className="cal-prep" size={13} aria-label="Prep ready" />}
      {!next && <span className="cal-time">{e.allDay ? "All day" : startTime(e)}</span>}
      {join && (
        <button
          className="cal-join"
          onClick={(ev) => {
            ev.stopPropagation();
            onOpenUrl(join);
          }}
        >
          Join
        </button>
      )}
    </div>
  );
}

const URL_RE = /https?:\/\/[^\s<>"'\])]+/g;
const TODOIST_TASK_URL = /^https:\/\/app\.todoist\.com\/app\/task\/(?:[^/?#]+-)?([A-Za-z0-9]+)(?:[/?#]|$)/;

/** Text with every http(s) URL turned into a link that opens externally. */
function linkify(text: string, onLink: (url: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, ""); // trailing sentence punctuation isn't part of the URL
    out.push(text.slice(last, m.index));
    out.push(
      <a key={m.index} href={url} onClick={(ev) => (ev.preventDefault(), onLink(url))}>
        {url}
      </a>,
    );
    last = m.index + url.length;
  }
  out.push(text.slice(last));
  return out;
}

/** Event details, rendered by the top-layer window: title, time, calendar, links, notes, actions. */
export function EventPopover({ data, close }: PopoverProps) {
  const d = data as EventData;
  // Keyed so the tab resets to Prep when the popover moves to another event.
  return <EventDetails key={d.event.id} data={d} close={close} />;
}

function EventDetails({ data, close }: { data: EventData; close: () => void }) {
  const { event: e, day, prep } = data;
  const [openError, setOpenError] = useState<string | null>(null);
  // With prep, the popover splits into Context and Details tabs so it stays short.
  const [tab, setTab] = useState<"context" | "details">("context");
  const showDetails = !prep || tab === "details";
  const onOpenUrl = (url: string) => {
    const todoistId = url.match(TODOIST_TASK_URL)?.[1];
    const open = todoistId
      ? invoke("lower").then(() => invoke("open_external", { url: taskUrl(todoistId) }))
      : invoke("open_external", { url });
    return open.then(close).catch((err) => setOpenError(String(err)));
  };
  const join = meetingLink(e);
  const notes = e.notes ? plainNotes(e.notes) : "";
  return (
    <div className="cal-details">
      <div className="cal-details-title">{e.title}</div>
      <div className="cal-detail-line">{e.allDay ? "All day" : timeRange(e)}</div>
      <div className="cal-detail-line">
        <span className="cal-dot" style={{ background: e.color || "currentColor" }} /> {e.calendar}
      </div>
      <div className="cal-actions">
        {join && (
          <button className="cal-join" onClick={() => onOpenUrl(join)}>
            <Video size={13} /> Join
          </button>
        )}
        <button onClick={() => onOpenUrl(fantasticalDayUrl(day))}>
          <CalendarDays size={13} /> Fantastical
        </button>
      </div>
      {prep && (
        <Tabs value={tab} onValueChange={(t) => setTab(t as typeof tab)} className="mt-1">
          <TabsList variant="line" className="cal-tabs h-8 w-full justify-start gap-4 rounded-none border-0 border-b border-solid border-border p-0">
            {(["context", "details"] as const).map((t) => (
              <TabsTrigger
                key={t}
                value={t}
                className="h-full flex-none cursor-pointer rounded-none px-0 text-[11px] tracking-wide uppercase after:bg-primary group-data-[orientation=horizontal]/tabs:after:bottom-[-1px]"
              >
                {t === "context" ? "Context" : "Details"}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {showDetails && e.location && <div className="cal-detail-line">{linkify(e.location, onOpenUrl)}</div>}
      {showDetails && e.url && e.url !== join && <div className="cal-detail-line">{linkify(e.url, onOpenUrl)}</div>}
      {prep && tab === "context" && <PrepDetails prep={prep} onOpenUrl={onOpenUrl} onError={setOpenError} close={close} />}
      {showDetails && notes && <div className="cal-notes">{linkify(notes, onOpenUrl)}</div>}
      {openError && <div className="cal-detail-line">⚠︎ {openError}</div>}
    </div>
  );
}

export const calendarsField: ConfigField = {
  key: "calendars",
  label: "Calendars",
  kind: "checklist",
  help: "None checked = all calendars. Use one widget per set (e.g. Work, Family).",
  loadOptions: async () =>
    (await fetchCalendars()).map((c) => ({ value: c.id, label: c.title, group: c.source, color: c.color })),
};

export const showPastField: ConfigField = {
  key: "showPast",
  label: "Show past events",
  kind: "toggle",
  help: "Keep earlier events from today in the list.",
};

export const calendarWidget: WidgetModule = {
  type: "calendar",
  name: "Calendar",
  icon: "📅",
  description: "Upcoming events from macOS Calendar accounts; opens days in Fantastical",
  look: "panel",
  defaults: { title: "Calendar", w: 300, h: 320, config: { days: 3, calendars: [] } },
  fields: [
    {
      key: "days",
      label: "Days to show",
      kind: "number",
      min: 1,
      max: 14,
      help: "Reads accounts added in System Settings → Internet Accounts (not ones added only inside Fantastical).",
    },
    calendarsField,
    showPastField,
  ],
  component: CalendarWidget,
  popover: EventPopover,
};

const LINK_ICONS: Record<LinkKind, LucideIcon> = {
  linear: SquareKanban,
  slite: FileText,
  granola: NotebookPen,
  gmail: Mail,
  gdoc: FileText,
  github: GitPullRequest,
  link: Link,
};

/** The daily brief's research for one meeting: gist, sections (Know, Ask, …), and its links. */
function PrepDetails({ prep, onOpenUrl, onError, close }: { prep: MeetingPrep; onOpenUrl: (url: string) => void; onError: (e: string) => void; close: () => void }) {
  const openBrief = () => invoke("open_obsidian_note", { target: prep.briefNote }).then(close).catch((err) => onError(String(err)));
  return (
    <div className="cal-prep-details">
      {prep.summary && <div className="cal-prep-summary">{inlineMarkdown(prep.summary, onOpenUrl)}</div>}
      {prep.sections.map((s) => (
        <div key={s.heading} className="cal-prep-section">
          <div className="cal-prep-section-heading">{s.heading}</div>
          <ul>
            {s.items.map((item, i) => (
              <li key={i}>{inlineMarkdown(item, onOpenUrl)}</li>
            ))}
          </ul>
        </div>
      ))}
      {(prep.links.length > 0 || prep.briefNote) && (
        <div className="cal-actions">
          {prep.links.map((l) => {
            const Icon = LINK_ICONS[linkKind(l.url)];
            return (
              <button key={l.url} onClick={() => onOpenUrl(l.url)}>
                <Icon size={12} aria-hidden />
                {l.label}
              </button>
            );
          })}
          {prep.briefNote && <button onClick={openBrief}>Open full brief</button>}
        </div>
      )}
    </div>
  );
}
