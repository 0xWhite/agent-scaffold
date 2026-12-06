"use client";

import { Check } from "lucide-react";
import { useI18n } from "./locale";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";

export type RunStep = {
  id: number;
  label: string;
  kind: "status" | "progress";
  mediaKind?: "image" | "covers" | "video";
  mediaRatio?: string;
  mediaStage?: "submitting" | "generating" | "saving";
  prompt?: string;
  toolName?: string;
};

export function RunProgress({ steps, sending, reconnecting, running, streaming, thinking }: {
  steps: RunStep[]; sending: boolean; reconnecting: boolean; running: boolean; streaming?: boolean; thinking?: boolean;
}) {
  const { t } = useI18n();
  const label = sending
    ? t("progress.sending")
    : reconnecting
      ? t("progress.reconnecting")
      : streaming
        ? t("progress.streaming")
        : thinking
          ? t("progress.thinking")
          : steps.at(-1)?.label ?? t("progress.default");
  const status = <span className="run-status" role="status">
    {running && <span className="spinner" aria-hidden="true" />}{running ? label : t("progress.steps")}
  </span>;
  if (!steps.some(step => step.kind === "progress") || sending) return running ? status : null;
  return <Collapsible className="run-progress">
    <CollapsibleTrigger>{status}</CollapsibleTrigger><CollapsibleContent>
    <ol aria-label={t("progress.steps")}>{steps.map((step, index) => <li key={step.id}>
      {index < steps.length - 1 ? <Check size={13} aria-hidden="true" /> : <span className="step-dot" aria-hidden="true" />}
      {step.label}
    </li>)}</ol>
  </CollapsibleContent></Collapsible>;
}
