"use client";

import { SITE_CONFIG, type Artifact, type Execution, type InteractiveUiPayload, type Message, type ResolvedUserInput, type TodoListPayload } from "@zomeli/api";
import { FileText, Pencil, Quote, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { memo } from "react";
import { useSmoothStream } from "@/lib/use-smooth-stream";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { ChatAttachments } from "./chat-attachments";
import { MarkdownMessage } from "./markdown-message";
import { detectActiveMediaStep, MediaGenerationPlaceholder } from "./media-placeholder";
import { ResultCard } from "./result-card";
import { RunProgress, type RunStep } from "./run-progress";
import { Button } from "./ui/button";
import { Alert } from "./ui/feedback";

const TodoListCard = dynamic(() => import("./interactive-cards").then(m => m.TodoListCard), { ssr: false });
const InteractiveHtmlCard = dynamic(() => import("./interactive-cards").then(m => m.InteractiveHtmlCard), { ssr: false });
const ResolvedInputCard = dynamic(() => import("./interactive-cards").then(m => m.ResolvedInputCard), { ssr: false });
const ProcessStepsSummary = dynamic(() => import("./interactive-cards").then(m => m.ProcessStepsSummary), { ssr: false });
const CitationsBar = dynamic(() => import("./interactive-cards").then(m => m.CitationsBar), { ssr: false });
const FollowupChips = dynamic(() => import("./interactive-cards").then(m => m.FollowupChips), { ssr: false });

type MessageListProps = {
  messages: Message[];
  executionId?: string;
  run?: Execution | null;
  steps: RunStep[];
  streamingContent?: string;
  streamingReasoning?: string;
  todoList?: { id: string; payload: TodoListPayload } | null;
  interactiveCards?: { id: string; items: InteractiveUiPayload[] } | null;
  resolvedInputs?: { id: string; items: ResolvedUserInput[] } | null;
  loading: boolean;
  sending: boolean;
  running: boolean;
  reconnecting: boolean;
  failed: boolean;
  error: string;
  controlsBusy: boolean;
  onOpenArtifact: (artifact: Artifact, opener: HTMLElement) => void;
  onEditMessage: (content: string) => void;
  onRegenerate: (executionId: string) => void;
  onQuote: (executionId: string, preview: string) => void;
  onRetry: (executionId: string) => void;
  onReconnect: (run: Execution) => void;
  onSendFollowup?: (prompt: string) => void;
};

export const MessageList = memo(function MessageList({
  messages,
  executionId,
  run,
  steps,
  streamingContent,
  streamingReasoning,
  todoList,
  interactiveCards,
  resolvedInputs,
  loading,
  sending,
  running,
  reconnecting,
  failed,
  error,
  controlsBusy,
  onOpenArtifact,
  onEditMessage,
  onRegenerate,
  onQuote,
  onRetry,
  onReconnect,
  onSendFollowup,
}: MessageListProps) {
  const isStreamingActive = Boolean(loading || running);
  const smoothContent = useSmoothStream(streamingContent, isStreamingActive);
  const smoothReasoning = useSmoothStream(streamingReasoning, isStreamingActive);
  const activeMedia = isStreamingActive && !error ? detectActiveMediaStep(steps) : null;
  const hasAssistantForExec = Boolean(executionId && messages.some(m => m.role === "assistant" && m.execution_id === executionId));
  const liveTodo = !hasAssistantForExec && todoList && todoList.id === executionId ? todoList.payload : null;
  const liveCards = !hasAssistantForExec && interactiveCards && interactiveCards.id === executionId ? interactiveCards.items : [];
  const liveResolved = !hasAssistantForExec && resolvedInputs && resolvedInputs.id === executionId ? resolvedInputs.items : [];
  const isDrafting = isStreamingActive && steps.some(step => step.label.includes("撰写笔记草稿"));
  const showLiveProgress = (loading || sending || running || failed) && (!activeMedia || reconnecting || failed);
  const showLiveAssistant = Boolean(
    showLiveProgress || smoothContent || smoothReasoning || activeMedia || liveTodo || liveCards.length > 0 || liveResolved.length > 0
  );
  return (
    <>
      {messages.map((message, index) => {
        const isLastMessage = index === messages.length - 1;
        const msgResolved = message.role === "assistant"
          ? (message.resolved_inputs?.length ? message.resolved_inputs : (resolvedInputs?.id === message.execution_id ? resolvedInputs.items : []))
          : [];
        const msgTodo = message.role === "assistant"
          ? (message.todo_list ?? (todoList?.id === message.execution_id ? todoList.payload : null))
          : null;
        const msgCards = message.role === "assistant"
          ? (message.interactive_cards?.length ? message.interactive_cards : (interactiveCards?.id === message.execution_id ? interactiveCards.items : []))
          : [];
        const msgSteps = message.role === "assistant" ? (message.process_steps ?? []) : [];
        return (
          <article key={message.id} className={`chat-message ${message.role}`}>
            {message.role === "user"
              ? <div className="avatar" aria-hidden="true">你</div>
              : <Image src={brandMark} alt="" width={30} height={30} className="avatar" />}
            <div className="message-copy">
              {message.role === "assistant" && <div className="message-author">{SITE_CONFIG.appName}</div>}
              {msgResolved.map(item => <ResolvedInputCard key={item.id} item={item} />)}
              {msgTodo && <TodoListCard todo={msgTodo} completed />}
              {msgSteps.length > 0 && <ProcessStepsSummary steps={msgSteps} />}
              {message.quote_preview && (
                <div className="sent-quote flex items-baseline gap-1.5 border-s-2 border-line-strong ps-2 mb-1.5 text-xs text-muted">
                  <Quote size={13} className="shrink-0" />
                  {message.quote_preview}
                </div>
              )}
              {message.role === "user" && <ChatAttachments files={message.attachments ?? []} />}
              {message.role === "user" ? (
                <div className="user-bubble">
                  {message.content.split("\n").map((line, i) => <p key={i}>{line || " "}</p>)}
                </div>
              ) : !(message.artifacts?.length && message.content === "成果已更新。") && (
                <MarkdownMessage content={message.content} />
              )}
              {msgCards.map(card => <InteractiveHtmlCard key={card.id} card={card} />)}
              {message.artifacts?.map(artifact => (
                <ResultCard key={`${artifact.id}:${artifact.version}`} artifact={artifact} onOpen={onOpenArtifact} />
              ))}
              {message.role === "assistant" && message.citations && message.citations.length > 0 && (
                <CitationsBar citations={message.citations} />
              )}
              <div className="message-actions" role="group" aria-label={message.role === "user" ? "用户消息操作" : "回答操作"}>
                {message.role === "user" ? (
                  <Button
                    type="button"
                    tooltip="重新编辑"
                    aria-label="重新编辑"
                    disabled={controlsBusy || running}
                    onClick={() => onEditMessage(message.content)}
                  >
                    <Pencil size={15} />
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      tooltip="直接用这次的原输入重新生成"
                      disabled={controlsBusy || running}
                      onClick={() => onRegenerate(message.execution_id)}
                    >
                      <RefreshCw size={14} />重新生成
                    </Button>
                    <Button
                      type="button"
                      tooltip="引用回答"
                      aria-label="引用回答"
                      disabled={controlsBusy || running}
                      onClick={() => onQuote(message.execution_id, message.artifacts?.[0]?.data.title || message.content)}
                    >
                      <Quote size={15} />
                    </Button>
                  </>
                )}
              </div>
              {isLastMessage && message.role === "assistant" && !running && !sending && onSendFollowup && message.followups && message.followups.length > 0 && (
                <FollowupChips items={message.followups} disabled={controlsBusy} onSelect={onSendFollowup} />
              )}
            </div>
          </article>
        );
      })}
      {showLiveAssistant && (
        <article className="chat-message assistant" aria-live="polite">
          <Image src={brandMark} alt="" width={30} height={30} className="avatar" />
          <div className="message-copy">
            <div className="message-author">{SITE_CONFIG.appName}</div>
            {liveResolved.map(item => <ResolvedInputCard key={item.id} item={item} />)}
            {showLiveProgress && (
              <div className="my-1.5">
                <RunProgress
                  key={executionId ?? "sending"}
                  steps={steps}
                  sending={sending}
                  reconnecting={reconnecting}
                  running={loading || sending || (running && !error)}
                  streaming={Boolean(smoothContent && !isDrafting)}
                  thinking={Boolean(smoothReasoning && !smoothContent)}
                />
              </div>
            )}
            {smoothReasoning && (
              <details className="mb-2 rounded-lg border border-line bg-surface-subtle px-3 py-2 text-xs text-muted">
                <summary className="cursor-pointer select-none font-medium">思考过程</summary>
                <div className="mt-1.5 whitespace-pre-wrap">{smoothReasoning}</div>
              </details>
            )}
            {liveTodo && <TodoListCard todo={liveTodo} completed={!isStreamingActive} />}
            {smoothContent && (
              isDrafting ? (
                <div className="my-2 rounded-2xl border border-dashed border-line-strong bg-surface p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                    <FileText size={14} aria-hidden="true" />
                    <span>稿件 · 正在撰写…</span>
                  </div>
                  <MarkdownMessage content={smoothContent} />
                </div>
              ) : (
                <MarkdownMessage content={smoothContent} />
              )
            )}
            {liveCards.map(card => <InteractiveHtmlCard key={card.id} card={card} />)}
            {activeMedia && <MediaGenerationPlaceholder state={activeMedia} />}
          </div>
        </article>
      )}
      {run?.status === "cancelled" && !sending && (
        <div>
          <p className="run-status" role="status">已停止生成</p>
          <div className="message-actions" role="group" aria-label="已停止的生成操作">
            <Button
              type="button"
              disabled={controlsBusy || run.retryable === false}
              onClick={() => onRetry(run.id)}
            >
              <RefreshCw size={14} aria-hidden="true" />重新生成
            </Button>
            {run.retryable === false && (
              <small className="text-xs text-muted">视频请求已提交或状态未确认，为避免重复扣费，暂不能重新生成。</small>
            )}
          </div>
        </div>
      )}
      {(error || failed) && (
        <Alert className="error-block">
          <span>{error || run?.error || "执行未完成"}</span>
          {run && failed && run.retryable !== false && (
            <Button variant="outline" disabled={controlsBusy} onClick={() => onRetry(run.id)}>
              <RefreshCw size={14} /> 重试
            </Button>
          )}
          {run && running && error && !loading && (
            <Button variant="outline" onClick={() => onReconnect(run)}>
              <RefreshCw size={14} /> 重新连接
            </Button>
          )}
        </Alert>
      )}
    </>
  );
});
