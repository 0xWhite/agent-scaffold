"use client";

import { ExternalLink } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { parseMarkdownBlocks } from "@/lib/markdown";
import { useI18n } from "./locale";

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()[\]{}"']+)/g;
const TRAILING_PUNCT = /[.,;:!?。，；：！？、）)】》」』'"]+$/;
const DOC_EXT_PATTERN = /\.(pdf|docx?|xlsx?|pptx?|csv|md|txt)$/i;

const SITE_NAMES: Record<string, string> = {
  "cctv.com": "央视网",
  "huxiu.com": "虎嗅",
  "36kr.com": "36氪",
  "zhihu.com": "知乎",
  "xiaohongshu.com": "小红书",
  "mp.weixin.qq.com": "微信公众号",
  "weixin.qq.com": "微信",
  "eastmoney.com": "东方财富",
  "dfcfw.com": "东方财富研报",
  "sina.com.cn": "新浪",
  "sohu.com": "搜狐",
  "163.com": "网易",
  "qq.com": "腾讯网",
  "baidu.com": "百度",
  "baike.baidu.com": "百度百科",
  "bilibili.com": "哔哩哔哩",
  "douyin.com": "抖音",
  "weibo.com": "微博",
  "github.com": "GitHub",
  "wikipedia.org": "维基百科",
  "notion.so": "Notion",
  "feishu.cn": "飞书文档",
};

const LINK_CLASS =
  "inline-flex items-baseline gap-0.5 text-sky-600 dark:text-sky-400 underline decoration-sky-500/45 underline-offset-2 hover:text-sky-500 dark:hover:text-sky-300 hover:decoration-current break-words transition-colors";

function splitTrailingPunct(url: string): [string, string] {
  const match = TRAILING_PUNCT.exec(url);
  if (!match) return [url, ""];
  return [url.slice(0, match.index), match[0]];
}

function siteLabelForHost(host: string): string {
  const normalized = host.toLowerCase().replace(/^www\./, "");
  if (SITE_NAMES[normalized]) return SITE_NAMES[normalized];
  for (const [domain, label] of Object.entries(SITE_NAMES)) {
    if (normalized.endsWith(`.${domain}`)) return label;
  }
  return normalized;
}

function formatBareUrlLabel(href: string, locale: "zh" | "en"): string {
  try {
    const parsed = new URL(href);
    const site = locale === "en" ? parsed.hostname.toLowerCase().replace(/^www\./, "") : siteLabelForHost(parsed.hostname);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      let decoded = last;
      try {
        decoded = decodeURIComponent(last);
      } catch {
        // Keep raw segment when percent-encoding is malformed.
      }
      if (DOC_EXT_PATTERN.test(decoded)) {
        const cleanName = decoded.length > 36 ? `${decoded.slice(0, 24)}…${decoded.slice(-10)}` : decoded;
        return `${site} · ${cleanName}`;
      }
    }
    return locale === "en" ? `${site} page` : `${site} 网页`;
  } catch {
    return href;
  }
}

function renderInline(text: string, locale: "zh" | "en"): ReactNode[] {
  const parts = text.split(INLINE_PATTERN);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={idx} className="rounded bg-elevated px-1.5 py-0.5 text-[0.9em] text-ink">{part.slice(1, -1)}</code>;
    }
    const link = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (link) {
      const label = /^https?:\/\//.test(link[1].trim()) ? formatBareUrlLabel(link[2], locale) : link[1];
      return (
        <a key={idx} href={link[2]} title={link[2]} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
          <span>{label}</span>
          <ExternalLink size={12} className="inline shrink-0 self-center opacity-75" aria-hidden="true" />
        </a>
      );
    }
    if (/^https?:\/\//.test(part)) {
      const [href, trailing] = splitTrailingPunct(part);
      return (
        <Fragment key={idx}>
          <a href={href} title={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            <span>{formatBareUrlLabel(href, locale)}</span>
            <ExternalLink size={12} className="inline shrink-0 self-center opacity-75" aria-hidden="true" />
          </a>
          {trailing}
        </Fragment>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function MarkdownMessage({ content }: { content: string }) {
  const { locale } = useI18n();
  const blocks = parseMarkdownBlocks(content);
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const size = block.level === 1 ? "text-base" : block.level === 2 ? "text-[15px]" : "text-sm";
          return <h3 key={index} className={`${size} font-semibold text-ink`}>{renderInline(block.text, locale)}</h3>;
        }
        if (block.type === "ul") {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {block.items.map((item, i) => <li key={i}>{renderInline(item, locale)}</li>)}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={index} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, i) => <li key={i}>{renderInline(item, locale)}</li>)}
            </ol>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={index} className="border-l-2 border-line-strong pl-3 text-muted">
              {block.lines.map((line, i) => <p key={i}>{renderInline(line, locale)}</p>)}
            </blockquote>
          );
        }
        return (
          <div key={index} className="space-y-1">
            {block.lines.map((line, i) => <p key={i}>{renderInline(line, locale)}</p>)}
          </div>
        );
      })}
    </div>
  );
}
