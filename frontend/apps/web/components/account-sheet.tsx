"use client";

import { api, SITE_CONFIG, type Account, type HistoryEntry, type Points, type ProductInfo } from "@zomeli/api";
import { ArrowLeft, Info, LogOut, Plus, ReceiptText, X } from "lucide-react";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { AccountPoints, PointsLedger } from "./account-points";
import { ThemeSwitcher } from "./theme";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";

export type Sheet = "history" | "points" | "ledger" | "about";

const sheets: Record<Sheet, { title: string; description: string }> = {
  history: { title: "最近对话", description: "查看或开始对话" },
  points: { title: "账户与积分", description: "查看账户余额和套餐" },
  ledger: { title: "积分明细", description: "查看积分变动记录" },
  about: { title: `关于 ${SITE_CONFIG.appName}`, description: "查看当前文本模型" },
};

function AboutZomeli() {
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
      <dt className="text-muted">当前配置的文本模型</dt>
      <dd aria-live="polite" className="break-words font-semibold text-ink">
        {failed ? "暂时无法读取" : info ? info.text_model ?? "未配置" : "正在读取…"}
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
                <Button aria-label="返回账户与积分" tooltip="返回账户与积分" onClick={() => onSwitchLedger(false)}>
                  <ArrowLeft size={18} aria-hidden="true" />
                </Button>
              )}
              <DialogTitle ref={sheetTitle}>{sheets[sheet ?? "points"].title}</DialogTitle>
            </div>
            <DialogClose asChild><Button tooltip="关闭" aria-label="关闭"><X size={18} /></Button></DialogClose>
          </div>
          <DialogDescription className="sr-only">{sheets[sheet ?? "points"].description}</DialogDescription>
          {sheet === "history" ? (
            <>
              <Button variant="outline" disabled={controlsBusy} onClick={onNewConversation}><Plus size={16} /> 新对话</Button>
              <div className="history-list">{conversationButtons}</div>
            </>
          ) : sheet === "about" ? (
            <AboutZomeli />
          ) : sheet === "ledger" ? (
            <PointsLedger entries={points?.entries} />
          ) : (
            <>
              <AccountPoints email={account.email} points={points} />
              <ThemeSwitcher />
              <Button ref={ledgerOpener} variant="outline" onClick={() => onSwitchLedger(true)}>
                <ReceiptText size={15} aria-hidden="true" /> 积分明细
              </Button>
              <Button variant="outline" onClick={onOpenAbout}>
                <Info size={15} aria-hidden="true" /> 关于 {SITE_CONFIG.appName}
              </Button>
              <Button variant="outline" onClick={onLogout}>
                <LogOut size={15} /> 退出登录
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!rename} onOpenChange={open => { if (!open && !editing) onCloseRename(); }}>
        <DialogContent className="account-sheet" onCloseAutoFocus={onReturnToAction}>
          <DialogTitle>重命名对话</DialogTitle>
          <DialogDescription className="sr-only">修改在最近对话中显示的名称</DialogDescription>
          <form className="grid gap-3.5" onSubmit={event => { event.preventDefault(); onSubmitRename(); }}>
            <Field>
              <FieldLabel htmlFor="conversation-title">对话名称</FieldLabel>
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
              <DialogClose asChild><Button type="button" variant="outline" disabled={editing}>取消</Button></DialogClose>
              <Button type="submit" variant="primary" disabled={!newTitle.trim() || editing}>
                {editing ? "正在保存…" : "保存"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!remove} onOpenChange={open => { if (!open && !deleting) onCloseRemove(); }}>
        <AlertDialogContent className="account-sheet" onCloseAutoFocus={onReturnToAction}>
          <AlertDialogTitle>删除对话？</AlertDialogTitle>
          <AlertDialogDescription>
            删除「{remove?.title}」后无法恢复聊天记录。资产库、素材库和积分流水不受影响。
          </AlertDialogDescription>
          {deleteError && <Alert className="error">{deleteError}</Alert>}
          <div className="library-actions">
            <AlertDialogCancel asChild><Button variant="outline" disabled={deleting}>取消</Button></AlertDialogCancel>
            <Button variant="destructive" disabled={deleting} onClick={onConfirmDelete}>
              {deleting ? "正在删除…" : "确认删除"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
