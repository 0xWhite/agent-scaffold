"use client";

import type { Attachment } from "@zomeli/api";
import { FileText, Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Badge } from "./ui/feedback";

export type PendingUpload = { key: string; file: File };

function AttachmentTile({ name, mime = "", src, href, pending, onRemove }: {
  name: string; mime: string; src?: string; href?: string; pending?: boolean; onRemove?: () => void;
}) {
  const { t } = useI18n();
  const [failedSrc, setFailedSrc] = useState<string>();
  const video = mime.startsWith("video/");
  const media = (video || mime.startsWith("image/")) && (!src || failedSrc !== src);
  const label = `${video ? t("attachments.video") : t("attachments.image")}: ${name}`;
  const preview = <>{src && (pending && video
    ? <video src={`${src}#t=0.001`} aria-label={label} muted playsInline preload="auto" onError={() => setFailedSrc(src)} />
    : <img src={src} alt={label} loading={pending || onRemove ? "eager" : "lazy"} onError={() => setFailedSrc(src)} />)}
    {video && <span className="attachment-play" aria-hidden="true"><Play size={12} fill="currentColor" /></span>}
  </>;
  return <li className={media ? "attachment-tile media" : "attachment-tile document"} title={name}>
    {media ? href ? <a href={href} target="_blank" rel="noreferrer" aria-label={t("attachments.viewMedia", { label })}>{preview}</a> : preview
      : <Badge className="attachment-filename"><FileText size={15} aria-hidden="true" />{name}</Badge>}
    {pending && <span className="attachment-pending">{t("attachments.uploading")}</span>}
    {onRemove && <Button type="button" variant="custom" className="attachment-remove" tooltip={t("attachments.removeAria", { name })} aria-label={t("attachments.removeAria", { name })} onClick={onRemove}><X size={14} /></Button>}
  </li>;
}

function LocalTile({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!/^(image|video)\//.test(file.type)) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <AttachmentTile name={file.name} mime={file.type} src={url} pending />;
}

export function ChatAttachments({ files, pending = [], onRemove }: {
  files: Attachment[]; pending?: PendingUpload[]; onRemove?: (id: string) => void;
}) {
  const { t } = useI18n();
  if (!files.length && !pending.length) return null;
  return <ul className={`attachment-list ${onRemove ? "composer-files" : "sent-files"}`} aria-label={onRemove ? t("attachments.pendingListAria") : t("attachments.sentListAria")}>
    {files.map(file => {
      const url = `/api/assets/${file.id}`;
      return <AttachmentTile key={file.id} {...file} src={`${url}?thumbnail=true`} href={url} onRemove={onRemove && (() => onRemove(file.id))} />;
    })}
    {pending.map(({ key, file }) => <LocalTile key={key} file={file} />)}
  </ul>;
}
