"use client";

import type { Target } from "@zomeli/api";
import { ArrowUp, FolderOpen, Paperclip, Square } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

export type ComposerHandle = {
  getDraft: () => string;
  setDraft: (value: string | ((current: string) => string)) => void;
  focus: () => void;
};

type ComposerProps = {
  ready: boolean;
  empty: boolean;
  target?: Target;
  staleTarget: boolean;
  controlsBusy: boolean;
  uploading: boolean;
  sending: boolean;
  running: boolean;
  stopping: boolean;
  switching: boolean;
  attachmentsCount: number;
  price: number;
  pickerOpener: React.RefObject<HTMLButtonElement | null>;
  onUpload: (files: FileList | null) => void;
  onOpenPicker: () => void;
  onStop: () => void;
  onSubmit: (text: string) => void;
};

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    ready,
    empty,
    target,
    staleTarget,
    controlsBusy,
    uploading,
    sending,
    running,
    stopping,
    switching,
    attachmentsCount,
    price,
    pickerOpener,
    onUpload,
    onOpenPicker,
    onStop,
    onSubmit,
  },
  ref,
) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  draftRef.current = draft;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content"))) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  useImperativeHandle(ref, () => ({
    getDraft: () => draftRef.current,
    setDraft: next => {
      setDraft(current => {
        const resolved = typeof next === "function" ? next(current) : next;
        draftRef.current = resolved;
        return resolved;
      });
    },
    focus: () => {
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    },
  }), []);

  function triggerSubmit() {
    if (!draft.trim()) return;
    onSubmit(draft);
  }

  return (
    <form className="composer" onSubmit={event => { event.preventDefault(); triggerSubmit(); }}>
      <Textarea
        ref={textareaRef}
        aria-label={t("composer.inputAria")}
        rows={1}
        maxLength={12000}
        readOnly={!ready}
        placeholder={
          target?.field === "angle"
            ? t("composer.placeholderAngle")
            : target
              ? t("composer.placeholderEdit")
              : empty
                ? t("composer.placeholderEmpty")
                : t("composer.placeholderContinue")
        }
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            triggerSubmit();
          }
        }}
      />
      <div className="composer-controls">
        <Button asChild variant="custom">
          <label className="attach-button" title={t("composer.attach")}>
            <Paperclip size={16} aria-hidden="true" />
            <span>{uploading ? t("composer.uploading") : t("composer.attach")}</span>
            <input
              className="sr-only"
              aria-label={t("composer.attach")}
              disabled={controlsBusy || !ready || attachmentsCount >= 4}
              type="file"
              multiple
              accept=".txt,.md,.csv,.pdf,.png,.jpg,.jpeg,.webp,.mp4,.webm"
              onChange={event => {
                onUpload(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
        </Button>
        <Button
          type="button"
          ref={pickerOpener}
          className="composer-materials"
          tooltip={t("composer.pickMaterial")}
          aria-label={t("composer.pickMaterial")}
          disabled={controlsBusy || !ready || attachmentsCount >= 4}
          onClick={onOpenPicker}
        >
          <FolderOpen size={16} aria-hidden="true" />
          <span>{t("composer.materials")}</span>
        </Button>
        <span className="composer-note">{t("composer.estimatedCost", { price })}</span>
        {sending || running || stopping ? (
          <Button
            key="stop"
            type="button"
            variant="primary"
            className="send-button"
            tooltip={t("composer.stopGeneration")}
            aria-label={t("composer.stopGeneration")}
            disabled={switching || stopping}
            onClick={onStop}
          >
            <Square size={14} fill="currentColor" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            key="send"
            type="submit"
            variant="primary"
            className="send-button"
            tooltip={t("common.send")}
            aria-label={t("common.send")}
            disabled={controlsBusy || !ready || staleTarget || !draft.trim()}
          >
            <ArrowUp size={18} aria-hidden="true" />
          </Button>
        )}
      </div>
    </form>
  );
});
