"use client";

import { Check, Clapperboard, ImageIcon, Layers, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "./locale";
import type { RunStep } from "./run-progress";
import { Tooltip } from "./ui/tooltip";

export type ActiveMediaState = {
  kind: "image" | "covers" | "video";
  ratio: string;
  stage: "submitting" | "generating" | "saving";
  label: string;
  prompt?: string;
};

export function detectActiveMediaStep(steps: RunStep[]): ActiveMediaState | null {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step.mediaKind) {
      const ratio =
        step.mediaRatio && step.mediaRatio !== "adaptive"
          ? step.mediaRatio
          : step.mediaKind === "video"
            ? "9:16"
            : "3:4";
      return {
        kind: step.mediaKind,
        ratio,
        stage: step.mediaStage ?? "generating",
        label: step.label,
        prompt: step.prompt ?? steps.find(s => s.prompt)?.prompt,
      };
    }
    if (step.kind === "progress") {
      const lower = step.label.toLowerCase();
      if (step.label.includes("视频") || lower.includes("video")) {
        const stage = step.label.includes("提交") || lower.includes("submitting")
          ? "submitting"
          : step.label.includes("保存") || lower.includes("saving")
            ? "saving"
            : "generating";
        return { kind: "video", ratio: "9:16", stage, label: step.label };
      }
      if (step.label.includes("封面候选") || lower.includes("cover candidate") || lower.includes("cover series")) {
        return { kind: "covers", ratio: "3:4", stage: "generating", label: step.label };
      }
      if (step.label.includes("图片") || step.label.includes("封面") || lower.includes("image") || lower.includes("cover")) {
        return { kind: "image", ratio: "3:4", stage: "generating", label: step.label };
      }
    }
  }
  return null;
}

const RATIO_CLASS: Record<string, { aspect: string; maxWidth: string }> = {
  "9:16": { aspect: "aspect-[9/16]", maxWidth: "max-w-[248px]" },
  "3:4": { aspect: "aspect-[3/4]", maxWidth: "max-w-[288px]" },
  "1:1": { aspect: "aspect-square", maxWidth: "max-w-[300px]" },
  "4:3": { aspect: "aspect-[4/3]", maxWidth: "max-w-[380px]" },
  "16:9": { aspect: "aspect-video", maxWidth: "max-w-[420px]" },
};

const VIDEO_STAGE_KEYS: { key: ActiveMediaState["stage"]; labelKey: "media.stageSubmitting" | "media.stageGenerating" | "media.stageSaving" }[] = [
  { key: "submitting", labelKey: "media.stageSubmitting" },
  { key: "generating", labelKey: "media.stageGenerating" },
  { key: "saving", labelKey: "media.stageSaving" },
];

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function MediaGenerationPlaceholder({ state }: { state: ActiveMediaState }) {
  const { t } = useI18n();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state.kind]);

  const box = RATIO_CLASS[state.ratio] ?? (state.kind === "video" ? RATIO_CLASS["9:16"] : RATIO_CLASS["3:4"]);

  if (state.kind === "video") {
    const activeIndex = VIDEO_STAGE_KEYS.findIndex(s => s.key === state.stage);
    return (
      <div
        role="status"
        aria-live="polite"
        className={`relative mt-2 w-full overflow-hidden rounded-2xl border border-slate-800/80 shadow-md media-placeholder-aurora-dark ${box.aspect} ${box.maxWidth}`}
      >
        {/* Diagonal glossy sweep */}
        <div
          aria-hidden="true"
          className="media-placeholder-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/10 to-transparent"
        />

        {/* Subtle cinema side filmstrip dots */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-4 left-2 flex flex-col justify-between opacity-25">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className="h-2.5 w-1.5 rounded-[2px] bg-indigo-200" />
          ))}
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-4 right-2 flex flex-col justify-between opacity-25">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className="h-2.5 w-1.5 rounded-[2px] bg-indigo-200" />
          ))}
        </div>

        <div className="relative z-10 flex h-full flex-col justify-between p-4 text-white">
          {/* Top pill bar */}
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium text-indigo-100 backdrop-blur-md">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {t("media.videoRendering")}
            </span>
            <span className="rounded-full bg-black/30 px-2 py-0.5 text-[11px] tabular-nums text-slate-300 backdrop-blur-sm">
              {state.ratio} · {formatElapsed(elapsed)}
            </span>
          </div>

          {/* Center pulsing orb */}
          <div className="flex flex-col items-center justify-center gap-3 text-center">
            <div className="relative flex h-14 w-14 items-center justify-center">
              <span
                aria-hidden="true"
                className="media-placeholder-ring absolute inset-0 rounded-full border border-indigo-300/60 bg-indigo-400/20"
              />
              <span className="relative flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-white/12 shadow-inner backdrop-blur-md">
                <Clapperboard size={20} className="text-indigo-100" />
              </span>
            </div>
            <div className="space-y-1 px-2">
              <div className="text-xs font-medium text-white/95">{state.label}</div>
              {state.prompt && (
                <Tooltip label={state.prompt}>
                  <p className="line-clamp-2 cursor-help text-[11px] leading-relaxed text-slate-300/85">
                    {state.prompt}
                  </p>
                </Tooltip>
              )}
            </div>
          </div>

          {/* Bottom 3-stage stepper + progress */}
          <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/30 p-2.5 backdrop-blur-md">
            <div className="flex items-center justify-between gap-1 text-[10px]">
              {VIDEO_STAGE_KEYS.map((item, idx) => {
                const done = idx < activeIndex;
                const current = idx === activeIndex;
                return (
                  <span
                    key={item.key}
                    className={`inline-flex items-center gap-1 font-medium ${
                      done ? "text-emerald-300" : current ? "text-white" : "text-slate-400"
                    }`}
                  >
                    {done ? (
                      <Check size={11} />
                    ) : (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          current ? "animate-pulse bg-indigo-300" : "bg-slate-600"
                        }`}
                      />
                    )}
                    {t(item.labelKey)}
                  </span>
                );
              })}
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div className="media-placeholder-bar h-full w-2/5 rounded-full bg-gradient-to-r from-indigo-400 via-sky-300 to-emerald-300" />
            </div>
            <div className="text-center text-[10px] text-slate-300/80">
              {t("media.videoNotice")}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isCovers = state.kind === "covers";
  const badgeText = isCovers
    ? t("media.coversGenerating")
    : state.label.includes("修改") || state.label.toLowerCase().includes("edit")
      ? t("media.coverEditing")
      : t("media.imageGenerating");

  return (
    <div
      role="status"
      aria-live="polite"
      className={`relative mt-2 w-full overflow-hidden rounded-2xl border border-white/10 shadow-md media-placeholder-aurora-image ${box.aspect} ${box.maxWidth}`}
    >
      {/* Diagonal glossy shimmer */}
      <div
        aria-hidden="true"
        className="media-placeholder-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-amber-100/12 to-transparent"
      />

      <div className="relative z-10 flex h-full flex-col justify-between p-3.5 text-[#f3f0e9]">
        {/* Top pill bar */}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-[#f3f0e9] backdrop-blur-md">
            <Sparkles size={12} className="animate-pulse text-amber-300" />
            {badgeText}
          </span>
          <span className="rounded-full bg-black/30 px-2 py-0.5 text-[11px] tabular-nums text-[#ada9a1] backdrop-blur-sm">
            {state.ratio} · {formatElapsed(elapsed)}
          </span>
        </div>

        {/* Center icon orb */}
        <div className="flex flex-col items-center justify-center gap-2.5 text-center">
          <div className="relative flex h-14 w-14 items-center justify-center">
            {isCovers && (
              <>
                <span
                  aria-hidden="true"
                  className="absolute h-10 w-8 -translate-x-5 -rotate-12 rounded-lg border border-white/15 bg-white/8 backdrop-blur-xs"
                />
                <span
                  aria-hidden="true"
                  className="absolute h-10 w-8 translate-x-5 rotate-12 rounded-lg border border-white/15 bg-white/8 backdrop-blur-xs"
                />
              </>
            )}
            <span
              aria-hidden="true"
              className="media-placeholder-ring absolute inset-0 rounded-full border border-amber-300/45 bg-amber-300/12"
            />
            <span className="relative flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/10 shadow-inner backdrop-blur-md">
              {isCovers ? (
                <Layers size={20} className="text-amber-300" />
              ) : (
                <ImageIcon size={20} className="text-amber-300" />
              )}
            </span>
          </div>
          <div className="text-xs font-medium text-[#f3f0e9]">{state.label}</div>
        </div>

        {/* Bottom frosted progress & prompt */}
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-2.5 backdrop-blur-md">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/12">
            <div className="media-placeholder-bar h-full w-2/5 rounded-full bg-gradient-to-r from-amber-300 via-rose-300 to-teal-300" />
          </div>
          {state.prompt ? (
            <Tooltip label={state.prompt}>
              <p className="line-clamp-2 cursor-help text-[11px] leading-relaxed text-[#dbd7cf]/85">
                {state.prompt}
              </p>
            </Tooltip>
          ) : (
            <p className="text-[11px] text-[#ada9a1]">{t("media.imageHint")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
