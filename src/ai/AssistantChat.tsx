import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useChat } from "@ai-sdk/react";
import { ArrowUp, Check, FolderOpen, LoaderCircle, MessageCirclePlus, Square, SquareTerminal, X } from "lucide-react";
import { Streamdown } from "streamdown";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { cn } from "@/lib/utils";
import { type ThreadSubject, chooseFolder, newThread, openInTerminal, stopTurn } from "./assistant";
import { stepLabel } from "./steps";
import { type AssistantMessage, assistantTransport, loadThread, messageText } from "./transport";
import { useAssistantThreads } from "./useAssistantThreads";

/** Something to do with the item this chat is about, such as completing a task. */
export type ChatAction = {
  label: string;
  icon?: ReactNode;
  run: () => Promise<unknown>;
  /** Finishes the item, so it becomes the main button once Claude has replied. */
  finishes?: boolean;
};

type Props = ThreadSubject & {
  actions?: ChatAction[];
  className?: string;
  scrollerClassName?: string;
  composerClassName?: string;
  placeholder?: string;
  autoFocus?: boolean;
  emptyState?: ReactNode;
  /** Optional parent-owned set of already-processed assistant reply IDs (persists across unmounts). */
  processedReplyIds?: Set<string>;
  /** Optional parent-owned set of thread IDs whose initial historical turns have been seeded. */
  seededThreads?: Set<string>;
  /** Return false to defer delivery until the handler is ready. Preserve reply order. */
  onAssistantReply?: (message: AssistantMessage) => void | false;
  renderReplyText?: (text: string, messageId: string) => string;
  quickPrompt?: { id: number; text: string } | null;
  onQuickPromptConsumed?: () => void;
  onNewChat?: () => void;
};

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A conversation with Claude Code about one item. Knows nothing about what the item is: the caller
 * names the thread, gives the context Claude starts with, and says what finishing means.
 */
export function AssistantChat(props: Props) {
  const { threadId } = props;
  const { info } = useAssistantThreads();
  const [session, setSession] = useState(0);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadThread>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setLoaded(null);
    loadThread(threadId).then(
      (t) => current && setLoaded(t),
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [threadId, session]);

  const startOver = async () => {
    props.onNewChat?.();
    await newThread(threadId);
    setSession((s) => s + 1);
  };

  // A thread keeps the folder it started in, so only a new one needs the current folder.
  const empty = loaded?.messages.length === 0;
  let blocked: ReactNode = null;
  if (info && !info.claude_found) blocked = <Notice>Install Claude Code to ask Claude from here.</Notice>;
  else if (info && !info.folder_exists && empty)
    blocked = (
      <Notice>
        Choose a folder for Claude to work in.
        <FooterButton icon={<FolderOpen />} label="Choose folder" onClick={() => chooseFolder().catch((e) => setError(errorMessage(e)))} />
      </Notice>
    );

  return (
    <div
      className={cn(
        "assistant-chat mt-2 flex min-w-0 flex-col gap-2 border-0 border-t border-solid border-border pt-3 text-[13px] [&_*]:box-border",
        props.className,
      )}
    >
      {error && <ErrorLine>{error}</ErrorLine>}
      {loaded && <Chat key={`${threadId}-${session}`} {...props} loaded={loaded} folder={info?.folder} blocked={blocked} startOver={startOver} />}
    </div>
  );
}

function Chat({
  threadId,
  title,
  context,
  refreshContext,
  mode,
  actions = [],
  scrollerClassName,
  composerClassName,
  placeholder,
  autoFocus = true,
  emptyState,
  processedReplyIds,
  seededThreads,
  onAssistantReply,
  renderReplyText,
  quickPrompt,
  onQuickPromptConsumed,
  loaded,
  folder,
  blocked,
  startOver,
}: Props & {
  loaded: Awaited<ReturnType<typeof loadThread>>;
  folder?: string;
  blocked: ReactNode;
  startOver: () => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const subjectRef = useRef<ThreadSubject>({ threadId, title, context, refreshContext, mode });
  subjectRef.current = { threadId, title, context, refreshContext, mode };
  const transport = useMemo(() => assistantTransport(() => subjectRef.current, loaded.running), [threadId, loaded]);
  const { messages, setMessages, sendMessage, status, stop, clearError } = useChat<AssistantMessage>({
    id: threadId,
    messages: loaded.messages,
    transport,
    resume: loaded.running !== null,
    throttle: 50,
    onError: (e) => setError(errorMessage(e)),
  });
  const working = status === "submitted" || status === "streaming";
  const last = messages[messages.length - 1];
  const replied = !working && last?.role === "assistant";

  // Notify caller once for each newly completed assistant reply. When `processedReplyIds` and
  // `seededThreads` are supplied by the parent, historical turns from before this session are
  // seeded once, while any turn that finishes while unmounted (e.g. during Recap <-> Plan tab
  // switches) is delivered exactly once on return.
  const localSeenRepliesRef = useRef<Set<string>>(
    new Set(loaded.messages.filter((m) => m.role === "assistant").map((m) => m.id)),
  );
  if (processedReplyIds && seededThreads && !seededThreads.has(threadId)) {
    seededThreads.add(threadId);
    for (const m of loaded.messages) {
      if (m.role === "assistant") processedReplyIds.add(m.id);
    }
  }
  useEffect(() => {
    if (working || !onAssistantReply) return;
    const seen = processedReplyIds ?? localSeenRepliesRef.current;
    for (const m of messages) {
      if (m.role !== "assistant" || seen.has(m.id)) continue;
      if (m.metadata?.status === "failed" || m.metadata?.status === "stopped") {
        seen.add(m.id);
        continue;
      }
      if (onAssistantReply(m) === false) break;
      seen.add(m.id);
    }
  }, [messages, working, processedReplyIds, onAssistantReply]);

  // Allow parent quick-prompt chips to submit cleanly through the same transport, and consume
  // them immediately so remounts or New chat never replay an old prompt.
  const lastQuickPromptIdRef = useRef<number>(0);
  const onQuickPromptConsumedRef = useRef(onQuickPromptConsumed);
  onQuickPromptConsumedRef.current = onQuickPromptConsumed;
  useEffect(() => {
    if (!quickPrompt || quickPrompt.id === lastQuickPromptIdRef.current) return;
    if (working || blocked) return;
    const text = quickPrompt.text.trim();
    if (!text) return;
    // Next tick: StrictMode's trial unmount stops the chat, and would take a message sent now with it.
    const timer = setTimeout(() => {
      lastQuickPromptIdRef.current = quickPrompt.id;
      onQuickPromptConsumedRef.current?.();
      setError(null);
      void sendMessage({ text });
    });
    return () => clearTimeout(timer);
  }, [quickPrompt, working, blocked, sendMessage]);

  // Closing the chat only stops reading; Claude carries on, and its reply brings a notification.
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => void stopRef.current(), []);

  // Ready to type as soon as it opens. The click that opened it may have gone to another window.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const ready = !blocked && autoFocus;
  useEffect(() => {
    if (!ready) return;
    const focusWindow = async () => getCurrentWindow().setFocus();
    focusWindow()
      .catch(() => {})
      .then(() => inputRef.current?.focus({ preventScroll: true }));
  }, [ready]);

  useEffect(() => {
    if (!working) setStopping(false);
  }, [working]);

  // A message that was never sent goes back in the box.
  useEffect(() => {
    if (status !== "error") return;
    if (last?.role === "user") {
      setMessages((m) => m.slice(0, -1));
      setDraft((d) => d || messageText(last));
    }
    clearError();
  }, [status, last, setMessages, clearError]);

  const attempt = useCallback((run: () => Promise<unknown>) => {
    setError(null);
    return run().catch((e) => setError(errorMessage(e)));
  }, []);

  const send = () => {
    const text = draft.trim();
    if (!text || working || blocked) return;
    setError(null);
    setDraft("");
    void sendMessage({ text });
  };

  return (
    <>
      {messages.length > 0 ? (
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <MessageScroller className={cn("max-h-80", scrollerClassName)}>
            <MessageScrollerViewport aria-label="Conversation with Claude" className="[scrollbar-gutter:auto]">
              <MessageScrollerContent className="gap-3">
                {messages.map((m, i) => (
                  <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.role === "user"}>
                    {m.role === "user" ? (
                      <Asked text={messageText(m)} />
                    ) : (
                      <Reply message={m} live={working && i === messages.length - 1} renderReplyText={renderReplyText} />
                    )}
                  </MessageScrollerItem>
                ))}
                {working && last?.role === "user" && (
                  <MessageScrollerItem>
                    <Step state="running">Starting…</Step>
                  </MessageScrollerItem>
                )}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      ) : (
        emptyState ?? null
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      {/* The popover scrolls when it's long; the box to type in stays in view. */}
      <div className={cn("sticky -bottom-3 -mb-3 flex flex-col gap-2 bg-popover pb-3", composerClassName)}>
        {blocked ?? (
          <InputGroup className="rounded-lg has-[[data-slot=input-group-control]:focus-visible]:ring-0">
            <InputGroupTextarea
              ref={inputRef}
              className="assistant-input max-h-32 min-h-9 px-3 py-2 font-[inherit] text-[13px] leading-5 text-foreground md:text-[13px]"
              rows={1}
              value={draft}
              aria-label="Message Claude"
              placeholder={messages.length ? "Reply…" : (placeholder ?? "Ask Claude…")}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                send();
              }}
            />
            <InputGroupAddon align="inline-end" className="self-end">
              {working ? (
                <InputGroupButton
                  size="icon-xs"
                  variant="secondary"
                  className="assistant-stop cursor-pointer appearance-none rounded-md border-0"
                  title="Stop"
                  aria-label="Stop"
                  disabled={stopping}
                  onClick={() => {
                    setStopping(true);
                    void attempt(() => stopTurn(threadId));
                  }}
                >
                  <Square className="size-3 fill-current" />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  size="icon-xs"
                  variant="default"
                  className="assistant-send cursor-pointer appearance-none rounded-md border-0"
                  title="Send"
                  aria-label="Send"
                  disabled={!draft.trim()}
                  onClick={send}
                >
                  <ArrowUp />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {actions.map((a) => (
            <Button
              key={a.label}
              size="xs"
              variant={replied && a.finishes ? "default" : "secondary"}
              className={cn(
                "assistant-action cursor-pointer appearance-none border-0 font-[inherit] text-xs font-medium",
                replied && a.finishes && "[&_svg]:text-current!",
              )}
              onClick={() => attempt(a.run)}
            >
              {a.icon}
              {a.label}
            </Button>
          ))}
          <span className="flex-1" />
          {messages.length > 0 ? (
            <>
              <FooterButton icon={<MessageCirclePlus />} label="New chat" iconOnly disabled={working} onClick={() => attempt(startOver)} />
              <FooterButton icon={<SquareTerminal />} label="Open in terminal" iconOnly disabled={working} onClick={() => attempt(() => openInTerminal(threadId))} />
            </>
          ) : (
            folder &&
            !blocked && (
              <FooterButton
                icon={<FolderOpen />}
                label={`Works in ${folder.split("/").pop() || folder}`}
                title={`Claude starts in ${folder}. Click to change it.`}
                onClick={() => attempt(chooseFolder)}
              />
            )
          )}
        </div>
      </div>
    </>
  );
}

function FooterButton({ icon, label, title, iconOnly, disabled, onClick }: { icon: ReactNode; label: string; title?: string; iconOnly?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Button
      size={iconOnly ? "icon-xs" : "xs"}
      variant="ghost"
      className="cursor-pointer appearance-none border-0 bg-transparent font-[inherit] text-xs font-normal text-muted-foreground hover:text-foreground"
      title={title ?? (iconOnly ? label : undefined)}
      aria-label={iconOnly ? label : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {!iconOnly && label}
    </Button>
  );
}

const Notice = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">{children}</div>
);

const ErrorLine = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="text-xs wrap-anywhere text-destructive">
    {children}
  </div>
);

function Asked({ text }: { text: string }) {
  return (
    <Message align="end">
      <MessageContent>
        <Bubble variant="secondary" align="end">
          <BubbleContent className="rounded-lg px-2.5 py-1.5 text-[13px] leading-normal whitespace-pre-wrap select-text">{text}</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

/** Claude's reply: its text, with a line for each thing it did. `live` while it's still being written. */
function Reply({
  message,
  live,
  renderReplyText,
}: {
  message: AssistantMessage;
  live: boolean;
  renderReplyText?: (text: string, messageId: string) => string;
}) {
  const { status, error } = message.metadata ?? {};
  const lastPart = message.parts[message.parts.length - 1];
  return (
    <Message>
      <MessageContent className="gap-1.5 text-[13px]">
        {message.parts.map((p, i) => {
          if (p.type === "text") {
            const text = !live && renderReplyText ? renderReplyText(p.text, message.id) : p.text;
            return <Markdown key={i} text={text} live={live && p === lastPart} />;
          }
          if (p.type !== "dynamic-tool") return null;
          const label = stepLabel(p.toolName, p.input);
          if (!label) return null;
          const state = p.state === "output-error" ? "failed" : p.state === "output-available" || !live ? "done" : "running";
          return (
            <Step key={i} state={state} title={p.state === "output-error" ? p.errorText : undefined}>
              {label}
            </Step>
          );
        })}
        {live && (!lastPart || (lastPart.type === "dynamic-tool" && lastPart.state.startsWith("output"))) && <Step state="running">Thinking…</Step>}
        {status === "stopped" && <div className="text-xs text-muted-foreground">Stopped.</div>}
        {status === "failed" && <ErrorLine>Claude couldn’t finish.{error ? ` ${error}` : ""}</ErrorLine>}
      </MessageContent>
    </Message>
  );
}

const STEP_ICON = { running: LoaderCircle, done: Check, failed: X };

function Step({ state, title, children }: { state: keyof typeof STEP_ICON; title?: string; children: ReactNode }) {
  const Icon = STEP_ICON[state];
  return (
    <Marker className="assistant-step gap-1.5 text-xs" title={title} data-state={state}>
      <MarkerIcon className="flex size-3.5 items-center">
        <Icon className={cn("size-3", state === "running" && "animate-spin")} />
      </MarkerIcon>
      <MarkerContent className="truncate">{children}</MarkerContent>
    </Marker>
  );
}

/** Links open in their own app, and images are dropped: loading one would let a reply contact any server. */
const MARKDOWN = {
  a: ({ href, children }: { href?: string; children?: ReactNode }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (href) invoke("open_external", { url: href }).catch((err) => console.error("open_external:", err));
      }}
    >
      {children}
    </a>
  ),
  img: () => null,
  pre: ({ children }: { children?: ReactNode }) => (
    <pre className="my-1.5 overflow-x-auto rounded-md bg-black/25 px-2.5 py-2 font-mono text-xs leading-normal">{children}</pre>
  ),
  code: ({ children }: { children?: ReactNode }) => <code className="rounded bg-black/25 px-1 py-px font-mono text-xs [pre_&]:bg-transparent [pre_&]:p-0">{children}</code>,
  // Drafts to copy and send usually arrive as quotes, so they stay easy to read.
  blockquote: ({ children }: { children?: ReactNode }) => (
    <blockquote className="mx-0 my-1.5 border-0 border-l-2 border-solid border-primary/60 pl-3">{children}</blockquote>
  ),
};

function Markdown({ text, live }: { text: string; live: boolean }) {
  return (
    <Streamdown
      mode={live ? "streaming" : "static"}
      controls={false}
      linkSafety={{ enabled: false }}
      components={MARKDOWN}
      className="assistant-md min-w-0 space-y-2 leading-normal select-text wrap-anywhere [&_:is(h1,h2,h3,h4)]:mt-2 [&_:is(h1,h2,h3,h4)]:mb-1 [&_:is(h1,h2,h3,h4)]:text-[13px] [&_:is(h1,h2,h3,h4)]:font-semibold [&_:is(ul,ol)]:my-1 [&_:is(ul,ol)]:pl-5 [&_li]:py-0 [&_p]:my-0"
    >
      {text}
    </Streamdown>
  );
}
