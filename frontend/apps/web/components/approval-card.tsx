"use client";

import { api, getErrorMessage, json, type ExecutionApproval } from "@zomeli/api";
import { Check, Coins, HelpCircle, ImageIcon, Images, ShieldAlert, Video, X } from "lucide-react";
import { useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Alert } from "./ui/feedback";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

function AskUserInputCard({
  approval,
  onResolved,
}: {
  approval: ExecutionApproval;
  onResolved: (decision: "approve" | "reject") => void;
}) {
  const { t } = useI18n();
  const args = (approval.arguments ?? {}) as {
    question?: string;
    options?: string[];
    allow_custom?: boolean;
    multi_select?: boolean;
  };
  const question = typeof args.question === "string" ? args.question : t("approval.defaultQuestion");
  const options = Array.isArray(args.options) ? args.options.filter((v): v is string => typeof v === "string") : [];
  const allowCustom = args.allow_custom !== false;
  const multiSelect = Boolean(args.multi_select);

  const [selected, setSelected] = useState<string[]>([]);
  const [customText, setCustomText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggleOption(option: string) {
    setSelected(cur => {
      if (multiSelect) {
        return cur.includes(option) ? cur.filter(item => item !== option) : [...cur, option];
      }
      return cur.includes(option) ? [] : [option];
    });
  }

  async function submitChoice(decision: "approve" | "reject") {
    if (decision === "approve" && selected.length === 0 && !customText.trim()) {
      setError(t("approval.selectOrInputError"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api<ExecutionApproval>(
        `/executions/${approval.execution_id}/approvals/${approval.id}/resolve`,
        json("POST", {
          decision,
          ...(decision === "approve"
            ? {
                arguments: {
                  ...args,
                  selected,
                  custom_text: customText.trim(),
                },
              }
            : { note: t("approval.userSkipped") }),
        }),
      );
      onResolved(decision);
    } catch (cause) {
      setError(getErrorMessage(cause, t("approval.submitSelectFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="my-3 rounded-2xl border border-line-strong bg-surface p-4 text-sm text-ink"
      onSubmit={event => {
        event.preventDefault();
        if (!busy) void submitChoice("approve");
      }}
    >
      <div className="flex items-center gap-2 font-medium mb-2.5">
        <HelpCircle size={17} className="text-muted shrink-0" />
        <span>{question}</span>
        {multiSelect && <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-muted">{t("approval.multiSelect")}</span>}
      </div>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {options.map(option => {
            const active = selected.includes(option);
            return (
              <button
                key={option}
                type="button"
                disabled={busy}
                onClick={() => toggleOption(option)}
                className={`rounded-xl border px-3 py-1.5 text-xs transition-colors cursor-pointer ${active ? "border-line-strong bg-primary text-on-primary font-medium" : "border-line bg-elevated/40 text-ink hover:border-line-strong"}`}
              >
                {option}
              </button>
            );
          })}
        </div>
      )}
      {allowCustom && (
        <div className="mb-3">
          <Input
            value={customText}
            onChange={e => setCustomText(e.target.value)}
            disabled={busy}
            maxLength={500}
            placeholder={t("approval.customPlaceholder")}
          />
        </div>
      )}
      {error && <div className="mb-2"><Alert>{error}</Alert></div>}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          <Check size={15} /> {busy ? t("approval.submitting") : t("approval.confirmContinue")}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void submitChoice("reject")}>
          <X size={15} /> {t("approval.skip")}
        </Button>
      </div>
    </form>
  );
}

const RATIOS = ["3:4", "9:16", "1:1", "4:3", "16:9"] as const;
const SLIDE_MARKER_RE = /(?:^|[\n。！？!?；;]\s*)((?:候选|方案|版本|分镜|镜头|步骤|图|第)\s*[一二三四五1-5]\s*(?:张|页|图|步|个)?|封面|总结|结尾|对比总结|细节特写|使用场景|(?:Slide|Step|Option|Cover)\s*[1-5]?)\s*[：:]\s*/gi;

type SlideDraft = { label: string; prompt: string };
type ClipDraft = { label: string; prompt: string; video_seconds: number };

function splitPromptSlides(
  text: string,
  maxCount: number,
  defaultLabels: readonly string[],
  fallbackLabel: (index: number) => string,
): { style: string; slides: SlideDraft[] } {
  if (!text) return { style: "", slides: [] };
  const matches = Array.from(text.matchAll(SLIDE_MARKER_RE));
  if (matches.length < 2) return { style: "", slides: [] };
  const firstIndex = matches[0].index ?? 0;
  const style = text.slice(0, firstIndex).replace(/^[\s。；;]+|[\s。；;]+$/g, "");
  const slides: SlideDraft[] = [];
  for (let i = 0; i < Math.min(matches.length, maxCount); i++) {
    const cur = matches[i];
    const start = (cur.index ?? 0) + cur[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    const body = text.slice(start, end).trim();
    if (!body) continue;
    slides.push({
      label: (cur[1] || "").replace(/\s+/g, "").slice(0, 24) || (defaultLabels[i] ?? fallbackLabel(i + 1)),
      prompt: body.slice(0, 1500),
    });
  }
  return { style: style.slice(0, 1000), slides };
}

function MediaConfirmCard({
  approval,
  onResolved,
}: {
  approval: ExecutionApproval;
  onResolved: (decision: "approve" | "reject") => void;
}) {
  const { t } = useI18n();
  const defaultSlideLabels = [
    t("approval.defaultSlideCover"),
    t("approval.defaultSlideStep1"),
    t("approval.defaultSlideStep2"),
    t("approval.defaultSlideStep3"),
    t("approval.defaultSlideSummary"),
  ];
  const raw = (approval.arguments ?? {}) as Record<string, unknown>;
  const isVideo = approval.tool_name === "generate_video";
  const isCovers = approval.tool_name === "generate_covers";
  const basePoints = typeof raw._estimated_points === "number" ? raw._estimated_points : 0;

  const initialCount = Math.max(1, Math.min(5, Number(raw.count ?? (isCovers ? 3 : 1)) || (isCovers ? 3 : 1)));
  const initialPrompt = typeof raw.prompt === "string" ? raw.prompt : "";
  const initialRatio = typeof raw.media_ratio === "string" ? raw.media_ratio : isVideo ? "9:16" : "3:4";
  const initialMode = raw.mode === "candidates" ? "candidates" : "series";
  const parsedFallback = isCovers && (!Array.isArray(raw.slides) || raw.slides.length === 0)
    ? splitPromptSlides(initialPrompt, initialCount, defaultSlideLabels, n => t("approval.slidePageN", { n }))
    : { style: "", slides: [] };
  const initialStyle = (typeof raw.style_guide === "string" && raw.style_guide.trim())
    ? raw.style_guide
    : parsedFallback.style;
  const initialSeconds = Math.max(4, Math.min(15, Number(raw.video_seconds ?? 5) || 5));

  const initialClips: ClipDraft[] = Array.isArray(raw.clips)
    ? raw.clips
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map((c, idx) => ({
          label: typeof c.label === "string" && c.label.trim() ? c.label.trim() : t("approval.videoClipN", { n: idx + 1 }),
          prompt: typeof c.prompt === "string" ? c.prompt : initialPrompt,
          video_seconds: Math.max(4, Math.min(15, Number(c.video_seconds ?? initialSeconds) || initialSeconds)),
        }))
    : [];

  const initialSlides: SlideDraft[] = (() => {
    const fromArgs = Array.isArray(raw.slides)
      ? raw.slides
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
          .map((s, idx) => ({
            label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : (defaultSlideLabels[idx] ?? t("approval.slidePageN", { n: idx + 1 })),
            prompt: typeof s.prompt === "string" ? s.prompt : "",
          }))
      : [];
    const baseSlides = fromArgs.length > 0 ? fromArgs : parsedFallback.slides;
    if (baseSlides.length >= initialCount) return baseSlides.slice(0, initialCount);
    const filled = [...baseSlides];
    while (filled.length < initialCount) {
      const idx = filled.length;
      filled.push({
        label: defaultSlideLabels[idx] ?? t("approval.slidePageN", { n: idx + 1 }),
        prompt: idx === 0 && baseSlides.length === 0 ? initialPrompt : "",
      });
    }
    return filled;
  })();

  const [count, setCount] = useState(initialCount);
  const [mode, setMode] = useState<"series" | "candidates">(initialMode);
  const [ratio, setRatio] = useState(initialRatio);
  const [styleGuide, setStyleGuide] = useState(initialStyle);
  const [prompt, setPrompt] = useState(initialClips[0]?.prompt || initialPrompt);
  const [seconds, setSeconds] = useState(initialClips[0]?.video_seconds || initialSeconds);
  const [slides, setSlides] = useState<SlideDraft[]>(initialSlides);
  const [clips, setClips] = useState<ClipDraft[]>(initialClips);
  const [selectedClipIndex, setSelectedClipIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function updateCount(nextCount: number) {
    setCount(nextCount);
    if (isCovers) {
      setSlides(cur => {
        if (cur.length >= nextCount) return cur.slice(0, nextCount);
        const copy = [...cur];
        while (copy.length < nextCount) {
          const idx = copy.length;
          copy.push({
            label: defaultSlideLabels[idx] ?? t("approval.slidePageN", { n: idx + 1 }),
            prompt: "",
          });
        }
        return copy;
      });
    }
  }

  function selectClip(idx: number) {
    setSelectedClipIndex(idx);
    const clip = clips[idx];
    if (clip) {
      setPrompt(clip.prompt);
      setSeconds(clip.video_seconds);
    }
  }

  async function submitDecision(decision: "approve" | "reject") {
    setError("");
    let approvedArgs: Record<string, unknown> | undefined;
    const preservedTitle = typeof raw.title === "string" && raw.title.trim() ? { title: raw.title.trim() } : {};
    if (decision === "approve") {
      if (isVideo) {
        if (!prompt.trim()) {
          setError(t("approval.enterVideoPrompt"));
          return;
        }
        const nextClips = clips.map((c, idx) =>
          idx === selectedClipIndex ? { ...c, prompt: prompt.trim(), video_seconds: seconds } : c,
        );
        approvedArgs = {
          ...preservedTitle,
          prompt: prompt.trim(),
          media_ratio: ratio,
          media_reference: raw.media_reference ?? null,
          video_seconds: seconds,
          clips: nextClips,
          selected_clip_index: selectedClipIndex,
        };
      } else if (isCovers) {
        const activeSlides = slides.slice(0, count).map((s, idx) => ({
          label: s.label.trim() || defaultSlideLabels[idx] || t("approval.slidePageN", { n: idx + 1 }),
          prompt: s.prompt.trim(),
        }));
        if (mode === "series") {
          const emptyIndex = activeSlides.findIndex(s => !s.prompt);
          if (emptyIndex >= 0) {
            setError(t("approval.enterSlidePrompt", { n: emptyIndex + 1 }));
            return;
          }
        } else if (!prompt.trim()) {
          setError(t("approval.enterPrompt"));
          return;
        }
        approvedArgs = {
          ...preservedTitle,
          prompt: prompt.trim() || activeSlides[0]?.prompt || t("approval.modeSeries"),
          mode,
          count,
          style_guide: styleGuide.trim(),
          slides: mode === "series" ? activeSlides : [],
          media_ratio: ratio,
        };
      } else {
        if (!prompt.trim()) {
          setError(t("approval.enterImagePrompt"));
          return;
        }
        approvedArgs = {
          ...preservedTitle,
          prompt: prompt.trim(),
          count,
          media_ratio: ratio,
          media_reference: raw.media_reference ?? null,
        };
      }
    }
    setBusy(true);
    try {
      await api<ExecutionApproval>(
        `/executions/${approval.execution_id}/approvals/${approval.id}/resolve`,
        json("POST", {
          decision,
          ...(approvedArgs ? { arguments: approvedArgs } : { note: t("approval.userCancelledMedia") }),
        }),
      );
      onResolved(decision);
    } catch (cause) {
      setError(getErrorMessage(cause, t("approval.submitConfirmFailed")));
    } finally {
      setBusy(false);
    }
  }

  const title = isVideo
    ? clips.length > 1
      ? t("approval.videoPlanTitle", { count: clips.length })
      : t("approval.videoParamsTitle")
    : isCovers
      ? t("approval.seriesParamsTitle")
      : t("approval.batchImageTitle");
  const Icon = isVideo ? Video : isCovers ? Images : ImageIcon;

  return (
    <div className="my-3 rounded-2xl border border-line-strong bg-surface p-4 text-sm text-ink space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <Icon size={17} className="text-muted shrink-0" aria-hidden="true" />
          <span>{title}</span>
        </div>
        {basePoints > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <Coins size={12} aria-hidden="true" />
            {t("approval.estPoints", { points: basePoints })}
          </span>
        )}
      </div>

      {isVideo && clips.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted">
            {t("approval.videoClipNotice")}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {clips.map((clip, idx) => (
              <button
                key={`${clip.label}-${idx}`}
                type="button"
                disabled={busy}
                onClick={() => selectClip(idx)}
                className={`rounded-xl border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                  selectedClipIndex === idx
                    ? "border-line-strong bg-primary text-on-primary font-medium"
                    : "border-line bg-elevated/40 text-ink hover:border-line-strong"
                }`}
              >
                {t("approval.clipSec", { label: clip.label, sec: clip.video_seconds })}
              </button>
            ))}
          </div>
        </div>
      )}

      {isCovers && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">{t("approval.mode")}</span>
            {([
              { id: "series", label: t("approval.modeSeries") },
              { id: "candidates", label: t("approval.modeCandidates") },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                onClick={() => setMode(opt.id)}
                className={`rounded-lg border px-2.5 py-1 transition-colors cursor-pointer ${
                  mode === opt.id
                    ? "border-line-strong bg-primary text-on-primary font-medium"
                    : "border-line bg-elevated/40 text-ink hover:border-line-strong"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <span className="text-muted mr-0.5">{t("approval.count")}</span>
            {[1, 2, 3, 4, 5].map(n => (
              <button
                key={n}
                type="button"
                disabled={busy}
                onClick={() => updateCount(n)}
                className={`h-7 w-7 rounded-lg border text-xs transition-colors cursor-pointer ${
                  count === n
                    ? "border-line-strong bg-primary text-on-primary font-medium"
                    : "border-line bg-elevated/40 text-ink hover:border-line-strong"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      {!isVideo && !isCovers && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1">
            <span className="text-muted mr-0.5">{t("approval.count")}</span>
            {[1, 2, 3, 4, 5].map(n => (
              <button
                key={n}
                type="button"
                disabled={busy}
                onClick={() => updateCount(n)}
                className={`h-7 w-7 rounded-lg border text-xs transition-colors cursor-pointer ${
                  count === n
                    ? "border-line-strong bg-primary text-on-primary font-medium"
                    : "border-line bg-elevated/40 text-ink hover:border-line-strong"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1">
          <span className="text-muted mr-0.5">{t("approval.ratio")}</span>
          {RATIOS.map(r => (
            <button
              key={r}
              type="button"
              disabled={busy}
              onClick={() => setRatio(r)}
              className={`rounded-lg border px-2 py-1 transition-colors cursor-pointer ${
                ratio === r
                  ? "border-line-strong bg-primary text-on-primary font-medium"
                  : "border-line bg-elevated/40 text-ink hover:border-line-strong"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        {isVideo && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted">{t("approval.duration")}</span>
            {[5, 8, 10, 15].map(sec => (
              <button
                key={sec}
                type="button"
                disabled={busy}
                onClick={() => {
                  setSeconds(sec);
                  if (clips.length > 0) {
                    setClips(cur => cur.map((c, idx) => idx === selectedClipIndex ? { ...c, video_seconds: sec } : c));
                  }
                }}
                className={`rounded-lg border px-2 py-1 transition-colors cursor-pointer ${
                  seconds === sec
                    ? "border-line-strong bg-primary text-on-primary font-medium"
                    : "border-line bg-elevated/40 text-ink hover:border-line-strong"
                }`}
              >
                {t("approval.secSuffix", { sec })}
              </button>
            ))}
          </div>
        )}
      </div>

      {isCovers && mode === "series" ? (
        <div className="space-y-2.5">
          <div>
            <label className="block text-xs text-muted mb-1">{t("approval.styleLabel")}</label>
            <Input
              value={styleGuide}
              onChange={e => setStyleGuide(e.target.value)}
              disabled={busy}
              maxLength={1000}
              placeholder={t("approval.stylePlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <span className="block text-xs text-muted">{t("approval.slidesHeading", { count })}</span>
            {slides.slice(0, count).map((slide, idx) => (
              <div key={idx} className="rounded-xl border border-line bg-elevated/40 p-2.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
                    {t("approval.slideNum", { n: idx + 1 })}
                  </span>
                  <Input
                    value={slide.label}
                    onChange={e => setSlides(cur => cur.map((item, i) => i === idx ? { ...item, label: e.target.value } : item))}
                    disabled={busy}
                    maxLength={24}
                    className="h-7 text-xs"
                    placeholder={t("approval.slideLabelPlaceholder")}
                  />
                </div>
                <Textarea
                  rows={2}
                  value={slide.prompt}
                  onChange={e => setSlides(cur => cur.map((item, i) => i === idx ? { ...item, prompt: e.target.value } : item))}
                  disabled={busy}
                  maxLength={1500}
                  className="text-xs"
                  placeholder={t("approval.slidePromptPlaceholder")}
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <label className="block text-xs text-muted mb-1">{isVideo ? t("approval.videoPromptLabel") : t("approval.imagePromptLabel")}</label>
          <Textarea
            rows={3}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            disabled={busy}
            maxLength={4000}
            className="text-xs"
          />
        </div>
      )}

      {error && <Alert>{error}</Alert>}
      <div className="flex items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void submitDecision("approve")}>
          <Check size={15} /> {busy ? t("approval.submitting") : isVideo ? t("approval.confirmVideo") : t("approval.confirmImages", { count })}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void submitDecision("reject")}>
          <X size={15} /> {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

export function ApprovalCard({
  approval,
  onResolved,
}: {
  approval: ExecutionApproval;
  onResolved: (decision: "approve" | "reject") => void;
}) {
  if (approval.tool_name === "ask_user_input") {
    return <AskUserInputCard approval={approval} onResolved={onResolved} />;
  }
  if (approval.tool_name === "generate_video" || approval.tool_name === "generate_covers" || approval.tool_name === "generate_image") {
    return <MediaConfirmCard approval={approval} onResolved={onResolved} />;
  }

  return <ToolApprovalCard approval={approval} onResolved={onResolved} />;
}

function ToolApprovalCard({
  approval,
  onResolved,
}: {
  approval: ExecutionApproval;
  onResolved: (decision: "approve" | "reject") => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [rawArgs, setRawArgs] = useState(() => JSON.stringify(approval.arguments ?? {}, null, 2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function resolve(decision: "approve" | "reject") {
    setError("");
    let parsedArgs: Record<string, unknown> | undefined;
    if (decision === "approve" && editing) {
      try {
        const val = JSON.parse(rawArgs);
        if (!val || typeof val !== "object" || Array.isArray(val)) {
          setError(t("approval.jsonMustBeObject"));
          return;
        }
        parsedArgs = val as Record<string, unknown>;
      } catch {
        setError(t("approval.jsonInvalid"));
        return;
      }
    }
    setBusy(true);
    try {
      await api<ExecutionApproval>(
        `/executions/${approval.execution_id}/approvals/${approval.id}/resolve`,
        json("POST", {
          decision,
          ...(parsedArgs ? { arguments: parsedArgs } : {}),
        }),
      );
      onResolved(decision);
    } catch (cause) {
      setError(getErrorMessage(cause, t("approval.submitApprovalFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="my-3 rounded-2xl border border-warning/40 bg-warning-bg p-4 text-sm">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 font-medium text-ink">
          <ShieldAlert size={17} className="shrink-0 text-warning" />
          <span>{t("approval.manualConfirmTitle", { tool: approval.tool_name })}</span>
          <span className="rounded-md bg-warning/15 px-1.5 py-0.5 font-mono text-xs text-warning-ink">{approval.tool_source}</span>
        </div>
        <button
          type="button"
          className="text-xs text-muted underline underline-offset-3 hover:text-ink"
          disabled={busy}
          onClick={() => setEditing(v => !v)}
        >
          {editing ? t("approval.collapseEdit") : t("approval.editParams")}
        </button>
      </div>
      {approval.description && (
        <p className="mb-2 text-xs text-muted">{approval.description}</p>
      )}
      {editing ? (
        <Textarea
          rows={5}
          className="mb-3 font-mono text-xs"
          value={rawArgs}
          onChange={e => setRawArgs(e.target.value)}
          disabled={busy}
        />
      ) : (
        <pre className="mb-3 max-h-40 overflow-auto rounded-lg border border-line bg-canvas p-2.5 font-mono text-xs text-text whitespace-pre-wrap">
          {rawArgs}
        </pre>
      )}
      {error && <div className="mb-2"><Alert>{error}</Alert></div>}
      <div className="flex items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void resolve("approve")}>
          <Check size={15} /> {busy ? t("approval.submitting") : t("approval.approveContinue")}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void resolve("reject")}>
          <X size={15} /> {t("approval.reject")}
        </Button>
      </div>
    </div>
  );
}
