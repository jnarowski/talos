import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, FileText, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { subscribe } from "../sdk/events";
import { usePopover } from "../sdk/popover";
import { useSource } from "../sdk/useSource";
import { readConfigFile } from "./configFiles";
import { inlineMarkdown } from "./inlineMarkdown";
import {
  type KnowledgeFeed,
  type KnowledgeItem,
  type KnowledgeRotation,
  type KnowledgeSnippet,
  createSnippet,
  filterSnippets,
  mergeSnippets,
  parseKnowledgeFeed,
  parseManualSnippets,
  parseRotation,
  pickSnippet,
  removeSnippet,
  rotationStep,
  skipForIndex,
  splitParagraphs,
  updateSnippet,
} from "./knowledge";
import type { PopoverProps, WidgetModule, WidgetProps } from "./types";
import { wikilinkLabel, wikilinkTarget } from "./wikilink";

const MIN_FONT = 13;
const MAX_FONT = 21;

export const KNOWLEDGE_ACTION = "knowledge-action";
export const KNOWLEDGE_STATE = "knowledge-state";

type KnowledgeAction =
  | { instance: string; type: "select"; id: string }
  | { instance: string; type: "save-manual"; snippets: KnowledgeSnippet[]; showId?: string };

type KnowledgeStateEvent = {
  instance: string;
  items: KnowledgeItem[];
  manual: KnowledgeSnippet[];
  currentId: string | null;
  sourceNote?: string;
};

export type KnowledgePopoverData = {
  instance: string;
  mode: "add" | "list";
  items: KnowledgeItem[];
  manual: KnowledgeSnippet[];
  currentId: string | null;
  sourceNote?: string;
};

const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-inherit [font-family:inherit]";
const iconButton =
  "inline-flex size-6 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground transition-colors [font-family:inherit] hover:bg-white/[0.09] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";
const revealOnHover =
  "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [.widget.editing_&]:opacity-100";

const WIKILINK_RE = /\[\[([^\[\]\n]+?)\]\]/g;

function plainSnippetText(text: string): string {
  return text.replace(WIKILINK_RE, (_m, raw: string) => wikilinkLabel(raw));
}

function renderSnippetText(
  text: string,
  onOpenUrl: (url: string) => void,
  onOpenWikilink: (target: string) => void,
): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(WIKILINK_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(...inlineMarkdown(text.slice(last, idx), onOpenUrl));
    const raw = m[1];
    const target = wikilinkTarget(raw);
    out.push(
      <a
        key={`wl-${idx}`}
        href="#"
        className="knowledge-wikilink text-primary/90 no-underline hover:underline"
        title={target}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenWikilink(target);
        }}
      >
        {wikilinkLabel(raw)}
      </a>,
    );
    last = idx + m[0].length;
  }
  if (last < text.length) out.push(...inlineMarkdown(text.slice(last), onOpenUrl));
  return out;
}

const loadKnowledgeFeed = async (): Promise<KnowledgeFeed | null> => {
  const file = await readConfigFile("knowledge.json");
  return file ? parseKnowledgeFeed(file.content) : null;
};

function KnowledgeWidget({ config, setConfig }: WidgetProps) {
  const rotation: KnowledgeRotation = parseRotation(config.rotate);
  const skip = Number(config.skip ?? 0);
  const { data: feed } = useSource<KnowledgeFeed | null>(loadKnowledgeFeed, {
    intervalSec: 30,
    key: "knowledge",
    reportFreshness: false,
  });
  const [instance] = useState(() => crypto.randomUUID());
  const popover = usePopover("knowledge");

  const [now, setNow] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (rotation === "manual") return;
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, [rotation]);

  const feedSnippets = feed?.snippets ?? [];
  const manual = parseManualSnippets(config.snippets);
  const items = mergeSnippets(feedSnippets, manual);
  const sourceNote = feed?.sourceNote;

  const baseStep = rotationStep(now, rotation);
  const picked = pickSnippet(baseStep + skip, items);
  const currentId = picked?.snippet.id ?? null;
  const currentIndex = picked?.index ?? 0;

  const latest = useRef({ feedSnippets, items, baseStep, currentId, currentIndex, setConfig });
  latest.current = { feedSnippets, items, baseStep, currentId, currentIndex, setConfig };
  useEffect(
    () =>
      subscribe<KnowledgeAction>(KNOWLEDGE_ACTION, (e) => {
        if (e.instance !== instance) return;
        const { feedSnippets, items, baseStep, currentId, currentIndex, setConfig } = latest.current;
        if (e.type === "select") {
          const idx = items.findIndex((s) => s.id === e.id);
          if (idx >= 0) setConfig({ skip: skipForIndex(baseStep, idx, items.length) });
        } else if (e.type === "save-manual") {
          const nextItems = mergeSnippets(feedSnippets, e.snippets);
          if (nextItems.length === 0) {
            setConfig({ snippets: e.snippets, skip: 0 });
            return;
          }
          const targetId = e.showId ?? currentId;
          let idx = targetId ? nextItems.findIndex((s) => s.id === targetId) : -1;
          if (idx < 0) idx = Math.min(currentIndex, nextItems.length - 1);
          setConfig({ snippets: e.snippets, skip: skipForIndex(baseStep, idx, nextItems.length) });
        }
      }),
    [instance],
  );

  const itemsKey = JSON.stringify(items);
  const manualKey = JSON.stringify(manual);
  useEffect(() => {
    void emit(KNOWLEDGE_STATE, {
      instance,
      items,
      manual,
      currentId,
      ...(sourceNote ? { sourceNote } : {}),
    } satisfies KnowledgeStateEvent);
  }, [instance, itemsKey, manualKey, currentId, sourceNote]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const refit = () => {
      if (box.clientHeight === 0 || box.clientWidth === 0) {
        content.style.fontSize = "16px";
        setOverflowing(false);
        return;
      }
      content.style.fontSize = `${MIN_FONT}px`;
      if (content.scrollHeight > box.clientHeight || content.scrollWidth > box.clientWidth) {
        setOverflowing(true);
        return;
      }
      setOverflowing(false);
      let lo = MIN_FONT;
      let hi = MAX_FONT;
      while (hi - lo > 0.5) {
        const size = (lo + hi) / 2;
        content.style.fontSize = `${size}px`;
        if (content.scrollHeight <= box.clientHeight && content.scrollWidth <= box.clientWidth) lo = size;
        else hi = size;
      }
      content.style.fontSize = `${lo}px`;
    };
    refit();
    const observer = new ResizeObserver(refit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [picked?.snippet.id, picked?.snippet.body, picked?.snippet.title]);

  const stopInteractivePointer = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("a, button")) e.stopPropagation();
  };

  const openUrl = (url: string) => void invoke("open_external", { url }).catch((e) => setError(String(e)));
  const openWikilink = (target: string) =>
    void invoke("open_obsidian_note", { target }).catch((e) => setError(String(e)));
  const openSourceNote = () => {
    if (!sourceNote) return;
    void invoke("open_obsidian_note", { target: sourceNote }).catch((e) => setError(String(e)));
  };

  const openPopover = (mode: "add" | "list", anchor: HTMLElement) => {
    popover.open(mode, anchor, {
      instance,
      mode,
      items,
      manual,
      currentId,
      ...(sourceNote ? { sourceNote } : {}),
    } satisfies KnowledgePopoverData);
  };

  if (!picked) {
    return (
      <div
        className="knowledge-empty box-border flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-(--pad) pt-1 pb-(--pad) text-center [.widget:not(:has(.widget-bar))_&]:pt-(--pad)"
        onPointerDown={stopInteractivePointer}
      >
        <div className="flex size-10 items-center justify-center rounded-full bg-primary/12 text-primary/90">
          <BookOpen className="size-5" />
        </div>
        <div className="flex flex-col gap-1">
          <div className="font-(family-name:--serif) text-[18px] leading-tight text-foreground">Knowledge</div>
          <p className="m-0 max-w-[270px] text-[12.5px] leading-relaxed text-muted-foreground">
            Add ideas, principles, or takeaways you want to retain and rehearse.
          </p>
        </div>
        {error && <div className="text-[12px] text-warning">⚠︎ {error}</div>}
        <div className="mt-0.5 flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="knowledge-add h-8 cursor-pointer appearance-none border-0 bg-primary px-3 text-[12.5px] font-medium text-primary-foreground [font-family:inherit] hover:bg-primary/90"
            onClick={(e) => openPopover("add", e.currentTarget)}
          >
            <Plus className="size-3.5" />
            Add snippet
          </Button>
          {sourceNote && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="knowledge-open-note h-8 cursor-pointer appearance-none border-0 bg-transparent px-2.5 text-[12px] text-muted-foreground [font-family:inherit] hover:bg-white/[0.08] hover:text-foreground"
              onClick={openSourceNote}
            >
              <ExternalLink className="size-3.5" />
              Open note
            </Button>
          )}
        </div>
      </div>
    );
  }

  const { snippet, index } = picked;
  const paragraphs = splitParagraphs(snippet.body);

  return (
    <figure
      className="knowledge group relative m-0 box-border flex min-h-0 flex-1 cursor-grab flex-col gap-2 px-(--pad) pt-0.5 pb-3.5 [.widget:not(:has(.widget-bar))_&]:pt-(--pad)"
      onPointerDown={stopInteractivePointer}
    >
      <div
        ref={boxRef}
        className={cn(
          "knowledge-box relative flex min-h-0 flex-1",
          overflowing
            ? "items-start overflow-y-auto [mask-image:linear-gradient(to_top,transparent,black_18px)]"
            : "items-center overflow-hidden",
        )}
      >
        <div
          key={`${snippet.id}-${index}`}
          ref={contentRef}
          className={cn(
            "knowledge-content w-full animate-[knowledge-fade_0.35s_ease-out] motion-reduce:animate-none",
            overflowing && "mb-4",
          )}
        >
          {snippet.title && (
            <div className="knowledge-title mb-1.5 text-[11px] font-medium tracking-[0.06em] text-primary/85 uppercase">
              {plainSnippetText(snippet.title)}
            </div>
          )}
          <div className="flex flex-col gap-2 border-0 border-l-2 border-solid border-primary/40 pl-3.5 font-(family-name:--serif) leading-[1.4] font-light tracking-[-0.005em] text-foreground/95 [&_a]:text-primary [&_a]:underline-offset-2 hover:[&_a]:underline">
            {paragraphs.map((p, i) => (
              <p key={i} className="knowledge-paragraph m-0 whitespace-pre-line">
                {renderSnippetText(p, openUrl, openWikilink)}
              </p>
            ))}
          </div>
        </div>
      </div>

      {error && <div className="shrink-0 truncate text-[11px] text-warning">⚠︎ {error}</div>}

      <div className="knowledge-foot flex shrink-0 items-center justify-between gap-2 border-0 border-t border-solid border-white/[0.08] pt-2">
        {snippet.source ? (
          <figcaption
            className="knowledge-source flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground [&_a]:text-primary/90 [&_a]:no-underline hover:[&_a]:underline"
            title={plainSnippetText(snippet.source)}
          >
            <BookOpen className="size-3 shrink-0 text-primary/75" />
            <span className="truncate">{renderSnippetText(snippet.source, openUrl, openWikilink)}</span>
          </figcaption>
        ) : (
          <span />
        )}

        <div className="flex shrink-0 items-center gap-1">
          {items.length > 1 && (
            <>
              <button
                type="button"
                className={cn(iconButton, revealOnHover, "knowledge-prev")}
                title="Previous snippet"
                aria-label="Previous snippet"
                onClick={() => setConfig({ skip: skip - 1 })}
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                className={cn(iconButton, revealOnHover, "knowledge-next")}
                title="Next snippet"
                aria-label="Next snippet"
                onClick={() => setConfig({ skip: skip + 1 })}
              >
                <ChevronRight className="size-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            className={cn(
              plainButton,
              "knowledge-library inline-flex h-6 items-center rounded-md px-1.5 text-[11px] text-muted-foreground/80 tabular-nums transition-colors hover:bg-white/[0.09] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
            )}
            title="Browse snippets"
            aria-label={`Browse snippets (${index + 1} of ${items.length})`}
            onClick={(e) => openPopover("list", e.currentTarget)}
          >
            {index + 1} / {items.length}
          </button>
          <button
            type="button"
            className={cn(
              iconButton,
              items.length === 1 ? "opacity-65 hover:opacity-100" : revealOnHover,
              "knowledge-add",
            )}
            title="Add snippet"
            aria-label="Add snippet"
            onClick={(e) => openPopover("add", e.currentTarget)}
          >
            <Plus className="size-3.5" />
          </button>
          {sourceNote && (
            <button
              type="button"
              className={cn(iconButton, revealOnHover, "knowledge-open-note")}
              title="Open source note in Obsidian"
              aria-label="Open source note in Obsidian"
              onClick={openSourceNote}
            >
              <ExternalLink className="size-3" />
            </button>
          )}
        </div>
      </div>
    </figure>
  );
}

export function KnowledgePopover({ data }: PopoverProps) {
  const initial = data as KnowledgePopoverData;
  const [items, setItems] = useState<KnowledgeItem[]>(initial.items);
  const [manual, setManual] = useState<KnowledgeSnippet[]>(initial.manual);
  const [currentId, setCurrentId] = useState<string | null>(initial.currentId);
  const [sourceNote, setSourceNote] = useState<string | undefined>(initial.sourceNote);
  const [mode, setMode] = useState<"add" | "list">(initial.mode);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [fromList, setFromList] = useState(false);
  const [query, setQuery] = useState("");
  const [body, setBody] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(initial.items);
    setManual(initial.manual);
    setCurrentId(initial.currentId);
    setSourceNote(initial.sourceNote);
  }, [initial.instance, initial.items, initial.manual, initial.currentId, initial.sourceNote]);

  useEffect(() => {
    setMode(initial.mode);
    setEditingId(null);
    setConfirmDeleteId(null);
    setFromList(false);
    setError(null);
  }, [initial.instance, initial.mode]);

  useEffect(
    () =>
      subscribe<KnowledgeStateEvent>(KNOWLEDGE_STATE, (e) => {
        if (e.instance !== initial.instance) return;
        setItems(e.items);
        setManual(e.manual);
        setCurrentId(e.currentId);
        setSourceNote(e.sourceNote);
      }),
    [initial.instance],
  );

  const feedItems = items.filter((i) => i.origin === "feed");
  const hasFeed = feedItems.length > 0;
  const hasManual = manual.length > 0;
  const hasMixedOrigins = hasFeed && hasManual;
  const formOpen = mode === "add" || editingId !== null;

  const openSourceNote = () => {
    if (!sourceNote) return;
    void invoke("open_obsidian_note", { target: sourceNote }).catch((e) => setError(String(e)));
  };

  const selectSnippet = (id: string) => {
    setConfirmDeleteId(null);
    setCurrentId(id);
    void emit(KNOWLEDGE_ACTION, { instance: initial.instance, type: "select", id } satisfies KnowledgeAction);
  };

  const startAdd = () => {
    setEditingId(null);
    setConfirmDeleteId(null);
    setBody("");
    setSource("");
    setError(null);
    setFromList(true);
    setMode("add");
  };

  const startEdit = (snippet: KnowledgeSnippet) => {
    setConfirmDeleteId(null);
    setEditingId(snippet.id);
    setBody(snippet.body);
    setSource(snippet.source);
    setError(null);
    setFromList(true);
    setMode("list");
  };

  const cancelForm = () => {
    setEditingId(null);
    setBody("");
    setSource("");
    setError(null);
    setMode("list");
  };

  const submitForm = () => {
    const trimmedBody = body.trim();
    if (!trimmedBody) return;
    if (editingId) {
      const nextManual = updateSnippet(manual, editingId, { body: trimmedBody, source });
      const nextItems = mergeSnippets(feedItems, nextManual);
      setManual(nextManual);
      setItems(nextItems);
      setCurrentId(editingId);
      void emit(KNOWLEDGE_ACTION, {
        instance: initial.instance,
        type: "save-manual",
        snippets: nextManual,
        showId: editingId,
      } satisfies KnowledgeAction);
      cancelForm();
      return;
    }

    const created = createSnippet(trimmedBody, source);
    const nextManual = [...manual, created];
    const nextItems = mergeSnippets(feedItems, nextManual);
    setManual(nextManual);
    setItems(nextItems);
    setCurrentId(created.id);
    void emit(KNOWLEDGE_ACTION, {
      instance: initial.instance,
      type: "save-manual",
      snippets: nextManual,
      showId: created.id,
    } satisfies KnowledgeAction);
    setBody("");
    setSource("");
    setError(null);
    setFromList(false);
    setMode("list");
  };

  const confirmDelete = (id: string) => {
    const nextManual = removeSnippet(manual, id);
    const nextItems = mergeSnippets(feedItems, nextManual);
    setManual(nextManual);
    setItems(nextItems);
    if (currentId === id) setCurrentId(nextItems[0]?.id ?? null);
    setConfirmDeleteId(null);
    void emit(KNOWLEDGE_ACTION, {
      instance: initial.instance,
      type: "save-manual",
      snippets: nextManual,
    } satisfies KnowledgeAction);
  };

  const visible = filterSnippets(items, query);

  return (
    <div
      className="knowledge-popover flex flex-col gap-3 select-text"
      onClick={(e) => {
        if (confirmDeleteId && !(e.target as HTMLElement).closest(".knowledge-delete-actions")) {
          setConfirmDeleteId(null);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2 pr-7">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-(family-name:--serif) text-[17px] leading-tight text-foreground">Knowledge</span>
          <Badge variant="secondary" className="border-0 text-[11px] font-normal tabular-nums">
            {items.length}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {sourceNote && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="knowledge-popover-open h-6 cursor-pointer appearance-none border-0 bg-transparent px-2 text-[11px] text-muted-foreground [font-family:inherit] hover:bg-white/[0.1] hover:text-foreground"
              onClick={openSourceNote}
              title={`Open ${sourceNote} in Obsidian`}
            >
              <ExternalLink className="size-3" />
              Obsidian
            </Button>
          )}
          {!formOpen && (
            <Button
              type="button"
              size="xs"
              className="knowledge-popover-add h-6 cursor-pointer appearance-none border-0 bg-primary px-2 text-[11px] font-medium text-primary-foreground [font-family:inherit] hover:bg-primary/90"
              onClick={startAdd}
            >
              <Plus className="size-3" />
              Add
            </Button>
          )}
        </div>
      </div>

      {formOpen ? (
        <form
          className="knowledge-add-form flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            submitForm();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && (editingId !== null || fromList)) {
              e.stopPropagation();
              cancelForm();
            }
          }}
        >
          <Textarea
            className="knowledge-input-body box-border min-h-28 resize-y border border-solid border-white/15 bg-black/20 px-2.5 py-2 text-[13px] leading-relaxed text-foreground [font-family:inherit] placeholder:text-muted-foreground/70 md:text-[13px]"
            rows={5}
            autoFocus
            placeholder="Write or paste an insight you want to retain…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submitForm();
              }
            }}
          />
          <Input
            type="text"
            className="knowledge-input-source box-border h-8 border border-solid border-white/15 bg-black/20 px-2.5 text-[12.5px] text-foreground [font-family:inherit] placeholder:text-muted-foreground/70 md:text-[12.5px]"
            placeholder="Source (e.g. Book: How to be good at life)"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submitForm();
              }
            }}
          />
          <p className="m-0 text-[11px] leading-snug text-muted-foreground">
            Blank lines start a new paragraph. Saved in this widget.
          </p>
          {error && <div className="knowledge-popover-error text-[12px] text-warning">⚠︎ {error}</div>}
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-7 cursor-pointer appearance-none border-0 bg-transparent px-2.5 text-[12px] text-muted-foreground [font-family:inherit] hover:bg-white/[0.1] hover:text-foreground"
              onClick={cancelForm}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="xs"
              disabled={!body.trim()}
              className="knowledge-submit h-7 cursor-pointer appearance-none border-0 bg-primary px-3 text-[12px] font-medium text-primary-foreground [font-family:inherit] hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {editingId ? "Save changes" : "Add snippet"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-2.5">
          {items.length > 5 && (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/70" />
              <Input
                type="text"
                className="knowledge-search box-border h-8 border border-solid border-white/15 bg-black/20 pr-2.5 pl-8 text-[12.5px] text-foreground [font-family:inherit] placeholder:text-muted-foreground/70 md:text-[12.5px]"
                placeholder="Filter snippets…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}

          {error && <div className="knowledge-popover-error text-[12px] text-warning">⚠︎ {error}</div>}

          {visible.length === 0 ? (
            <div className="py-5 text-center text-[12.5px] text-muted-foreground">
              {items.length === 0 ? "No snippets yet." : `No snippets match “${query.trim()}”.`}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {visible.map((s) => {
                const active = s.id === currentId;
                const confirming = confirmDeleteId === s.id;
                const showMetaRow = Boolean(s.title) || active || (hasMixedOrigins && s.origin === "feed");
                return (
                  <div
                    key={s.id}
                    className={cn(
                      "knowledge-item group/item box-border flex w-full items-start gap-2 rounded-lg border border-solid p-2.5 transition-colors",
                      active
                        ? "border-primary/45 bg-primary/[0.08]"
                        : "border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06]",
                    )}
                  >
                    <button
                      type="button"
                      className={cn(
                        plainButton,
                        "knowledge-select flex min-w-0 flex-1 flex-col gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                      )}
                      onClick={() => selectSnippet(s.id)}
                    >
                      {showMetaRow && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] font-medium tracking-[0.04em] text-primary/90 uppercase">
                            {s.title ? plainSnippetText(s.title) : ""}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {hasMixedOrigins && s.origin === "feed" && (
                              <span className="knowledge-synced rounded bg-white/[0.08] px-1.5 py-0.5 text-[9.5px] font-medium tracking-[0.04em] text-muted-foreground uppercase">
                                Synced
                              </span>
                            )}
                            {active && (
                              <span className="text-[10px] font-medium tracking-[0.05em] text-primary uppercase">
                                Showing
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                      <div className="line-clamp-3 font-(family-name:--serif) text-[13.5px] leading-[1.4] font-light text-foreground/95">
                        {plainSnippetText(s.body)}
                      </div>
                      {s.source && (
                        <div className="truncate text-[11.5px] text-muted-foreground">
                          {plainSnippetText(s.source)}
                        </div>
                      )}
                    </button>

                    {s.origin === "manual" && (
                      <div className="knowledge-delete-actions flex shrink-0 items-center gap-0.5">
                        {confirming ? (
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            className="knowledge-delete-confirm h-6 cursor-pointer appearance-none border-0 bg-destructive px-2 text-[11px] font-medium text-white [font-family:inherit] hover:bg-destructive/90"
                            onClick={() => confirmDelete(s.id)}
                          >
                            Delete?
                          </Button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={cn(iconButton, "knowledge-edit opacity-65 hover:opacity-100")}
                              title="Edit snippet"
                              aria-label="Edit snippet"
                              onClick={() => startEdit(s)}
                            >
                              <Pencil className="size-3" />
                            </button>
                            <button
                              type="button"
                              className={cn(iconButton, "knowledge-delete opacity-65 hover:text-destructive hover:opacity-100")}
                              title="Delete snippet"
                              aria-label="Delete snippet"
                              onClick={() => setConfirmDeleteId(s.id)}
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {(sourceNote || hasFeed) && (
            <div className="flex items-center justify-between gap-2 border-0 border-t border-solid border-white/[0.08] pt-2 text-[11px] text-muted-foreground">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <FileText className="size-3 shrink-0 text-muted-foreground/70" />
                <span className="truncate">
                  {sourceNote ? "Synced from knowledge.json" : "Synced snippets come from knowledge.json"}
                </span>
              </span>
              {sourceNote && (
                <button
                  type="button"
                  className={cn(
                    plainButton,
                    "shrink-0 text-[11px] text-primary/90 hover:text-primary hover:underline",
                  )}
                  onClick={openSourceNote}
                >
                  Open note ↗
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const knowledgeWidget: WidgetModule = {
  type: "knowledge",
  name: "Knowledge",
  icon: "📖",
  description: "Rotating knowledge snippets to retain and rehearse; add your own or feed from knowledge.json",
  look: "panel",
  dragAnywhere: true,
  defaults: { title: "Knowledge", w: 416, h: 272, config: { rotate: "daily" } },
  fields: [
    {
      key: "rotate",
      label: "Rotate",
      kind: "select",
      options: [
        { value: "daily", label: "Every day" },
        { value: "hourly", label: "Every hour" },
        { value: "manual", label: "Only when I click next" },
      ],
      help: "Add snippets from the widget footer, or populate ~/.config/talos/knowledge.json.",
    },
  ],
  component: KnowledgeWidget,
  popover: KnowledgePopover,
  popoverWidth: 420,
};
