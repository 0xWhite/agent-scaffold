"use client";

import type { CitationItem, FollowupSuggestion, InteractiveUiPayload, ProcessStepSummary, ResolvedUserInput, TodoListPayload } from "@zomeli/api";
import DOMPurify from "dompurify";
import { ArrowUpRight, BookOpen, Brain, Check, CheckCircle2, ChevronDown, Circle, ImageIcon, LayoutTemplate, ListChecks, Loader2, MessageSquareText, Plug, Search, Sparkles, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "./locale";

export function ResolvedInputCard({ item }: { item: ResolvedUserInput }) {
  const { t } = useI18n();
  const skipped = item.status === "rejected" || (item.selected.length === 0 && !item.custom_text?.trim());
  return (
    <section
      className="my-2 rounded-xl border border-line bg-elevated/55 px-3.5 py-2.5 text-xs"
      aria-label={t("cards.resolvedAria")}
    >
      <div className="flex items-start gap-2 text-ink">
        <MessageSquareText size={14} className="mt-0.5 text-muted shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1.5">
          {item.question && <p className="font-medium leading-snug text-ink">{item.question}</p>}
          {skipped ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-muted">
              {t("cards.skipped")}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {item.selected.map(opt => (
                <span
                  key={opt}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-600/10 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-400"
                >
                  <Check size={12} aria-hidden="true" />
                  {opt}
                </span>
              ))}
              {item.custom_text?.trim() && (
                <span className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 text-ink">
                  {t("cards.customNote", { text: item.custom_text.trim() })}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function formatElapsed(ms?: number) {
  if (!ms || ms <= 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function StepCategoryIcon({ category }: { category?: string }) {
  const cls = "mt-0.5 shrink-0 text-muted";
  switch (category) {
    case "search": return <Search size={12} className={cls} aria-hidden="true" />;
    case "knowledge": return <BookOpen size={12} className={cls} aria-hidden="true" />;
    case "memory": return <Brain size={12} className={cls} aria-hidden="true" />;
    case "skill": return <Sparkles size={12} className={cls} aria-hidden="true" />;
    case "mcp": return <Plug size={12} className={cls} aria-hidden="true" />;
    case "media": return <ImageIcon size={12} className={cls} aria-hidden="true" />;
    case "interactive": return <MessageSquareText size={12} className={cls} aria-hidden="true" />;
    case "tool": return <Wrench size={12} className={cls} aria-hidden="true" />;
    default: return <Check size={12} className="mt-0.5 text-emerald-600 shrink-0" aria-hidden="true" />;
  }
}

export function ProcessStepsSummary({ steps }: { steps: ProcessStepSummary[] }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!steps.length) return null;
  const totalMs = steps.reduce((acc, s) => acc + (s.elapsed_ms ?? 0), 0);
  return (
    <section className="my-1.5 rounded-xl border border-line/80 bg-elevated/40 text-xs" aria-label={t("cards.processAria")}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-muted hover:text-ink transition-colors cursor-pointer"
        aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}
      >
        <span className="flex items-center gap-1.5">
          <CheckCircle2 size={13} className="text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{t("cards.processSummary", { count: steps.length, elapsed: totalMs > 0 ? ` · ${formatElapsed(totalMs)}` : "" })}</span>
        </span>
        <ChevronDown size={13} className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <ol className="border-t border-line/60 px-3 py-2 space-y-1.5 text-muted">
          {steps.map(step => (
            <li key={step.id} className="flex items-start justify-between gap-2">
              <span className="flex items-start gap-1.5 min-w-0">
                <StepCategoryIcon category={step.category} />
                <span className="break-words">{step.label}</span>
              </span>
              {step.elapsed_ms ? (
                <span className="shrink-0 font-mono text-[11px] text-muted/80">{formatElapsed(step.elapsed_ms)}</span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function TodoListCard({ todo, completed = false }: { todo: TodoListPayload; completed?: boolean }) {
  const { t } = useI18n();
  const doneCount = todo.items.filter(item => item.status === "completed").length;
  const allDone = todo.items.length > 0 && doneCount === todo.items.length;
  const [expanded, setExpanded] = useState(false);

  const list = (
    <ul className="flex flex-col gap-1.5">
      {todo.items.map(item => (
        <li key={item.id} className="flex items-center gap-2 text-xs">
          {item.status === "completed" ? (
            <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
          ) : item.status === "in_progress" ? (
            <Loader2 size={14} className="text-ink animate-spin shrink-0" />
          ) : (
            <Circle size={14} className="text-muted shrink-0" />
          )}
          <span className={item.status === "completed" ? "line-through text-muted" : "text-ink"}>{item.text}</span>
        </li>
      ))}
    </ul>
  );

  if (completed) {
    return (
      <section className="my-2 rounded-xl border border-line bg-elevated/50 text-xs" aria-label={todo.title}>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-muted hover:text-ink transition-colors cursor-pointer"
          aria-expanded={expanded}
          onClick={() => setExpanded(open => !open)}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {allDone ? (
              <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
            ) : (
              <ListChecks size={14} className="shrink-0" />
            )}
            <span className="truncate font-medium text-ink">{todo.title}</span>
            <span className="shrink-0 text-muted">{t("cards.todoCompleted", { done: doneCount, total: todo.items.length })}</span>
          </span>
          <ChevronDown size={14} className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
        {expanded && <div className="border-t border-line/60 px-3 py-2.5">{list}</div>}
      </section>
    );
  }

  return (
    <section className="my-2.5 rounded-2xl border border-line bg-elevated/60 p-3.5 text-sm" aria-label={todo.title}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2 font-medium text-ink">
          <ListChecks size={16} className="text-muted shrink-0" />
          <span>{todo.title}</span>
        </div>
        <span className="text-xs text-muted">{doneCount} / {todo.items.length}</span>
      </div>
      {list}
    </section>
  );
}

export function InteractiveHtmlCard({ card }: { card: InteractiveUiPayload }) {
  const safeHtml = useMemo(() => {
    if (typeof window === "undefined") return "";
    return DOMPurify.sanitize(card.html, {
      FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "style", "link", "meta"],
      FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur"],
    });
  }, [card.html]);

  return (
    <section className="my-3 rounded-2xl border border-line bg-surface p-4 text-sm text-ink" aria-label={card.title}>
      <div className="flex items-center gap-2 font-medium mb-2.5">
        <LayoutTemplate size={16} className="text-muted shrink-0" />
        <span>{card.title}</span>
      </div>
      <div
        className="overflow-x-auto text-xs leading-relaxed [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-line [&_th]:bg-elevated [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_td]:border [&_td]:border-line [&_td]:px-2.5 [&_td]:py-1.5"
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    </section>
  );
}

export function CitationsBar({ citations }: { citations: CitationItem[] }) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!citations.length) return null;
  const active = citations.find(c => c.id === selectedId) ?? null;
  return (
    <section className="my-2 text-xs" aria-label={t("cards.citationsAria")}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-muted">
          <BookOpen size={12} aria-hidden="true" />{t("cards.citationsTitle")}
        </span>
        {citations.map((item, idx) => {
          const isOpen = item.id === selectedId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedId(isOpen ? null : item.id)}
              className={`inline-flex max-w-[200px] items-center gap-1 rounded-full border px-2 py-0.5 transition-colors cursor-pointer ${
                isOpen
                  ? "border-ink/40 bg-elevated text-ink"
                  : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink"
              }`}
              title={item.title}
            >
              <span className="font-mono text-[10px] opacity-75">[{idx + 1}]</span>
              <span className="truncate">{item.title}</span>
            </button>
          );
        })}
      </div>
      {active && (
        <div className="mt-1.5 rounded-xl border border-line bg-elevated/60 p-3 text-xs text-ink">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="font-medium truncate">{active.title}</span>
            <span className="shrink-0 text-[11px] text-muted">{active.source || t("cards.referenceFallback")}</span>
          </div>
          {active.excerpt && <p className="text-muted leading-relaxed whitespace-pre-wrap">{active.excerpt}</p>}
          {active.url && (
            <a
              href={active.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex items-center gap-0.5 text-ink underline underline-offset-2"
            >
              {t("cards.viewOriginal")} <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          )}
        </div>
      )}
    </section>
  );
}

export function FollowupChips({
  items,
  disabled,
  onSelect,
}: {
  items: FollowupSuggestion[];
  disabled?: boolean;
  onSelect: (prompt: string) => void;
}) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={t("cards.followupsAria")}>
      {items.map(item => (
        <button
          key={item.label}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(item.prompt)}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink transition-colors hover:border-line-strong hover:bg-elevated disabled:opacity-50 cursor-pointer"
        >
          <Sparkles size={12} className="text-muted shrink-0" aria-hidden="true" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
