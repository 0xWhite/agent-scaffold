"use client";

import { api, type Account, type HistoryEntry, type Points, type ProductInfo } from "@zomeli/api";
import { ArrowLeft, BookOpen, Brain, Plus, ReceiptText, Sparkles, X } from "lucide-react";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { AccountPoints, PointsLedger } from "./account-points";
import { useI18n } from "./locale";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";

export type Sheet = "history" | "points" | "ledger" | "about";

function AboutApp() {
  const { t } = useI18n();
  const [info, setInfo] = useState<ProductInfo | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    void api<ProductInfo>("/about", { signal: request.signal }).then(setInfo).catch(() => {
      if (!request.signal.aborted) setFailed(true);
    });
    return () => request.abort();
  }, []);

  return (
    <dl className="grid gap-1.5 rounded-xl border border-line-soft bg-canvas p-3.5 text-[13px]">
      <dt className="text-muted">{t("sheet.currentModelLabel")}</dt>
      <dd aria-live="polite" className="break-words font-semibold text-ink">
        {failed ? t("sheet.modelLoadFailed") : info ? info.text_model ?? t("sheet.modelUnconfigured") : t("sheet.modelLoading")}
      </dd>
    </dl>
  );
}

export function AccountDialogs({
  account,
  points,
  sheet,
  ledgerFromPlans,
  controlsBusy,
  conversationButtons,
  sheetOpener,
  sheetTitle,
  ledgerOpener,
  onCloseSheet,
  onSwitchLedger,
  onNewConversation,
  ragEnabled = false,
  skillsEnabled = false,
  memoryEnabled = false,
  selectedSkillCount = 0,
  onOpenKnowledge,
  onOpenSkills,
  onOpenMemory,
  rename,
  newTitle,
  editError,
  editing,
  onNewTitleChange,
  onCloseRename,
  onSubmitRename,
  remove,
  deleting,
  deleteError,
  onCloseRemove,
  onConfirmDelete,
  onReturnToAction,
}: {
  account: Account;
  points: Points | null;
  sheet: Sheet | null;
  ledgerFromPlans: boolean;
  controlsBusy: boolean;
  conversationButtons: ReactNode;
  sheetOpener: RefObject<HTMLElement | null>;
  sheetTitle: RefObject<HTMLHeadingElement | null>;
  ledgerOpener: RefObject<HTMLButtonElement | null>;
  onCloseSheet: () => void;
  onSwitchLedger: (show: boolean) => void;
  onNewConversation: () => void;
  ragEnabled?: boolean;
  skillsEnabled?: boolean;
  memoryEnabled?: boolean;
  selectedSkillCount?: number;
  onOpenKnowledge?: () => void;
  onOpenSkills?: () => void;
  onOpenMemory?: () => void;
  rename: HistoryEntry | null;
  newTitle: string;
  editError: string;
  editing: boolean;
  onNewTitleChange: (value: string) => void;
  onCloseRename: () => void;
  onSubmitRename: () => void;
  remove: { id: string; title: string } | null;
  deleting: boolean;
  deleteError: string;
  onCloseRemove: () => void;
  onConfirmDelete: () => void;
  onReturnToAction: (event: Event) => void;
}) {
  const { t } = useI18n();
  const sheets: Record<Sheet, { title: string; description: string }> = {
    history: { title: t("sheet.historyTitle"), description: t("sheet.historyDesc") },
    points: { title: t("sheet.plansTitle"), description: t("sheet.plansDesc") },
    ledger: { title: t("sheet.ledgerTitle"), description: t("sheet.ledgerDesc") },
    about: { title: t("sheet.aboutTitle"), description: t("sheet.aboutDesc") },
  };

  return (
    <>
      <Dialog open={sheet !== null} onOpenChange={open => { if (!open) onCloseSheet(); }}>
        <DialogContent
          className={sheet === "ledger" ? "account-sheet ledger-sheet" : "account-sheet"}
          onCloseAutoFocus={event => {
            event.preventDefault();
            sheetOpener.current?.focus();
          }}
        >
          <div className="sheet-heading flex items-center justify-between gap-2">
            <div className="sheet-heading-title flex items-center gap-2">
              {sheet === "ledger" && ledgerFromPlans && (
                <Button aria-label={t("sheet.backToPoints")} tooltip={t("sheet.backToPoints")} onClick={() => onSwitchLedger(false)}>
                  <ArrowLeft size={18} aria-hidden="true" />
                </Button>
              )}
              <DialogTitle ref={sheetTitle}>{sheets[sheet ?? "points"].title}</DialogTitle>
            </div>
            <DialogClose asChild><Button tooltip={t("common.close")} aria-label={t("common.close")}><X size={18} /></Button></DialogClose>
          </div>
          <DialogDescription className="sr-only">{sheets[sheet ?? "points"].description}</DialogDescription>
          {sheet === "history" ? (
            <>
              <Button variant="primary" disabled={controlsBusy} onClick={onNewConversation}><Plus size={16} /> {t("chat.newChat")}</Button>
              {(ragEnabled || skillsEnabled || memoryEnabled) && (
                <div className="grid grid-cols-3 gap-1.5 border-b border-line-soft pb-3">
                  {ragEnabled && onOpenKnowledge && (
                    <Button variant="outline" className="px-2 text-xs" onClick={onOpenKnowledge}>
                      <BookOpen size={14} aria-hidden="true" /> {t("chat.knowledge")}
                    </Button>
                  )}
                  {skillsEnabled && onOpenSkills && (
                    <Button variant="outline" className="px-2 text-xs" onClick={onOpenSkills}>
                      <Sparkles size={14} aria-hidden="true" /> {t("chat.skills")}{selectedSkillCount > 0 ? ` (${selectedSkillCount})` : ""}
                    </Button>
                  )}
                  {memoryEnabled && onOpenMemory && (
                    <Button variant="outline" className="px-2 text-xs" onClick={onOpenMemory}>
                      <Brain size={14} aria-hidden="true" /> {t("chat.memory")}
                    </Button>
                  )}
                </div>
              )}
              <div className="history-list">{conversationButtons}</div>
            </>
          ) : sheet === "about" ? (
            <AboutApp />
          ) : sheet === "ledger" ? (
            <PointsLedger entries={points?.entries} />
          ) : (
            <>
              <AccountPoints email={account.email} points={points} />
              <div className="flex items-center justify-end border-t border-line-soft pt-3">
                <Button ref={ledgerOpener} variant="ghost" onClick={() => onSwitchLedger(true)}>
                  <ReceiptText size={15} aria-hidden="true" /> {t("sheet.ledgerTitle")}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!rename} onOpenChange={open => { if (!open && !editing) onCloseRename(); }}>
        <DialogContent className="account-sheet" onCloseAutoFocus={onReturnToAction}>
          <DialogTitle>{t("sheet.renameTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{t("sheet.renameDesc")}</DialogDescription>
          <form className="grid gap-3.5" onSubmit={event => { event.preventDefault(); onSubmitRename(); }}>
            <Field>
              <FieldLabel htmlFor="conversation-title">{t("sheet.conversationName")}</FieldLabel>
              <Input
                id="conversation-title"
                data-dialog-initial-focus
                value={newTitle}
                maxLength={120}
                onFocus={event => event.currentTarget.select()}
                onChange={event => onNewTitleChange(event.target.value)}
              />
            </Field>
            {editError && <Alert className="error">{editError}</Alert>}
            <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-3">
              <DialogClose asChild><Button type="button" variant="outline" disabled={editing}>{t("common.cancel")}</Button></DialogClose>
              <Button type="submit" variant="primary" disabled={!newTitle.trim() || editing}>
                {editing ? t("common.saving") : t("common.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!remove} onOpenChange={open => { if (!open && !deleting) onCloseRemove(); }}>
        <AlertDialogContent className="account-sheet" onCloseAutoFocus={onReturnToAction}>
          <AlertDialogTitle>{t("sheet.deleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("sheet.deleteDesc", { title: remove?.title ?? "" })}
          </AlertDialogDescription>
          {deleteError && <Alert className="error">{deleteError}</Alert>}
          <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-3">
            <AlertDialogCancel asChild><Button variant="outline" disabled={deleting}>{t("common.cancel")}</Button></AlertDialogCancel>
            <Button variant="destructive" disabled={deleting} onClick={onConfirmDelete}>
              {deleting ? t("common.deleting") : t("sheet.confirmDelete")}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
