"use client";

import type { Account } from "@zomeli/api";
import { BRAND_NAME, landingContent, type ShowcaseCaseContent } from "@zomeli/i18n";
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  FileText,
  FolderOpen,
  Images,
  Layers,
  Lightbulb,
  Menu,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import { useRef, useState } from "react";
import coverArt from "@/assets/starter/cover.webp";
import draftArt from "@/assets/starter/draft.webp";
import researchArt from "@/assets/starter/research.webp";
import { Brand } from "./auth-screen";
import { LanguageSwitcher, useI18n } from "./locale";
import { ThemeToggle } from "./theme";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

const PROMPT_ICONS = {
  research: Lightbulb,
  draft: FileText,
  cover: Images,
  title: Wand2,
} as const;

const ART_MAP: Record<"research" | "draft" | "cover", StaticImageData> = {
  research: researchArt,
  draft: draftArt,
  cover: coverArt,
};

const CAPABILITY_ICONS = {
  layers: Layers,
  brain: Brain,
  sparkles: Sparkles,
  folder: FolderOpen,
} as const;

export function LandingPage({
  account,
  onOpenLogin,
  onEnterWorkspace,
  onSubmitPrompt,
}: {
  account: Account | null;
  onOpenLogin: () => void;
  onEnterWorkspace: () => void;
  onSubmitPrompt: (prompt: string) => void;
}) {
  const { locale, t } = useI18n();
  const bundle = landingContent[locale];
  const [heroPrompt, setHeroPrompt] = useState("");
  const [stageCaseId, setStageCaseId] = useState<string>(bundle.showcaseCases[1]?.id ?? bundle.showcaseCases[0]?.id ?? "");
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const heroInputRef = useRef<HTMLTextAreaElement>(null);
  const stageSpotlightRef = useRef<HTMLDivElement>(null);
  const ctaSpotlightRef = useRef<HTMLDivElement>(null);

  function scrollToTarget(target: number | string) {
    const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth";
    if (typeof target === "number") {
      window.scrollTo({ top: target, behavior });
    } else {
      const el = document.querySelector<HTMLElement>(target);
      if (el) {
        const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 72);
        window.scrollTo({ top, behavior });
      }
    }
  }

  function moveSpotlight(
    ref: React.RefObject<HTMLDivElement | null>,
    event: React.PointerEvent<HTMLElement>,
  ) {
    if (event.pointerType !== "mouse") return;
    const spot = ref.current;
    if (!spot) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - 220;
    const y = event.clientY - rect.top - 220;
    spot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    spot.style.opacity = "1";
  }

  function hideSpotlight(ref: React.RefObject<HTMLDivElement | null>) {
    if (ref.current) ref.current.style.opacity = "0";
  }

  const stageCase: ShowcaseCaseContent =
    bundle.showcaseCases.find((item) => item.id === stageCaseId) ?? bundle.showcaseCases[0]!;

  const activeCase: ShowcaseCaseContent | null = activeCaseId
    ? (bundle.showcaseCases.find((item) => item.id === activeCaseId) ?? null)
    : null;

  function handleHeroSubmit() {
    const trimmed = heroPrompt.trim();
    if (trimmed) {
      onSubmitPrompt(trimmed);
      return;
    }
    if (account) onEnterWorkspace();
    else onOpenLogin();
  }

  function applyQuickPrompt(text: string) {
    setHeroPrompt(text);
    requestAnimationFrame(() => {
      const el = heroInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  return (
    <div className="landing-page relative min-h-dvh bg-canvas text-ink">
      <div className="landing-glow pointer-events-none" aria-hidden="true" />

      <header className="landing-header fixed inset-x-0 top-0 z-30 border-b border-line-soft bg-canvas/88 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-4 px-5 sm:px-8">
          <button
            type="button"
            className="rounded-lg transition-opacity hover:opacity-85"
            aria-label={t("landing.homeAria")}
            onClick={() => scrollToTarget(0)}
          >
            <Brand />
          </button>

          <nav aria-label={t("landing.navAria")} className="hidden items-center gap-1 rounded-full border border-line-soft bg-surface/75 p-1 text-[13px] text-muted md:flex">
            <a
              href="#showcase"
              onClick={event => { event.preventDefault(); scrollToTarget("#showcase"); }}
              className="rounded-full px-3.5 py-1 transition-colors hover:bg-elevated hover:text-ink"
            >
              {t("landing.navShowcase")}
            </a>
            <a
              href="#capabilities"
              onClick={event => { event.preventDefault(); scrollToTarget("#capabilities"); }}
              className="rounded-full px-3.5 py-1 transition-colors hover:bg-elevated hover:text-ink"
            >
              {t("landing.navCapabilities")}
            </a>
            <a
              href="#workflow"
              onClick={event => { event.preventDefault(); scrollToTarget("#workflow"); }}
              className="rounded-full px-3.5 py-1 transition-colors hover:bg-elevated hover:text-ink"
            >
              {t("landing.navWorkflow")}
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <ThemeToggle />
            <Button
              type="button"
              variant="ghost"
              className="h-9 w-9 p-0 md:hidden"
              aria-expanded={mobileNavOpen}
              aria-label={t("landing.navAria")}
              onClick={() => setMobileNavOpen(v => !v)}
            >
              {mobileNavOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </Button>
            {account ? (
              <Button type="button" variant="primary" className="rounded-full px-4" onClick={onEnterWorkspace}>
                {t("landing.enterWorkspace")}
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            ) : (
              <Button type="button" variant="primary" className="rounded-full px-4" onClick={onOpenLogin}>
                {t("auth.signIn")}
              </Button>
            )}
          </div>
        </div>
        {mobileNavOpen && (
          <nav aria-label={t("landing.navAria")} className="flex flex-col gap-1 border-t border-line-soft bg-canvas/95 px-5 py-3 text-sm text-muted backdrop-blur-md md:hidden">
            <a href="#showcase" className="rounded-lg px-2 py-2 hover:bg-elevated hover:text-ink" onClick={event => { event.preventDefault(); setMobileNavOpen(false); scrollToTarget("#showcase"); }}>{t("landing.navShowcase")}</a>
            <a href="#capabilities" className="rounded-lg px-2 py-2 hover:bg-elevated hover:text-ink" onClick={event => { event.preventDefault(); setMobileNavOpen(false); scrollToTarget("#capabilities"); }}>{t("landing.navCapabilities")}</a>
            <a href="#workflow" className="rounded-lg px-2 py-2 hover:bg-elevated hover:text-ink" onClick={event => { event.preventDefault(); setMobileNavOpen(false); scrollToTarget("#workflow"); }}>{t("landing.navWorkflow")}</a>
          </nav>
        )}
      </header>

      <main className="relative mx-auto max-w-[1160px] px-5 pt-16 pb-28 sm:px-8">
        {/* Hero */}
        <section className="mx-auto max-w-[880px] pt-14 pb-12 text-center sm:pt-20 sm:pb-16">
          <div className="hero-pill mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-surface/85 px-3.5 py-1.5 text-xs font-medium text-text backdrop-blur-sm">
            <span className="status-pulse inline-block h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            <span>{t("landing.badge")}</span>
          </div>

          <h1 className="hero-lead mx-auto max-w-[13em] text-[clamp(30px,4.5vw,54px)] font-bold leading-[1.18] tracking-[-0.03em] text-ink">
            {t("landing.heroTitle")}
          </h1>

          <p className="hero-sub mx-auto mt-5 max-w-[58ch] text-[15px] leading-[1.75] text-muted sm:text-[16px]">
            {t("landing.heroSubtitle")}
          </p>

          <form
            className="hero-composer composer landing-hero-composer mx-auto mt-9 max-w-[740px] text-left"
            onSubmit={event => {
              event.preventDefault();
              handleHeroSubmit();
            }}
          >
            <Textarea
              ref={heroInputRef}
              aria-label={t("landing.heroInputAria")}
              rows={3}
              maxLength={12000}
              placeholder={t("landing.heroInputPlaceholder")}
              value={heroPrompt}
              onChange={event => setHeroPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  handleHeroSubmit();
                }
              }}
              className="min-h-[82px] border-0 bg-transparent px-2 py-2 text-[15px] leading-relaxed text-ink placeholder:text-muted"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-2.5">
              <span className="flex items-center gap-1.5 pl-1 text-xs text-muted">
                <BookOpen size={13} aria-hidden="true" />
                {account ? t("landing.heroHintAuthed") : t("landing.heroHintGuest")}
              </span>
              <Button type="submit" variant="primary" className="min-h-[38px] gap-1.5 rounded-xl px-4">
                <span>
                  {heroPrompt.trim()
                    ? t("landing.startCreating")
                    : account
                      ? t("landing.enterWorkspace")
                      : t("landing.startCreating")}
                </span>
                {heroPrompt.trim() ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}
              </Button>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2" aria-label={t("landing.quickPromptsAria")}>
            {bundle.quickPrompts.map(({ id, label, prompt }) => {
              const Icon = PROMPT_ICONS[id];
              return (
                <Button
                  key={id}
                  type="button"
                  variant="outline"
                  className="min-h-8 rounded-full px-3.5 py-1 text-xs text-muted hover:text-ink"
                  onClick={() => applyQuickPrompt(prompt)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </Button>
              );
            })}
          </div>
        </section>

        {/* Interactive Gallery Light-Table Live Stage */}
        <section id="showcase" className="scroll-mt-20 pb-24">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[30px]">
                {t("landing.showcaseTitle")}
              </h2>
              <p className="mt-1.5 text-[14px] text-muted">{t("landing.showcaseSubtitle")}</p>
            </div>
            <div className="inline-flex shrink-0 gap-1 self-start rounded-xl border border-line bg-rail p-1 sm:self-auto" role="tablist" aria-label={t("landing.showcaseTitle")}>
              {bundle.showcaseCases.map(item => {
                const selected = stageCase.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setStageCaseId(item.id)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? "bg-surface text-ink shadow-xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {item.kindLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Split-Pane Light-Table Showcase */}
          <div
            className="hero-stage relative overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_64px_var(--shadow)]"
            onPointerMove={event => moveSpotlight(stageSpotlightRef, event)}
            onPointerLeave={() => hideSpotlight(stageSpotlightRef)}
          >
            <div ref={stageSpotlightRef} className="light-table-spotlight" aria-hidden="true" />
            {/* Window Top Chrome */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft bg-rail/85 px-5 py-3">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="inline-flex h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
                <span className="font-semibold text-ink">{stageCase.title}</span>
                <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
                  {stageCase.badge}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" className="min-h-8 px-2.5 text-xs text-muted hover:text-ink" onClick={() => setActiveCaseId(stageCase.id)}>
                  {t("landing.viewFullExample")}
                </Button>
                <Button type="button" variant="primary" className="min-h-8 rounded-lg px-3 text-xs" onClick={() => onSubmitPrompt(stageCase.prompt)}>
                  {stageCase.ctaLabel}
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>
            </div>

            {/* Split Content: Left Chat Brief + Right Light-Table Artifact */}
            <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)]">
              <div className="flex flex-col justify-between gap-5 border-b border-line-soft bg-canvas/70 p-6 lg:border-r lg:border-b-0">
                <div className="space-y-4">
                  <div className="rounded-2xl rounded-tr-sm border border-line bg-surface p-4 text-[13px] leading-relaxed text-ink">
                    <span className="mb-1.5 block text-[11px] font-medium text-muted">{t("landing.creatorPromptLabel")}</span>
                    “{stageCase.prompt}”
                  </div>
                  <div className="space-y-2.5 pl-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-accent-ink">
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{BRAND_NAME} · {stageCase.kindLabel}</span>
                    </div>
                    <p className="text-[13px] leading-[1.7] text-text">{stageCase.summary}</p>
                  </div>
                </div>

                {/* Compact Proofing Switcher */}
                <div className="grid grid-cols-3 gap-2 border-t border-line-soft pt-4">
                  {bundle.showcaseCases.map(item => {
                    const active = item.id === stageCase.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setStageCaseId(item.id)}
                        className={`group overflow-hidden rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? "border-accent bg-accent-soft/40"
                            : "border-line bg-surface hover:border-line-strong"
                        }`}
                      >
                        <div className="relative aspect-[16/10] w-full overflow-hidden bg-elevated">
                          <Image src={ART_MAP[item.artKey]} alt={item.kindLabel} fill sizes="120px" className="object-cover" />
                        </div>
                        <span className={`block truncate px-2 py-1.5 text-[11px] font-medium ${active ? "text-ink" : "text-muted"}`}>
                          {item.kindLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Artifact Light-Table */}
              <div key={stageCase.id} className="zomeli-stage-swap relative bg-surface p-6 sm:p-7">
                {stageCase.preview.type === "research" && (
                  <div className="grid gap-3.5">
                    <p className="text-xs text-muted">{stageCase.preview.scope}</p>
                    <div className="grid gap-3">
                      {stageCase.preview.angles.map(angle => (
                        <div key={angle.heading} className="rounded-xl border border-line bg-canvas/80 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-[14px] font-semibold text-ink">{angle.heading}</h3>
                            <span className="rounded-full bg-elevated px-2.5 py-0.5 text-[11px] text-muted">{angle.audience}</span>
                          </div>
                          <p className="mt-2 text-[13px] font-medium text-text">{angle.hook}</p>
                          <p className="mt-1 text-xs leading-relaxed text-muted">{angle.reason}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {stageCase.preview.type === "draft" && (
                  <div className="grid gap-4">
                    <div className="grid gap-1.5 rounded-xl border border-line bg-canvas/80 p-3.5 text-xs">
                      <span className="font-medium text-muted">{t("landing.titleDiffLabel")}</span>
                      <div className="rounded-md bg-error-bg px-2.5 py-1 text-error-ink line-through">
                        − {stageCase.preview.previousTitle}
                      </div>
                      <div className="rounded-md bg-success-bg px-2.5 py-1 font-medium text-success-ink">
                        + {stageCase.preview.refinedTitle}
                      </div>
                    </div>
                    <article className="grid gap-3 rounded-xl border border-line bg-canvas/80 p-5 text-[14px] leading-[1.85] text-text">
                      <h3 className="text-[18px] font-bold tracking-[-0.02em] text-ink">{stageCase.preview.refinedTitle}</h3>
                      {stageCase.preview.body.map(paragraph => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                      <div className="flex flex-wrap gap-1.5 pt-1 text-xs">
                        {stageCase.preview.tags.map(tag => (
                          <span key={tag} className="rounded-md border border-line-soft bg-elevated px-2 py-0.5 text-text">{tag}</span>
                        ))}
                      </div>
                    </article>
                  </div>
                )}

                {stageCase.preview.type === "cover" && (
                  <div className="grid gap-4">
                    <p className="text-[13px] leading-relaxed text-muted">{stageCase.preview.direction}</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {stageCase.preview.candidates.map(candidate => (
                        <div
                          key={candidate.label}
                          className={`flex flex-col overflow-hidden rounded-xl border bg-canvas/80 ${
                            candidate.selected ? "border-accent shadow-[0_0_0_3px_var(--accent-soft)]" : "border-line"
                          }`}
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-elevated">
                            <Image src={ART_MAP[stageCase.artKey]} alt={candidate.label} fill sizes="220px" className="object-cover" />
                            {candidate.selected && (
                              <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-white">
                                <Check size={11} aria-hidden="true" /> {t("landing.selectedForEdit")}
                              </span>
                            )}
                          </div>
                          <div className="grid gap-1 p-3">
                            <span className="text-[11px] font-medium text-muted">{candidate.label}</span>
                            <p className="text-[13px] font-semibold leading-snug text-ink">“{candidate.headline}”</p>
                            <p className="text-[11px] leading-relaxed text-muted">{candidate.style}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities — Hairline Architectural Grid (no generic icon-in-box cards) */}
        <section id="capabilities" className="scroll-mt-20 border-t border-line-soft py-20">
          <div className="mb-12 grid gap-4 md:grid-cols-[1fr_1.1fr] md:items-end">
            <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[32px]">
              {t("landing.capabilitiesTitle")}
            </h2>
            <p className="text-[15px] leading-[1.75] text-muted">
              {t("landing.capabilitiesSubtitle")}
            </p>
          </div>

          <div className="grid grid-cols-1 divide-y divide-line-soft border-y border-line-soft sm:grid-cols-2 sm:divide-y-0">
            {bundle.capabilities.map(({ iconKey, title, description }, index) => {
              const Icon = CAPABILITY_ICONS[iconKey];
              const isRight = index % 2 === 1;
              const isBottom = index >= 2;
              return (
                <article
                  key={title}
                  className={`flex flex-col gap-3 py-8 sm:px-8 ${isRight ? "sm:border-l sm:border-line-soft" : "sm:pl-0"} ${isBottom ? "sm:border-t sm:border-line-soft" : ""}`}
                >
                  <div className="flex items-center gap-2.5 text-ink">
                    <Icon size={18} className="shrink-0 text-accent-ink" aria-hidden="true" />
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-ink">{title}</h3>
                  </div>
                  <p className="max-w-[48ch] text-[14px] leading-[1.75] text-muted">{description}</p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Workflow — Continuous Pipeline Rail */}
        <section id="workflow" className="scroll-mt-20 border-t border-line-soft py-20">
          <div className="mb-12 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[30px]">
              {t("landing.workflowTitle")}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-6">
            {bundle.workflowSteps.map((item, idx) => (
              <div key={item.step} className="relative flex flex-col gap-3 border-t border-line pt-6">
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-full border border-accent/40 bg-accent-soft px-2 font-mono text-xs font-semibold text-accent-ink">
                    {item.step}
                  </span>
                  {idx < bundle.workflowSteps.length - 1 && (
                    <ArrowRight size={15} className="hidden text-line-strong md:block" aria-hidden="true" />
                  )}
                </div>
                <h3 className="mt-1 text-[17px] font-semibold text-ink">{item.title}</h3>
                <p className="text-[14px] leading-[1.75] text-muted">{item.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="pt-4">
          <div
            className="relative overflow-hidden rounded-3xl border border-line bg-surface p-8 sm:p-12"
            onPointerMove={event => moveSpotlight(ctaSpotlightRef, event)}
            onPointerLeave={() => hideSpotlight(ctaSpotlightRef)}
          >
            <div ref={ctaSpotlightRef} className="light-table-spotlight" aria-hidden="true" />
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-accent/10 blur-3xl" aria-hidden="true" />
            <div className="relative flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
              <div className="max-w-[540px]">
                <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[28px]">
                  {t("landing.ctaTitle")}
                </h2>
                <p className="mt-2.5 text-[14px] leading-relaxed text-muted">
                  {account
                    ? t("landing.ctaAuthed", { email: account.email })
                    : t("landing.ctaGuest")}
                </p>
              </div>
              {account ? (
                <Button type="button" variant="primary" className="min-h-[44px] shrink-0 rounded-full px-6" onClick={onEnterWorkspace}>
                  {t("landing.enterCreatorWorkspace")}
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              ) : (
                <Button type="button" variant="primary" className="min-h-[44px] shrink-0 rounded-full px-6" onClick={onOpenLogin}>
                  {t("landing.loginCreatorWorkspace")}
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line-soft bg-rail/60">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-4 px-5 py-7 text-xs text-muted sm:px-8">
          <div className="flex items-center gap-3">
            <Brand className="text-[17px]" />
            <span>·</span>
            <span>{t("landing.footerTagline")}</span>
          </div>
          <div className="flex items-center gap-5">
            <button type="button" className="transition-colors hover:text-ink" onClick={account ? onEnterWorkspace : onOpenLogin}>
              {account ? t("landing.backToWorkspace") : t("landing.footerWorkspaceLabel")}
            </button>
            {!account && (
              <button type="button" className="transition-colors hover:text-ink" onClick={onOpenLogin}>
                {t("landing.accountLogin")}
              </button>
            )}
          </div>
        </div>
      </footer>

      <Dialog open={Boolean(activeCase)} onOpenChange={open => { if (!open) setActiveCaseId(null); }}>
        <DialogContent className="flex max-h-[86dvh] w-[min(680px,calc(100%-24px))] flex-col overflow-hidden rounded-2xl border border-line bg-surface p-0 shadow-[0_24px_72px_var(--shadow)]">
          {activeCase && (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-line-soft px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-line bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-ink">
                      {activeCase.kindLabel}
                    </span>
                    <span className="text-xs text-muted">{activeCase.badge}</span>
                  </div>
                  <DialogTitle className="mt-2 text-lg font-bold tracking-[-0.02em] text-ink">
                    {activeCase.title}
                  </DialogTitle>
                  <DialogDescription className="mt-1 text-xs leading-relaxed text-muted">
                    {activeCase.summary}
                  </DialogDescription>
                </div>
                <DialogClose asChild>
                  <Button type="button" variant="ghost" className="h-9 w-9 shrink-0 p-0" aria-label={t("landing.closeShowcase")} tooltip={t("common.close")}>
                    <X size={18} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              <div className="grid gap-4 overflow-y-auto px-5 py-4 sm:px-6">
                <div className="rounded-xl border border-line-soft bg-canvas p-3.5 text-xs">
                  <span className="font-semibold text-muted">{t("landing.creatorPromptLabel")}</span>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink">“{activeCase.prompt}”</p>
                </div>

                {activeCase.preview.type === "research" && (
                  <div className="grid gap-3">
                    <p className="text-[13px] text-muted">{activeCase.preview.scope}</p>
                    {activeCase.preview.angles.map(angle => (
                      <div key={angle.heading} className="rounded-xl border border-line bg-canvas p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-[14px] font-semibold text-ink">{angle.heading}</h4>
                          <span className="rounded-full bg-elevated px-2.5 py-0.5 text-[11px] text-muted">{angle.audience}</span>
                        </div>
                        <p className="mt-2 text-[13px] font-medium text-text">{angle.hook}</p>
                        <p className="mt-1.5 text-xs leading-relaxed text-muted">{angle.reason}</p>
                      </div>
                    ))}
                  </div>
                )}

                {activeCase.preview.type === "draft" && (
                  <div className="grid gap-3">
                    <div className="grid gap-1.5 rounded-xl border border-line bg-canvas p-3.5 text-xs">
                      <span className="font-semibold text-muted">{t("landing.titleDiffLabel")}</span>
                      <div className="rounded bg-error-bg px-2.5 py-1 text-error-ink line-through">
                        − {activeCase.preview.previousTitle}
                      </div>
                      <div className="rounded bg-success-bg px-2.5 py-1 text-success-ink">
                        + {activeCase.preview.refinedTitle}
                      </div>
                    </div>
                    <article className="grid gap-2.5 rounded-xl border border-line bg-canvas p-4 text-[14px] leading-[1.8] text-text">
                      {activeCase.preview.body.map(paragraph => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                      <div className="mt-1 flex flex-wrap gap-1.5 pt-1 text-xs text-muted">
                        {activeCase.preview.tags.map(tag => (
                          <span key={tag} className="rounded-md bg-elevated px-2 py-0.5 text-text">{tag}</span>
                        ))}
                      </div>
                    </article>
                  </div>
                )}

                {activeCase.preview.type === "cover" && (
                  <div className="grid gap-3">
                    <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-line bg-elevated">
                      <Image src={ART_MAP[activeCase.artKey]} alt={activeCase.title} fill sizes="600px" className="object-cover" />
                    </div>
                    <p className="text-[13px] leading-relaxed text-muted">{activeCase.preview.direction}</p>
                    <div className="grid gap-2.5">
                      {activeCase.preview.candidates.map(candidate => (
                        <div
                          key={candidate.label}
                          className={`rounded-xl border bg-canvas p-3.5 ${candidate.selected ? "border-accent" : "border-line"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-text">{candidate.label}</span>
                            {candidate.selected && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-white">
                                <Check size={11} aria-hidden="true" /> {t("landing.selectedForEdit")}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[14px] font-semibold text-ink">“{candidate.headline}”</p>
                          <p className="mt-1 text-xs text-muted">{candidate.style}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-soft px-5 py-3.5 sm:px-6">
                <Button type="button" variant="outline" onClick={() => setActiveCaseId(null)}>
                  {t("landing.continueBrowsing")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => {
                    const nextPrompt = activeCase.prompt;
                    setActiveCaseId(null);
                    onSubmitPrompt(nextPrompt);
                  }}
                >
                  {activeCase.ctaLabel}
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
