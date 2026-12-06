"use client";

import { api, type Account, type HistoryEntry, type Points, type ProductInfo } from "@zomeli/api";
import { ArrowLeft, Info, LogOut, Plus, ReceiptText, X } from "lucide-react";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { AccountPoints, PointsLedger } from "./account-points";
import { LanguageSwitcher, useI18n } from "./locale";
import { ThemeSwitcher } from "./theme";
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
    <dl className="grid gap-1.5 border-t border-line pt-3 text-[13px]">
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
  controlsBusy,
  conversationButtons,
  sheetOpener,
  sheetTitle,
  ledgerOpener,
  onCloseSheet,
  onSwitchLedger,
  onOpenAbout,
  onNewConversation,
  onLogout,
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
  controlsBusy: boolean;
  conversationButtons: ReactNode;
  sheetOpener: RefObject<HTMLElement | null>;
  sheetTitle: RefObject<HTMLHeadingElement | null>;
  ledgerOpener: RefObject<HTMLButtonElement | null>;
  onCloseSheet: () => void;
  onSwitchLedger: (show: boolean) => void;
  onOpenAbout: () => void;
  onNewConversation: () => void;
  onLogout: () => void;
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
    points: { title: t("sheet.pointsTitle"), description: t("sheet.pointsDesc") },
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
              {sheet === "ledger" && (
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
              <Button variant="outline" disabled={controlsBusy} onClick={onNewConversation}><Plus size={16} /> {t("chat.newChat")}</Button>
              <div className="history-list">{conversationButtons}</div>
            </>
          ) : sheet === "about" ? (
            <AboutApp />
          ) : sheet === "ledger" ? (
            <PointsLedger entries={points?.entries} />
          ) : (
            <>
              <AccountPoints email={account.email} points={points} />
              <ThemeSwitcher />
              <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas px-3 py-2 text-[13px]">
                <span className="text-text">{t("sheet.language")}</span>
                <LanguageSwitcher />
              </div>
              <Button ref={ledgerOpener} variant="outline" onClick={() => onSwitchLedger(true)}>
                <ReceiptText size={15} aria-hidden="true" /> {t("sheet.ledgerTitle")}
              </Button>
              <Button variant="outline" onClick={onOpenAbout}>
                <Info size={15} aria-hidden="true" /> {t("sheet.aboutTitle")}
              </Button>
              <Button variant="outline" onClick={onLogout}>
                <LogOut size={15} /> {t("sheet.logout")}
              </Button>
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
            <div className="library-actions">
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
          <div className="library-actions">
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
