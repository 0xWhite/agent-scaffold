"use client";

import { HistoryRow } from "./history-row";
import { ChatAttachments, type PendingUpload } from "./chat-attachments";
import { Alert } from "./ui/feedback";
import { restoreFocusWithoutTooltip } from "./ui/tooltip";
import { api, ApiError, fetchCapabilities, getErrorMessage, hasModule, isActive, json, onUnauthorized, type Account, type AgentSkill, type Artifact, type Attachment, type Capabilities, type Detail, type Execution, type ExecutionApproval, type InteractiveUiPayload, type LibraryItem, type HistoryEntry, type Points, type ResolvedUserInput, type Target, type TodoItem, type TodoListPayload, type Turn } from "@zomeli/api";
import { landingContent } from "@zomeli/i18n";
import { ArrowRight, BookOpen, Brain, ChevronRight, FileText, FolderOpen, Images, LayoutGrid, Lightbulb, Menu, PanelRightOpen, Plus, Quote, Sparkles, X } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import coverArt from "@/assets/starter/cover.webp";
import draftArt from "@/assets/starter/draft.webp";
import researchArt from "@/assets/starter/research.webp";
import { sleepWithSignal, streamEvents, type EventFrame } from "@/lib/sse";
import { AccountMenu } from "./account-menu";
import { AccountDialogs, type Sheet } from "./account-sheet";
import { AuthDialog, AuthLoadingScreen, Brand } from "./auth-screen";
import { ImageLightbox, type LightboxImage } from "./image-lightbox";
import { Composer, type ComposerHandle } from "./composer";
import { LandingPage } from "./landing-page";
import { useI18n } from "./locale";
import { MessageList } from "./message-list";
import { Button } from "./ui/button";
import type { RunStep } from "./run-progress";

const Library = dynamic(() => import("./library").then(m => m.Library), { ssr: false });
const MaterialPicker = dynamic(() => import("./library").then(m => m.MaterialPicker), { ssr: false });
const Workspace = dynamic(() => import("./workspace").then(m => m.Workspace), { ssr: false });
const KnowledgeDialog = dynamic(() => import("./knowledge-dialog").then(m => m.KnowledgeDialog), { ssr: false });
const SkillsDialog = dynamic(() => import("./skills-dialog").then(m => m.SkillsDialog), { ssr: false });
const MemoryDialog = dynamic(() => import("./memory-dialog").then(m => m.MemoryDialog), { ssr: false });
const ApprovalCard = dynamic(() => import("./approval-card").then(m => m.ApprovalCard), { ssr: false });

const STARTER_META = {
  research: { Icon: Lightbulb, art: researchArt },
  draft: { Icon: FileText, art: draftArt },
  cover: { Icon: Images, art: coverArt },
} as const;

type StudioRoute =
  | { kind: "new" }
  | { kind: "chat"; id: string }
  | { kind: "library" }
  | { kind: "home" };

function parseStudioRoute(pathname: string): StudioRoute {
  const stripped = pathname.replace(/^\/(?:zh|en)(?=\/|$)/, "") || "/";
  if (stripped === "/library" || stripped.startsWith("/library/")) return { kind: "library" };
  if (stripped === "/home" || stripped.startsWith("/home/")) return { kind: "home" };
  const match = stripped.match(/^\/c\/([^/]+)/);
  if (match) {
    try {
      return { kind: "chat", id: decodeURIComponent(match[1]) };
    } catch {
      return { kind: "chat", id: match[1] };
    }
  }
  return { kind: "new" };
}

function readSavedConversation(): string | null {
  try {
    return localStorage.getItem("zomeli.activeConversation");
  } catch {
    return null;
  }
}

function saveConversationStorage(id: string) {
  try {
    localStorage.setItem("zomeli.activeConversation", id);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

const blankChat: Detail = { pinned: false, id: "", title: "新对话", messages: [], artifacts: [], execution: null };
const MAX_VIDEO_BYTES = 24_000_000;
const MAX_FILE_BYTES = 8_000_000;
const RETRY_DELAYS = [400, 1200, 2500];

type StudioCache = {
  authState: "authenticated" | "unauthenticated";
  account: Account | null;
  points: Points | null;
  sessions: HistoryEntry[];
  detail: Detail | null;
  capabilities: Capabilities | null;
  showWorkspace: boolean;
  activeArtifact: string;
  composerDraft: string;
  unsent: { id?: Promise<string>; text: string; files: Attachment[] };
};

let studioCache: StudioCache | null = null;

function clearStudioCache(keepCapabilities?: Capabilities | null) {
  studioCache = {
    authState: "unauthenticated",
    account: null,
    points: null,
    sessions: [],
    detail: null,
    capabilities: keepCapabilities ?? studioCache?.capabilities ?? null,
    showWorkspace: false,
    activeArtifact: "",
    composerDraft: "",
    unsent: { text: "", files: [] },
  };
}

export function ChatApp() {
  const { locale, t, localeHref } = useI18n();
  const router = useRouter();
  const pathname = usePathname() || "/";
  const route = useMemo(() => parseStudioRoute(pathname), [pathname]);
  const library = route.kind === "library";
  const showLanding = route.kind === "home";
  const warm = studioCache;
  const [authState, setAuthState] = useState<"loading" | "authenticated" | "unauthenticated">(() => warm?.authState ?? "loading");
  const [account, setAccount] = useState<Account | null>(() => warm?.account ?? null);
  const [points, setPoints] = useState<Points | null>(() => warm?.points ?? null);
  const [sessions, setSessions] = useState<HistoryEntry[]>(() => warm?.sessions ?? []);
  const [detail, setDetail] = useState<Detail | null>(() => warm?.detail ?? null);
  const activeDetailIdRef = useRef<string | null>(warm?.detail ? warm.detail.id : null);
  const initializedRef = useRef(Boolean(warm?.authState === "authenticated" && warm.detail));
  const unsent = useRef<{ id?: Promise<string>; text: string; files: Attachment[] }>(warm?.unsent ?? { text: "", files: [] });
  const [remove, setRemove] = useState<{id: string; title: string} | null>(null);
  const [rename, setRename] = useState<HistoryEntry | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [editError, setEditError] = useState("");
  const [editing, setEditing] = useState(false);
  const actionOpener = useRef<HTMLButtonElement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [quote, setQuote] = useState<{ execution: string; preview: string }>();
  const [target, setTarget] = useState<Target>();
  const [targetLabel, setTargetLabel] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ id: string; steps: RunStep[] }>();
  const [streaming, setStreaming] = useState<{ id: string; content: string; reasoning: string }>();
  const [reconnecting, setReconnecting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopAfterSubmit = useRef(false);
  const [sending, setSending] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [ledgerFromPlans, setLedgerFromPlans] = useState(false);
  const [picker, setPicker] = useState(false);
  const libraryOpener = useRef<HTMLButtonElement>(null);
  const pickerOpener = useRef<HTMLButtonElement>(null);
  const [mobileTab, setMobileTab] = useState<"chat" | "work">("chat");
  const [showWorkspace, setShowWorkspace] = useState(() => warm?.showWorkspace ?? false);
  const [activeArtifact, setActiveArtifact] = useState(() => warm?.activeArtifact ?? "");
  const [preview, setPreview] = useState<Artifact>();
  const [error, setError] = useState("");
  const [authError, setAuthError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [loginReady, setLoginReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState("");
  const [queuedPrompt, setQueuedPrompt] = useState("");
  const savedDraftBeforeLanding = useRef<string | null>(warm?.composerDraft ? warm.composerDraft : null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(() => warm?.capabilities ?? null);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [selectedSkills, setSelectedSkills] = useState<AgentSkill[]>([]);
  const [pendingApproval, setPendingApproval] = useState<ExecutionApproval | null>(null);
  const [todoList, setTodoList] = useState<{ id: string; payload: TodoListPayload } | null>(null);
  const [interactiveCards, setInteractiveCards] = useState<{ id: string; items: InteractiveUiPayload[] } | null>(null);
  const [resolvedInputs, setResolvedInputs] = useState<{ id: string; items: ResolvedUserInput[] } | null>(null);
  const [previewLightbox, setPreviewLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const libraryEnabled = !capabilities || hasModule(capabilities, "library");
  const ragEnabled = hasModule(capabilities, "rag");
  const skillsEnabled = hasModule(capabilities, "skills");
  const memoryEnabled = hasModule(capabilities, "memory");

  useEffect(() => {
    void fetchCapabilities().then(setCapabilities).catch(() => {});
  }, []);
  const navSequence = useRef(0);
  const pendingRequest = useRef<{ signature: string; id: string } | null>(null);
  const eventCursor = useRef({ id: "", last: 0 });
  const controller = useRef<AbortController | null>(null);
  const uploadController = useRef<AbortController | null>(null);
  const chatScroll = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const workspaceOpener = useRef<HTMLElement | null>(null);
  const sheetOpener = useRef<HTMLElement | null>(null);
  const sheetTitle = useRef<HTMLHeadingElement>(null);
  const ledgerOpener = useRef<HTMLButtonElement>(null);

  const refreshPoints = useCallback(() => {
    void api<Points>("/points").then(setPoints).catch(() => {});
  }, []);

  function switchLedger(show: boolean) {
    setLedgerFromPlans(show);
    setSheet(show ? "ledger" : "points");
    if (show) refreshPoints();
    requestAnimationFrame(() => (show ? sheetTitle.current : ledgerOpener.current)?.focus());
  }

  function openSheet(kind: Sheet, opener: HTMLElement) {
    sheetOpener.current = opener;
    setLedgerFromPlans(false);
    setSheet(kind);
    if (kind === "points" || kind === "ledger") refreshPoints();
  }

  const loadAccount = useCallback(async () => {
    const user = await api<Account>("/auth/user/me");
    setAccount(user);
    setAuthState("authenticated");
    const [balance, history] = await Promise.all([api<Points>("/points"), api<HistoryEntry[]>("/conversations")]);
    setPoints(balance); setSessions(history);
    return history;
  }, []);

  const chatPath = useCallback(
    (id: string) => (id ? localeHref(`/c/${encodeURIComponent(id)}`) : localeHref("/")),
    [localeHref],
  );

  const displayChat = useCallback((next: Detail) => {
    controller.current?.abort(); controller.current = null;
    uploadController.current?.abort(); uploadController.current = null;
    setUploading(false); setPendingUploads([]);
    eventCursor.current = { id: "", last: 0 };
    setLoading(false); setReconnecting(false); setProgress(undefined); setStreaming(undefined);
    setPendingApproval(next.execution?.pending_approval ?? null);
    setResolvedInputs(
      next.execution?.resolved_inputs?.length
        ? { id: next.execution.id, items: next.execution.resolved_inputs }
        : null,
    );
    activeDetailIdRef.current = next.id;
    setQuote(undefined); setDetail(next); setTarget(undefined); setTargetLabel("");
    setError(""); composerRef.current?.setDraft(next.id ? "" : unsent.current.text);
    setAttachments(next.id ? [] : unsent.current.files);
    setSheet(null); setPicker(false); setMobileTab("chat");
    setShowWorkspace(false); setActiveArtifact(""); setPreview(undefined);
    saveConversationStorage(next.id);
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const sequence = ++navSequence.current;
    setSwitching(true);
    try {
      const next = await api<Detail>(`/conversations/${id}`);
      if (sequence === navSequence.current) displayChat(next);
    } finally {
      if (sequence === navSequence.current) setSwitching(false);
    }
  }, [displayChat]);

  const startConversation = useCallback(async (history: HistoryEntry[]) => {
    const currentRoute = parseStudioRoute(window.location.pathname);
    const params = new URLSearchParams(window.location.search);
    const legacyView = params.get("view");
    const legacyChat = params.get("c");

    const loadPreferredOrBlank = async () => {
      const preferred = legacyChat ?? readSavedConversation();
      const session = preferred === "" ? undefined : history.find(item => item.id === preferred) ?? history[0];
      if (session) await loadDetail(session.id);
      else displayChat(blankChat);
      return session;
    };

    if (currentRoute.kind === "new" && legacyView === "library") {
      await loadPreferredOrBlank();
      initializedRef.current = true;
      router.replace(localeHref("/library"));
      return;
    }
    if (currentRoute.kind === "new" && legacyView === "home") {
      await loadPreferredOrBlank();
      initializedRef.current = true;
      router.replace(localeHref("/home"));
      return;
    }
    if (currentRoute.kind === "new" && legacyChat) {
      try {
        await loadDetail(legacyChat);
        initializedRef.current = true;
        router.replace(chatPath(legacyChat));
      } catch {
        displayChat(blankChat);
        initializedRef.current = true;
        router.replace(localeHref("/"));
      }
      return;
    }

    if (currentRoute.kind === "chat") {
      try {
        await loadDetail(currentRoute.id);
        initializedRef.current = true;
      } catch {
        displayChat(blankChat);
        initializedRef.current = true;
        router.replace(localeHref("/"));
      }
      return;
    }

    if (currentRoute.kind === "library" || currentRoute.kind === "home") {
      await loadPreferredOrBlank();
      initializedRef.current = true;
      return;
    }

    const session = await loadPreferredOrBlank();
    initializedRef.current = true;
    if (session) {
      router.replace(chatPath(session.id));
    }
  }, [loadDetail, displayChat, router, localeHref, chatPath]);

  const routeChatId = route.kind === "chat" ? route.id : "";
  useEffect(() => {
    if (authState !== "authenticated" || !initializedRef.current) return;
    if (route.kind === "chat") {
      if (activeDetailIdRef.current !== routeChatId) {
        void loadDetail(routeChatId).catch(() => {
          displayChat(blankChat);
          router.replace(localeHref("/"));
        });
      }
    } else if (route.kind === "new") {
      if (activeDetailIdRef.current !== "") {
        ++navSequence.current;
        displayChat(blankChat);
      }
    }
  }, [authState, route.kind, routeChatId, loadDetail, displayChat, router, localeHref]);

  useEffect(() => {
    if (authState === "loading") return;
    studioCache = {
      authState,
      account,
      points,
      sessions,
      detail,
      capabilities,
      showWorkspace,
      activeArtifact,
      composerDraft: composerRef.current?.getDraft() ?? studioCache?.composerDraft ?? "",
      unsent: unsent.current,
    };
  }, [authState, account, points, sessions, detail, capabilities, showWorkspace, activeArtifact]);

  useEffect(() => {
    const startedWarm = initializedRef.current;
    void loadAccount().then(history => {
      if (startedWarm) {
        const currentRoute = parseStudioRoute(window.location.pathname);
        const matchesWarm =
          (currentRoute.kind === "chat" && activeDetailIdRef.current === currentRoute.id) ||
          (currentRoute.kind === "new" && activeDetailIdRef.current === "") ||
          currentRoute.kind === "library" ||
          currentRoute.kind === "home";
        if (matchesWarm) return;
      }
      return startConversation(history);
    }).catch(cause => {
      if (cause instanceof ApiError && cause.status === 401) {
        clearStudioCache();
        initializedRef.current = false;
        activeDetailIdRef.current = null;
        setAccount(null);
        setAuthState("unauthenticated");
        if (new URLSearchParams(window.location.search).get("login") === "1") {
          setLoginOpen(true);
        }
      } else {
        setError(getErrorMessage(cause, t("chat.loadAccountFailed")));
        setAuthState(current => current === "authenticated" ? current : "unauthenticated");
      }
    });
  }, [loadAccount, startConversation]);

  useEffect(() => onUnauthorized(() => {
    controller.current?.abort();
    uploadController.current?.abort();
    clearStudioCache();
    initializedRef.current = false;
    activeDetailIdRef.current = null;
    setAccount(null);
    setAuthState("unauthenticated");
    setLoginOpen(false);
    setPendingPrompt("");
    setDetail(null);
    setSheet(null);
    setPicker(false);
  }), []);

  const lastScrollConvId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const scroll = chatScroll.current;
    if (!scroll) return;
    const switchedConversation = lastScrollConvId.current !== detail?.id;
    lastScrollConvId.current = detail?.id;
    const distanceFromBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
    if (switchedConversation || distanceFromBottom < 140) {
      scroll.scrollTop = scroll.scrollHeight;
    }
  }, [detail?.id, detail?.messages, loading, progress?.steps.length, streaming?.content, streaming?.reasoning]);
  useEffect(() => () => {
    if (studioCache && composerRef.current) {
      studioCache.composerDraft = composerRef.current.getDraft();
    }
    controller.current?.abort();
    uploadController.current?.abort();
  }, []);

  const applyEvent = useCallback((run: Execution, event: EventFrame) => {
    const cursor = eventCursor.current;
    if (cursor.id !== run.id) return;
    let data: Record<string, unknown>;
    try { data = JSON.parse(event.data); } catch { return; }
    if (event.event === "delta" && typeof data.text === "string") {
      const piece = data.text;
      setStreaming(current => ({
        id: run.id,
        content: (current?.id === run.id ? current.content : "") + piece,
        reasoning: current?.id === run.id ? current.reasoning : "",
      }));
      return;
    }
    if (event.event === "reasoning_delta" && typeof data.text === "string") {
      const piece = data.text;
      setStreaming(current => ({
        id: run.id,
        content: current?.id === run.id ? current.content : "",
        reasoning: (current?.id === run.id ? current.reasoning : "") + piece,
      }));
      return;
    }
    const id = event.id;
    if (id === undefined || !Number.isSafeInteger(id) || id <= cursor.last) return;
    cursor.last = id;
    if (event.event === "approval_required" && data.approval && typeof data.approval === "object") {
      setPendingApproval(data.approval as ExecutionApproval);
    }
    if (event.event === "approval_resolved") {
      setPendingApproval(null);
      if (data.tool_name === "ask_user_input" && typeof data.approval_id === "string") {
        const resolvedItem: ResolvedUserInput = {
          id: data.approval_id,
          question: typeof data.question === "string" ? data.question : "",
          selected: Array.isArray(data.selected) ? data.selected.map(String) : [],
          custom_text: typeof data.custom_text === "string" ? data.custom_text : "",
          status: data.decision === "reject" ? "rejected" : "approved",
        };
        setResolvedInputs(current => {
          const existing = current?.id === run.id ? current.items : [];
          if (existing.some(item => item.id === resolvedItem.id)) return current;
          return { id: run.id, items: [...existing, resolvedItem] };
        });
      }
    }
    if (event.event === "todo_list" && typeof data.title === "string" && Array.isArray(data.items)) {
      const items = data.items as TodoItem[];
      setTodoList({ id: run.id, payload: { title: data.title, items } });
      const activeItem = items.find(item => item.status === "in_progress");
      const allDone = items.length > 0 && items.every(item => item.status === "completed");
      const step: RunStep = {
        id,
        kind: "progress",
        label: activeItem
          ? t("chat.todoRunning", { text: activeItem.text })
          : allDone
            ? t("chat.todoDone", { title: data.title })
            : t("chat.todoUpdated", { title: data.title }),
      };
      setProgress(current => ({ id: run.id, steps: current?.id === run.id ? [...current.steps, step] : [step] }));
    }
    if (event.event === "interactive_ui" && typeof data.title === "string" && typeof data.html === "string") {
      const card: InteractiveUiPayload = { id, title: data.title, html: data.html };
      setInteractiveCards(current => ({
        id: run.id,
        items: current?.id === run.id ? [...current.items, card] : [card],
      }));
      const step: RunStep = {
        id,
        kind: "progress",
        label: typeof data.label === "string" ? data.label : t("chat.cardGenerated", { title: data.title }),
      };
      setProgress(current => ({ id: run.id, steps: current?.id === run.id ? [...current.steps, step] : [step] }));
    }
    if ((event.event === "progress" || event.event === "status" || event.event === "approval_required" || event.event === "approval_resolved") && typeof data.label === "string") {
      const mediaKind = data.media_kind === "image" || data.media_kind === "covers" || data.media_kind === "video"
        ? data.media_kind
        : undefined;
      const mediaStage = data.media_stage === "submitting" || data.media_stage === "generating" || data.media_stage === "saving"
        ? data.media_stage
        : undefined;
      const step: RunStep = {
        id,
        label: data.label,
        kind: event.event === "status" ? "status" : "progress",
        mediaKind,
        mediaRatio: typeof data.media_ratio === "string" ? data.media_ratio : undefined,
        mediaStage,
        prompt: typeof data.prompt === "string" ? data.prompt : undefined,
        toolName: typeof data.tool_name === "string" ? data.tool_name : undefined,
      };
      setProgress(current => ({ id: run.id, steps: current?.id === run.id ? [...current.steps, step] : [step] }));
    }
  }, []);

  const followExecution = useCallback(async (run: Execution) => {
    controller.current?.abort();
    const active = new AbortController(); controller.current = active;
    if (eventCursor.current.id !== run.id) {
      eventCursor.current = { id: run.id, last: 0 };
      setProgress({ id: run.id, steps: [] });
      setStreaming({ id: run.id, content: "", reasoning: "" });
      setTodoList(null);
      setInteractiveCards(null);
      setResolvedInputs(null);
    }
    setLoading(true); setReconnecting(eventCursor.current.last > 0); setError("");
    try {
      let consecutiveFailures = 0;
      while (!active.signal.aborted) {
        if (consecutiveFailures > 0) {
          if (consecutiveFailures > RETRY_DELAYS.length) break;
          setReconnecting(true);
          await sleepWithSignal(RETRY_DELAYS[consecutiveFailures - 1], active.signal);
          if (active.signal.aborted) return;
        }
        try {
          await streamEvents(`/api/executions/${run.id}/events`, eventCursor.current.last, active.signal, () => {
            consecutiveFailures = 0;
            if (!active.signal.aborted) setReconnecting(false);
          }, event => {
            if (active.signal.aborted) return;
            applyEvent(run, event);
          });
          const snapshot = await api<Detail>(`/conversations/${run.conversation_id}`, { signal: active.signal });
          if (active.signal.aborted) return;
          if (isActive(snapshot.execution)) {
            consecutiveFailures = 0;
            continue;
          }
          setDetail(current => current?.id === snapshot.id ? snapshot : current);
          setStreaming(undefined);
          setPendingApproval(snapshot.execution?.pending_approval ?? null);
          void loadAccount().catch(() => undefined);
          return;
        } catch (cause) {
          if (active.signal.aborted) return;
          if (cause instanceof ApiError && cause.status < 500) throw cause;
          consecutiveFailures += 1;
        }
      }
      setError(t("chat.streamDisconnected"));
    } catch (cause) {
      if (active.signal.aborted) return;
      setError(getErrorMessage(cause));
      if (cause instanceof ApiError && cause.status === 401) {
        setAccount(null);
        setAuthState("unauthenticated");
      }
    } finally {
      if (!active.signal.aborted) { setReconnecting(false); setLoading(false); }
    }
  }, [applyEvent, loadAccount]);

  const executionId = detail?.execution?.id;
  const running = isActive(detail?.execution);
  useEffect(() => {
    const run = detail?.execution;
    if (run?.id && isActive(run)) void followExecution(run);
  }, [executionId, running, followExecution]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setAuthError(""); setSigningIn(true);
    const fields = new FormData(event.currentTarget);
    try {
      await api<Account>("/auth/user/login", json("POST", { email: fields.get("email"), password: fields.get("password") }));
      const history = await loadAccount();
      const nextPrompt = pendingPrompt.trim();
      setLoginOpen(false);
      setPendingPrompt("");
      if (nextPrompt) {
        unsent.current = { text: nextPrompt, files: [] };
        displayChat(blankChat);
        initializedRef.current = true;
        setQueuedPrompt(nextPrompt);
        router.replace(localeHref("/"));
      } else {
        unsent.current = { text: "", files: [] };
        await startConversation(history);
      }
    } catch (cause) { setAuthError((cause as Error).message); }
    finally { setSigningIn(false); }
  }

  function openLanding() {
    savedDraftBeforeLanding.current = composerRef.current?.getDraft() ?? null;
    router.push(localeHref("/home"));
    window.scrollTo({ top: 0 });
  }

  function enterWorkspace() {
    router.push(chatPath(detail?.id ?? ""));
  }

  function handleLandingPrompt(prompt: string) {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    if (account) {
      ++navSequence.current;
      unsent.current = { text: trimmed, files: [] };
      displayChat(blankChat);
      setQueuedPrompt(trimmed);
      router.push(localeHref("/"));
    } else {
      setPendingPrompt(trimmed);
      setAuthError("");
      setLoginOpen(true);
    }
  }

  function newConversation() {
    setSheet(null); setPicker(false); setMobileTab("chat");
    if (detail?.id !== "") {
      ++navSequence.current;
      displayChat(blankChat);
    }
    if (pathname !== localeHref("/")) {
      router.push(localeHref("/"));
    }
  }

  async function openHistory(id: string) {
    if (detail?.id === "") Object.assign(unsent.current, { text: composerRef.current?.getDraft() ?? "", files: attachments });
    setSheet(null); setPicker(false); setMobileTab("chat");
    const targetPath = chatPath(id);
    if (pathname !== targetPath) {
      router.push(targetPath);
    } else if (activeDetailIdRef.current !== id) {
      await loadDetail(id);
    }
  }

  function conversationId() {
    if (detail?.id) return Promise.resolve(detail.id);
    const slot = unsent.current;
    slot.id ??= api<{ id: string }>("/conversations", { method: "POST" })
      .then(chat => chat.id).catch(cause => { delete slot.id; throw cause; });
    return slot.id;
  }

  async function upload(files: FileList | null) {
    if (!files || !detail || uploading || switching) return;
    const sequence = navSequence.current;
    const selected = Array.from(files).slice(0, 4 - attachments.length);
    const warnings: string[] = [];
    if (selected.length < files.length) warnings.push(t("chat.maxAttachmentsWarning"));
    const valid = selected.filter(file => {
      const isVideo = /\.(mp4|webm)$/i.test(file.name) || file.type.startsWith("video/");
      const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
      if (file.size === 0 || file.size > maxBytes) {
        warnings.push(t("chat.fileTooLarge", { name: file.name, mb: Math.round(maxBytes / 1_000_000) }));
        return false;
      }
      return true;
    });
    setError(warnings.join(" "));
    if (!valid.length) return;
    uploadController.current?.abort();
    const activeUpload = new AbortController();
    uploadController.current = activeUpload;
    const batch = valid.map(file => ({ key: crypto.randomUUID(), file }));
    setUploading(true);
    setPendingUploads(batch);
    try {
      const cid = await conversationId();
      if (activeUpload.signal.aborted || sequence !== navSequence.current) return;
      await Promise.allSettled(batch.map(async ({ key, file }) => {
        const form = new FormData();
        form.set("file", file);
        try {
          const item = await api<Attachment>(`/conversations/${cid}/attachments`, {
            method: "POST",
            body: form,
            signal: activeUpload.signal,
            timeoutMs: 120_000,
          });
          if (!activeUpload.signal.aborted && sequence === navSequence.current) {
            setAttachments(current => [...current, item]);
          }
        } catch (cause) {
          if (!activeUpload.signal.aborted && sequence === navSequence.current) {
            setError(`${file.name}：${getErrorMessage(cause)}`);
          }
        } finally {
          if (!activeUpload.signal.aborted && sequence === navSequence.current) {
            setPendingUploads(current => current.filter(item => item.key !== key));
          }
        }
      }));
    } catch (cause) {
      if (!activeUpload.signal.aborted && sequence === navSequence.current) {
        setError(getErrorMessage(cause));
      }
    } finally {
      if (sequence === navSequence.current) {
        setPendingUploads([]);
        setUploading(false);
      }
    }
  }

  async function attachMaterial(item: LibraryItem) {
    if (!detail || controlsBusy) throw new Error(t("chat.tryAgainLater"));
    if (attachments.length >= 4) throw new Error(t("chat.maxAttachmentsError"));
    setUploading(true);
    try {
      const attachment = await api<Attachment>(`/conversations/${await conversationId()}/materials/${item.id}`, { method: "POST" });
      setAttachments(current => current.some(existing => existing.id === attachment.id) ? current : [...current, attachment]);
      setError(""); setMobileTab("chat");
      router.push(chatPath(detail.id));
      requestAnimationFrame(() => focusComposer());
    } finally { setUploading(false); }
  }

  function toggleLibrary(open: boolean) {
    setSheet(null);
    if (open) {
      router.push(localeHref("/library"));
    } else {
      router.push(chatPath(detail?.id ?? ""));
      requestAnimationFrame(() => {
        const button = libraryOpener.current;
        if (button?.getClientRects().length) button.focus();
        else document.getElementById("mobile-library-opener")?.focus();
      });
    }
  }

  async function stopRun(run: Execution) {
    const sequence = navSequence.current;
    setStopping(true); setError("");
    try {
      const result = await api<Execution>(`/executions/${run.id}/stop`, { method: "POST" });
      if (sequence !== navSequence.current) return;
      if (result.status === "cancelled") {
        controller.current?.abort();
        setLoading(false); setReconnecting(false); setProgress(undefined);
        setDetail(current => current?.execution?.id === run.id ? { ...current, execution: result } : current);
      } else {
        // Completion may have won the race. Keep the answer rather than marking it stopped.
        const snapshot = await api<Detail>(`/conversations/${run.conversation_id}`);
        if (sequence === navSequence.current) setDetail(snapshot);
      }
      void loadAccount().catch(() => undefined);
    } catch (cause) {
      if (sequence === navSequence.current) setError((cause as Error).message);
    } finally { setStopping(false); }
  }

  function stopGeneration() {
    if (stopping) return;
    if (sending) { stopAfterSubmit.current = true; setStopping(true); }
    else if (detail?.execution && isActive(detail.execution)) void stopRun(detail.execution);
  }

  async function submit(action?: { kind: "retry" | "regenerate"; executionId: string }, submittedText?: string) {
    const text = submittedText ?? composerRef.current?.getDraft() ?? "";
    if (!detail || stopping || sending || switching || uploading || running || (!action && (!text.trim() || staleTarget))) return;
    stopAfterSubmit.current = false; setError(""); setSending(true);
    const content = {
      text,
      quote_execution_id: quote?.execution,
      attachment_ids: attachments.map(item => item.id),
      target,
      ...(selectedSkills.length > 0 ? { skill_ids: selectedSkills.map(item => item.id) } : {}),
    };
    const signature = JSON.stringify([detail.id, action ?? content]);
    const request_id = pendingRequest.current?.signature === signature ? pendingRequest.current.id : crypto.randomUUID();
    pendingRequest.current = { signature, id: request_id };
    try {
      const id = await conversationId();
      const payload: Turn = { request_id, ...content };
      const run = action
        ? await api<Execution>(`/executions/${action.executionId}/${action.kind === "regenerate" ? "regenerate?append=true" : "retry"}`, json("POST", { request_id }))
        : await api<Execution>(`/conversations/${id}/executions`, json("POST", payload));
      const snapshot = await api<Detail>(`/conversations/${id}`);
      if (!detail.id) unsent.current = { text: "", files: [] };
      activeDetailIdRef.current = id;
      saveConversationStorage(id);
      setSessions(current => [{ id, title: snapshot.title, pinned: snapshot.pinned }, ...current.filter(item => item.id !== id)]
        .sort((a, b) => Number(b.pinned) - Number(a.pinned)));
      setDetail(snapshot);
      const nextChatPath = chatPath(id);
      if (pathname !== nextChatPath) router.replace(nextChatPath);
      if (!action) { setQuote(undefined); composerRef.current?.setDraft(""); setAttachments([]); setTarget(undefined); setTargetLabel(""); }
      pendingRequest.current = null;
      if (stopAfterSubmit.current && isActive(run)) await stopRun(run);
      if (!isActive(snapshot.execution) && run.id === snapshot.execution?.id) {
        void loadAccount().catch(() => undefined);
      }
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally { stopAfterSubmit.current = false; setStopping(false); setSending(false); }
  }

  function focusComposer() { composerRef.current?.focus(); }
  function selectTarget(next: Target, label: string, { text, stayInWorkspace }: { text?: string; stayInWorkspace?: boolean } = {}) {
    setQuote(undefined); setTarget(next); setTargetLabel(label);
    if (text) composerRef.current?.setDraft(current => current.trim() ? current : text);
    if (!stayInWorkspace) { setMobileTab("chat"); focusComposer(); }
  }
  function focusWorkspace() { requestAnimationFrame(() => document.getElementById("workspace-title")?.focus({ preventScroll: true })); }
  function selectArtifact(id: string, fromTab = false) {
    setActiveArtifact(id); setPreview(undefined);
    if (!fromTab) focusWorkspace();
  }
  function openArtifact(artifact: Artifact, opener: HTMLElement) {
    workspaceOpener.current = opener;
    setActiveArtifact(artifact.id);
    setPreview(detail?.artifacts.find(item => item.id === artifact.id)?.version === artifact.version ? undefined : artifact);
    setShowWorkspace(true); setMobileTab("work");
    focusWorkspace();
  }
  const selectedArtifact = detail?.artifacts.find(item => item.id === activeArtifact) ?? detail?.artifacts.at(-1);
  const visibleArtifact = preview ?? selectedArtifact;
  const empty = Boolean(detail && detail.messages.length === 0 && !isActive(detail.execution));
  const run = detail?.execution;
  const steps = progress && progress.id === executionId ? progress.steps : [];
  const failed = run?.status === "failed" || run?.status === "interrupted";
  const staleTarget = !!target && detail?.artifacts.find(item => item.id === target.artifact_id)?.version !== target.version;
  const controlsBusy = switching || uploading || sending || stopping || editing;

  async function deleteConversation() {
    if (!remove || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      await api(`/conversations/${remove.id}`, { method: "DELETE" });
      setSessions(current => current.filter(item => item.id !== remove.id));
      if (remove.id === detail?.id) newConversation();
      setRemove(null);
    } catch (cause) { setDeleteError((cause as Error).message); }
    finally { setDeleting(false); }
  }

  async function editConversation(item: HistoryEntry, change: { title: string } | { pinned: boolean }) {
    setEditing(true); setEditError("");
    try {
      const updated = await api<HistoryEntry>(`/conversations/${item.id}`, json("PATCH", change));
      setDetail(current => current?.id === item.id ? { ...current, ...updated } : current);
      setSessions(current => current.map(entry => entry.id === item.id ? updated : entry)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned)));
      if ("title" in change) setRename(null);
      else setSessions(await api<HistoryEntry[]>("/conversations"));
    } catch (cause) { setEditError((cause as Error).message); }
    finally { setEditing(false); }
  }
  function returnToAction(event: Event) {
    if (actionOpener.current?.isConnected) { event.preventDefault(); actionOpener.current.focus(); }
  }
  const conversationButtons = <>{editError && !rename && <Alert className="error">{editError}</Alert>}
    {sessions.map(item => <HistoryRow key={item.id} item={item} current={!library && item.id === detail?.id} busy={controlsBusy}
      running={item.id === detail?.id && running} onOpen={() => void openHistory(item.id).catch(cause => setError(getErrorMessage(cause)))}
      onPin={() => void editConversation(item, { pinned: !item.pinned })}
      onRename={button => { actionOpener.current = button; setNewTitle(item.title); setEditError(""); setRename(item); }}
      onDelete={button => { actionOpener.current = button; setDeleteError(""); setRemove(item); }} />)}</>;
  async function logout() {
    try {
      await api("/auth/user/logout", { method: "POST" });
      controller.current?.abort(); uploadController.current?.abort();
      clearStudioCache(capabilities);
      initializedRef.current = false;
      activeDetailIdRef.current = null;
      setAccount(null); setAuthState("unauthenticated"); setLoginOpen(false); setPendingPrompt("");
      setDetail(null); setSheet(null); setPicker(false);
      router.replace(localeHref("/"));
    } catch (cause) { setError(getErrorMessage(cause)); }
  }

  useEffect(() => { setLoginReady(true); }, []);

  useEffect(() => {
    if (!account || showLanding || !detail) return;
    if (queuedPrompt) {
      const prompt = queuedPrompt;
      setQueuedPrompt("");
      savedDraftBeforeLanding.current = null;
      composerRef.current?.setDraft(prompt);
      composerRef.current?.focus();
      return;
    }
    if (savedDraftBeforeLanding.current !== null) {
      const draft = savedDraftBeforeLanding.current;
      savedDraftBeforeLanding.current = null;
      composerRef.current?.setDraft(draft);
    }
  }, [account, showLanding, detail, queuedPrompt]);

  if (authState === "loading") return <AuthLoadingScreen />;

  if (!account || showLanding) {
    return (
      <>
        <LandingPage
          account={account}
          onOpenLogin={() => { setPendingPrompt(""); setAuthError(""); setLoginOpen(true); }}
          onEnterWorkspace={enterWorkspace}
          onSubmitPrompt={handleLandingPrompt}
        />
        {!account && (
          <AuthDialog
            open={loginOpen}
            onOpenChange={open => {
              setLoginOpen(open);
              if (!open) setAuthError("");
            }}
            pendingPrompt={pendingPrompt}
            authError={authError}
            loginReady={loginReady}
            signingIn={signingIn}
            onLogin={login}
          />
        )}
      </>
    );
  }

  return <main className={`app-shell ${!library && showWorkspace ? "has-workspace" : ""} ${library ? "view-library" : ""} mobile-${mobileTab}`}>
    <aside className="history-rail" aria-label={t("chat.navAria")}>
      <Button
        type="button"
        variant="custom"
        className="brand-button"
        tooltip={t("chat.backLanding")}
        aria-label={t("chat.brandBackLandingAria")}
        onClick={openLanding}
      >
        <Brand />
      </Button>
      <Button variant="outline" className="new-chat" disabled={controlsBusy} onClick={() => void newConversation()}><Plus size={18} /> {t("chat.newChat")}</Button>
      {libraryEnabled && (
        <Button ref={libraryOpener} className="library-nav" aria-current={library ? "page" : undefined} onClick={() => toggleLibrary(!library)}><FolderOpen size={17} /> {t("chat.library")}</Button>
      )}
      {ragEnabled && (
        <Button className="library-nav" onClick={() => setKnowledgeOpen(true)}><BookOpen size={17} /> {t("chat.knowledge")}</Button>
      )}
      {skillsEnabled && (
        <Button className="library-nav" onClick={() => setSkillsOpen(true)}>
          <Sparkles size={17} /> {t("chat.skills")}{selectedSkills.length > 0 ? ` (${selectedSkills.length})` : ""}
        </Button>
      )}
      {memoryEnabled && (
        <Button className="library-nav" onClick={() => setMemoryOpen(true)}>
          <Brain size={17} /> {t("chat.memory")}
        </Button>
      )}
      <h2 className="history-heading">{t("chat.recentChats")}</h2>
      <nav className="history-list" aria-label={t("chat.recentChats")}>{conversationButtons}</nav>
    </aside>
    {libraryEnabled && library && <Library busy={controlsBusy} cacheScope={account.id} onBack={() => toggleLibrary(false)} onConversation={openHistory} onAttach={attachMaterial} />}
    {ragEnabled && <KnowledgeDialog open={knowledgeOpen} onOpenChange={setKnowledgeOpen} />}
    {skillsEnabled && (
      <SkillsDialog
        open={skillsOpen}
        onOpenChange={setSkillsOpen}
        selectedIds={selectedSkills.map(s => s.id)}
        onToggleSelect={skill => setSelectedSkills(cur => cur.some(s => s.id === skill.id) ? cur.filter(s => s.id !== skill.id) : [...cur, skill].slice(0, 5))}
      />
    )}
    {memoryEnabled && <MemoryDialog open={memoryOpen} onOpenChange={setMemoryOpen} />}
    <section className={`chat-panel${empty && !error && !sending ? " is-empty" : ""}`}>
      <header className="topbar">
        <Button className="mobile-history-toggle" tooltip={t("chat.backLanding")} aria-label={t("chat.backLanding")} onClick={openLanding}>
          <Image src={brandMark} alt="" width={22} height={22} />
        </Button>
        <Button className="mobile-history-toggle" tooltip={t("chat.recentChats")} aria-label={t("chat.recentChats")} onClick={event => openSheet("history", event.currentTarget)}><Menu size={19} /></Button>
        {libraryEnabled && (
          <Button id="mobile-library-opener" className="mobile-history-toggle" tooltip={t("chat.library")} aria-label={t("chat.library")} onClick={() => toggleLibrary(true)}><FolderOpen size={18} /></Button>
        )}
        <div className="topbar-path">
          <span className="topbar-root"><LayoutGrid size={16} aria-hidden="true" /> {t("chat.studioRoot")}</span>
          <ChevronRight className="topbar-divider" size={14} aria-hidden="true" />
          <span className="topbar-title" title={detail?.id ? detail.title : t("chat.newChat")}>{detail?.id ? detail.title : t("chat.newChat")}</span>
        </div>
        <div className="topbar-actions">
          {selectedArtifact && <Button variant="outline" className="work-toggle"
            onClick={event => openArtifact(selectedArtifact, event.currentTarget)}><PanelRightOpen size={16} /> {t("chat.artifacts")}<span className="artifact-count" aria-hidden="true">{detail?.artifacts.length}</span></Button>}
          <AccountMenu
            account={account}
            points={points}
            onRefreshPoints={refreshPoints}
            onOpenPlans={opener => openSheet("points", opener)}
            onOpenLedger={opener => openSheet("ledger", opener)}
            onOpenAbout={opener => openSheet("about", opener)}
            onLogout={() => void logout()}
          />
        </div>
      </header>
      <div className="conversation-scroll" ref={chatScroll} hidden={empty && !error && !sending}><div className="conversation-content">
        <MessageList
          messages={detail?.messages ?? []}
          executionId={executionId}
          run={run}
          steps={steps}
          streamingContent={streaming && streaming.id === executionId ? streaming.content : ""}
          streamingReasoning={streaming && streaming.id === executionId ? streaming.reasoning : ""}
          todoList={todoList}
          interactiveCards={interactiveCards}
          resolvedInputs={resolvedInputs}
          loading={loading}
          sending={sending}
          running={running}
          reconnecting={reconnecting}
          failed={failed}
          error={error}
          controlsBusy={controlsBusy}
          onOpenArtifact={openArtifact}
          onEditMessage={content => {
            composerRef.current?.setDraft(content); setQuote(undefined); setTarget(undefined); setTargetLabel(""); focusComposer();
          }}
          onRegenerate={id => void submit({ kind: "regenerate", executionId: id })}
          onQuote={(id, previewText) => {
            setTarget(undefined); setTargetLabel(""); setQuote({ execution: id, preview: previewText }); focusComposer();
          }}
          onRetry={id => void submit({ kind: "retry", executionId: id })}
          onReconnect={activeRun => void followExecution(activeRun)}
          onSendFollowup={prompt => void submit(undefined, prompt)}
        />
        {pendingApproval && (
          <ApprovalCard
            approval={pendingApproval}
            onResolved={() => {
              setPendingApproval(null);
            }}
          />
        )}
      </div></div>
      <footer className="composer-area">
        {empty && !error && !sending && <div className="welcome">
          <h1>{t("chat.emptyTitle")}</h1><p>{t("chat.emptySubtitle")}</p>
        </div>}
        {quote && <div className="target-chip quote-chip"><Quote size={15} aria-hidden="true" /><span>{t("chat.quotePrefix", { preview: quote.preview })}</span>
          <Button variant="custom" aria-label={t("chat.clearQuote")} tooltip={t("chat.clearQuote")} onClick={() => { setQuote(undefined); focusComposer(); }}><X size={15} /></Button>
        </div>}
        {target && (
          <div className="target-chip">
            {target.field === "image" && target.item_id && (
              <button
                type="button"
                aria-label={t("chat.previewTargetImage", { label: targetLabel })}
                title={t("chat.clickToZoom")}
                onClick={() => setPreviewLightbox({
                  images: [{
                    id: target.item_id!,
                    src: `/api/assets/${target.item_id}`,
                    label: targetLabel,
                    downloadUrl: `/api/assets/${target.item_id}?download=true`,
                  }],
                  index: 0,
                })}
                className="shrink-0 overflow-hidden rounded-md border border-line bg-surface cursor-zoom-in transition-transform hover:scale-105"
              >
                <img
                  src={`/api/assets/${target.item_id}?thumbnail=true`}
                  alt={targetLabel}
                  className="block h-10 w-8 object-cover"
                />
              </button>
            )}
            <span>{target.field === "angle" ? t("chat.targetAngle") : t("chat.targetEditing")}: {targetLabel}{staleTarget && t("chat.staleTargetNotice")}</span>
            <Button variant="custom" tooltip={t("chat.clearTarget")} aria-label={t("chat.clearTarget")} onClick={() => { setTarget(undefined); setTargetLabel(""); }}><X size={15} /></Button>
          </div>
        )}
        {previewLightbox && (
          <ImageLightbox
            images={previewLightbox.images}
            index={previewLightbox.index}
            onIndexChange={nextIndex => setPreviewLightbox(cur => cur ? { ...cur, index: nextIndex } : null)}
            onClose={() => setPreviewLightbox(null)}
          />
        )}
        {skillsEnabled && selectedSkills.length > 0 && (
          <div className="mx-auto mb-2 flex w-full max-w-[var(--content-width)] flex-wrap gap-1.5">
            {selectedSkills.map(skill => (
              <span key={skill.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-elevated px-2.5 py-0.5 text-xs text-ink">
                <Sparkles size={12} aria-hidden="true" className="text-accent-ink" />
                {skill.name}
                <button
                  type="button"
                  aria-label={t("chat.removeSkillAria", { name: skill.name })}
                  className="ml-0.5 text-muted hover:text-ink"
                  onClick={() => setSelectedSkills(cur => cur.filter(s => s.id !== skill.id))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-attachment-slot">
          <ChatAttachments files={attachments} pending={pendingUploads} onRemove={id => setAttachments(current => current.filter(item => item.id !== id))} />
        </div>
        <Composer
          ref={composerRef}
          ready={Boolean(detail)}
          empty={empty}
          target={target}
          staleTarget={staleTarget}
          controlsBusy={controlsBusy}
          uploading={uploading}
          sending={sending}
          running={running}
          stopping={stopping}
          switching={switching}
          attachmentsCount={attachments.length}
          price={points?.price ?? 0}
          pickerOpener={pickerOpener}
          onUpload={files => void upload(files)}
          onOpenPicker={() => setPicker(true)}
          onStop={stopGeneration}
          onSubmit={text => void submit(undefined, text)}
        />
        {empty && !error && !sending && <section className="starter-section" aria-labelledby="starter-title">
          <h2 id="starter-title">{t("chat.starterTitle")}</h2>
          <div className="starter-actions">{landingContent[locale].starterShortcuts.map(({ kind, label, description, text }) => {
            const { Icon, art } = STARTER_META[kind];
            return <Button variant="custom" className="starter-card" type="button" key={kind} aria-label={label} onClick={() => { composerRef.current?.setDraft(text); focusComposer(); }}>
              <span className="starter-art">
                <Image src={art} alt="" fill sizes="(max-width: 500px) 70px, (max-width: 833px) 31vw, 252px" placeholder="blur" />
              </span>
              <span className="starter-copy"><strong><Icon size={15} aria-hidden="true" /> {label}</strong><small>{description}</small></span>
              <ArrowRight className="starter-arrow" size={16} aria-hidden="true" />
            </Button>;
          })}</div>
        </section>}
      </footer>
    </section>
    {!library && showWorkspace && visibleArtifact && detail && <Workspace artifacts={detail.artifacts} current={visibleArtifact} historical={preview !== undefined} target={target} onArtifact={selectArtifact} onTarget={selectTarget} onClose={() => { setShowWorkspace(false); setMobileTab("chat"); requestAnimationFrame(() => workspaceOpener.current?.focus()); }} onUpdated={updated => {
      setDetail(current => current?.id === detail.id ? { ...current, artifacts: current.artifacts.map(item => item.id === updated.id ? updated : item) } : current);
    }} />}
    {picker && <MaterialPicker onAttach={attachMaterial} onClose={added => { setPicker(false); if (!added) requestAnimationFrame(() => restoreFocusWithoutTooltip(pickerOpener.current)); }} />}
    <AccountDialogs
      account={account}
      points={points}
      sheet={sheet}
      ledgerFromPlans={ledgerFromPlans}
      controlsBusy={controlsBusy}
      conversationButtons={conversationButtons}
      sheetOpener={sheetOpener}
      sheetTitle={sheetTitle}
      ledgerOpener={ledgerOpener}
      onCloseSheet={() => { setSheet(null); setLedgerFromPlans(false); }}
      onSwitchLedger={switchLedger}
      onNewConversation={() => void newConversation()}
      ragEnabled={ragEnabled}
      skillsEnabled={skillsEnabled}
      memoryEnabled={memoryEnabled}
      selectedSkillCount={selectedSkills.length}
      onOpenKnowledge={() => { setSheet(null); setKnowledgeOpen(true); }}
      onOpenSkills={() => { setSheet(null); setSkillsOpen(true); }}
      onOpenMemory={() => { setSheet(null); setMemoryOpen(true); }}
      rename={rename}
      newTitle={newTitle}
      editError={editError}
      editing={editing}
      onNewTitleChange={setNewTitle}
      onCloseRename={() => { setRename(null); setEditError(""); }}
      onSubmitRename={() => { if (rename && newTitle.trim() && !editing) void editConversation(rename, { title: newTitle.trim() }); }}
      remove={remove}
      deleting={deleting}
      deleteError={deleteError}
      onCloseRemove={() => setRemove(null)}
      onConfirmDelete={() => void deleteConversation()}
      onReturnToAction={returnToAction}
    />
  </main>;
}
