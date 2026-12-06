"use client";

import { Ellipsis, MessageSquare, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useRef } from "react";
import type { HistoryEntry } from "@zomeli/api";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

export function HistoryRow({ item, current, busy, running, onOpen, onPin, onRename, onDelete }: {
  item: HistoryEntry; current: boolean; busy: boolean; running: boolean;
  onOpen(): void; onPin(): void; onRename(opener: HTMLButtonElement): void; onDelete(opener: HTMLButtonElement): void;
}) {
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const Icon = item.pinned ? Pin : MessageSquare;
  const PinAction = item.pinned ? PinOff : Pin;
  function showDialog(open: (button: HTMLButtonElement) => void) {
    if (trigger.current) { openingDialog.current = true; open(trigger.current); }
  }
  return <div className="history-row">
    <Button variant="custom" title={item.title} aria-current={current || undefined} disabled={busy} className="history-item" onClick={onOpen}>
      <Icon size={15} aria-hidden="true" /><span>{item.title}</span>{item.pinned && <span className="sr-only">{t("history.pinnedSr")}</span>}
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button ref={trigger} className="history-more" aria-label={t("history.actionsAria", { title: item.title })} disabled={busy}>
        <Ellipsis size={16} aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent aria-label={t("history.actionsMenuAria")} onCloseAutoFocus={event => {
        if (openingDialog.current) { event.preventDefault(); openingDialog.current = false; }
      }}>
        <DropdownMenuItem onSelect={onPin}><PinAction size={15} />{item.pinned ? t("history.unpin") : t("history.pin")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => showDialog(onRename)}><Pencil size={15} />{t("history.rename")}</DropdownMenuItem>
        <DropdownMenuItem disabled={running} onSelect={() => showDialog(onDelete)}><Trash2 size={15} />{t("common.delete")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
}
