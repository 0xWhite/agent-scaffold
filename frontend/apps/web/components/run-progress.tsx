import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./ui/collapsible";
import { Check } from "lucide-react";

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
  const label = sending
    ? "正在发送"
    : reconnecting
      ? "正在重新连接"
      : streaming
        ? "正在生成回复…"
        : thinking
          ? "正在深度思考…"
          : steps.at(-1)?.label ?? "正在思考…";
  const status = <span className="run-status" role="status">
    {running && <span className="spinner" aria-hidden="true" />}{running ? label : "任务步骤"}
  </span>;
  if (!steps.some(step => step.kind === "progress") || sending) return running ? status : null;
  return <Collapsible className="run-progress">
    <CollapsibleTrigger>{status}</CollapsibleTrigger><CollapsibleContent>
    <ol aria-label="任务步骤">{steps.map((step, index) => <li key={step.id}>
      {index < steps.length - 1 ? <Check size={13} aria-hidden="true" /> : <span className="step-dot" aria-hidden="true" />}
      {step.label}
    </li>)}</ol>
  </CollapsibleContent></Collapsible>;
}
