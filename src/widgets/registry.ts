import { agendaWidget } from "./AgendaWidget";
import { artifactWidget } from "./ArtifactWidget";
import { calendarWidget } from "./CalendarWidget";
import { clockWidget } from "./ClockWidget";
import { feedWidget } from "./FeedWidget";
import { focusWidget } from "./FocusWidget";
import { habitHerdWidget } from "./HabitHerdWidget";
import { healthchecksWidget } from "./HealthchecksWidget";
import { htmlWidget } from "./HtmlWidget";
import { knowledgeWidget } from "./KnowledgeWidget";
import { markdownFileWidget } from "./MarkdownFileWidget";
import { noteWidget } from "./NoteWidget";
import { obsidianNoteWidget } from "./ObsidianNoteWidget";
import { quoteWidget } from "./QuoteWidget";
import { ringsWidget } from "./RingsWidget";
import { statusWidget } from "./StatusWidget";
import { themeWidget } from "./ThemeWidget";
import { todoistWidget } from "./TodoistWidget";
import { webPageWidget } from "./WebPageWidget";
import { withCustom } from "./custom";
import type { WidgetModule } from "./types";

/**
 * Shared widget types, alphabetical by name (gallery order). To add one: create a module (see ClockWidget.tsx) and list it here.
 * Personal widgets go in custom-widgets/<type>/index.tsx instead and are found automatically (see README).
 * Removing a type is safe: existing instances render a placeholder that can be deleted.
 */
const builtins: WidgetModule[] = [
  ringsWidget,
  agendaWidget,
  calendarWidget,
  artifactWidget,
  clockWidget,
  feedWidget,
  focusWidget,
  habitHerdWidget,
  healthchecksWidget,
  htmlWidget,
  knowledgeWidget,
  markdownFileWidget,
  noteWidget,
  obsidianNoteWidget,
  quoteWidget,
  statusWidget,
  themeWidget,
  todoistWidget,
  webPageWidget,
];

const modules = withCustom(builtins, import.meta.glob("/custom-widgets/*/index.tsx", { eager: true, import: "default" }));

export const registry: Record<string, WidgetModule> = Object.fromEntries(modules.map((m) => [m.type, m]));
export const widgetTypes = modules;
