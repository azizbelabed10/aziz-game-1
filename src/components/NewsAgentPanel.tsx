import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Loader2,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  Wrench,
} from 'lucide-react';
import type {
  GamingNewsPulse,
  NewsAgentFocus,
  NewsAgentMessage,
  NewsAgentSessionState,
} from '../types/gaming';
import {
  appendNewsAgentTurn,
  createDefaultNewsAgentState,
  formatNewsAgentLines,
  formatNewsFocusLabel,
  parseNewsAgentInlineSegments,
} from '../utils/newsAgent';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import { useLanguage } from '../contexts/LanguageContext';

interface NewsAgentPanelProps {
  agentState: NewsAgentSessionState;
  onUpdateState: (next: NewsAgentSessionState) => void;
  cachedPulse: GamingNewsPulse | null;
  pendingQuery?: string | null;
  onConsumePendingQuery?: () => void;
  playingVoiceId?: string | null;
  loadingVoiceId?: string | null;
  onSpeakText?: (id: string, text: string) => void;
}

const FOCUS_OPTIONS: Array<{
  id: NewsAgentFocus;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'all', icon: Radio },
  { id: 'patches', icon: Wrench },
  { id: 'releases', icon: Clock },
  { id: 'freebies', icon: Gift },
  { id: 'meta', icon: AlertTriangle },
];

const QUICK_PROMPTS_EN: Array<{
  label: string;
  focus: NewsAgentFocus;
  prompt: string;
}> = [
  {
    label: 'Translate latest patch notes',
    focus: 'patches',
    prompt:
      'Summarize the latest major patch updates into 3-5 concrete gameplay impact bullets (buffs, nerfs, fixes, crashes).',
  },
  {
    label: 'Expiring freebies & drops',
    focus: 'freebies',
    prompt:
      'What active free games (Epic, PS Plus, Game Pass), redeem codes, or Twitch Drops are expiring soonest right now?',
  },
  {
    label: 'Server outages & releases',
    focus: 'releases',
    prompt:
      'Check for any active game server outages, scheduled maintenance windows, open betas, or confirmed release updates right now.',
  },
  {
    label: 'Breaking meta & bug alerts',
    focus: 'meta',
    prompt:
      'Flag any breaking post-update crashes, server lag spikes, or sudden competitive meta shifts happening right now.',
  },
];

const QUICK_PROMPTS_AR: Array<{
  label: string;
  focus: NewsAgentFocus;
  prompt: string;
}> = [
  {
    label: 'ترجمة أحدث ملاحظات التحديثات',
    focus: 'patches',
    prompt:
      'لخّص أحدث التحديثات الرئيسية في 3 إلى 5 نقاط عملية تركز على التأثير الفعلي في اللعب (تقويات، إضعافات، إصلاحات، أعطال).',
  },
  {
    label: 'المجانيات والهدايا التي تنتهي قريباً',
    focus: 'freebies',
    prompt:
      'ما الألعاب المجانية النشطة حالياً (Epic أو PS Plus أو Game Pass) أو أكواد الاسترداد أو هدايا Twitch Drops التي ستنتهي قريباً؟',
  },
  {
    label: 'أعطال الخوادم ومواعيد الإصدار',
    focus: 'releases',
    prompt:
      'افحص أي أعطال حالية في خوادم الألعاب، أو فترات صيانة مجدولة، أو نسخ بيتا مفتوحة، أو مواعيد إصدار مؤكدة الآن.',
  },
  {
    label: 'تنبيهات الميتا والأعطال العاجلة',
    focus: 'meta',
    prompt:
      'نبّهني إلى أي أعطال مفاجئة بعد التحديثات، أو بطء في الخوادم، أو تغيرات حادة في الميتا التنافسية حالياً.',
  },
];

function renderNewsAgentText(content: string, hideActionDeadlineLine = false): React.ReactNode {
  const lines = formatNewsAgentLines(content);
  return (
    <div className="space-y-2">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={lineIdx} className="h-1" />;
        }
        if (
          hideActionDeadlineLine &&
          /^(?:[-*]\s*)?(?:\*\*)?(?:Action\s*\/\s*Deadline|الإجراء\s*\/\s*الموعد النهائي)[^:]*:/i.test(
            trimmed
          )
        ) {
          return null;
        }
        const segments = parseNewsAgentInlineSegments(trimmed);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, segIdx) =>
              seg.bold ? (
                <strong key={segIdx} className="font-semibold text-white">
                  {seg.text}
                </strong>
              ) : seg.italic ? (
                <em key={segIdx} className="italic text-slate-100">
                  {seg.text}
                </em>
              ) : (
                <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

export const NewsAgentPanel: React.FC<NewsAgentPanelProps> = ({
  agentState,
  onUpdateState,
  cachedPulse,
  pendingQuery,
  onConsumePendingQuery,
  playingVoiceId,
  loadingVoiceId,
  onSpeakText,
}) => {
  const { language, t } = useLanguage();
  const isAr = language === 'ar';
  const [promptInput, setPromptInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const agentStateRef = useRef(agentState);
  agentStateRef.current = agentState;

  useEffect(() => {
    const el = feedContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [agentState.messages.length, isSending]);

  const pulseHeadlines = useMemo(() => {
    if (!cachedPulse?.items?.length) return [];
    return cachedPulse.items.map((item) => `${item.rank}. ${item.headline} — ${item.summary}`);
  }, [cachedPulse]);

  const handleCopy = async (id: string, text: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok && typeof document !== 'undefined') {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 2000);
    }
  };

  const sendIntelRequest = useCallback(
    async (overrideText?: string, overrideFocus?: NewsAgentFocus) => {
      const currentState = agentStateRef.current;
      const text = (overrideText ?? promptInput).trim();
      if (!text || isSending) return;

      const activeFocus = overrideFocus ?? currentState.focusMode;
      setErrorMsg(null);
      if (!overrideText) setPromptInput('');

      const userMsg: NewsAgentMessage = {
        id: `na-user-${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };

      setIsSending(true);
      try {
        const { res, data } = await fetchJsonWithTimeout<{
          error?: string;
          replyText?: string;
          actionDeadline?: string;
          focusUsed?: NewsAgentFocus;
          sources?: GamingNewsPulse['sources'];
          isOutOfLane?: boolean;
          kind?: string;
          isOffTopic?: boolean;
        }>('/api/news-agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            focusMode: activeFocus,
            gameOrPlatformFilter: currentState.gameOrPlatformFilter,
            pulseHeadlines,
            history: currentState.messages.slice(-4).map((m) => ({
              role: m.role,
              content: m.content,
            })),
          }),
        });

        if (!res.ok) {
          setErrorMsg(
            data.error ||
              (isAr ? 'تعذر الوصول إلى كلوي حالياً.' : 'Unable to reach Chloe right now.')
          );
          return;
        }

        const agentMsg: NewsAgentMessage = {
          id: `na-agent-${Date.now()}`,
          role: 'agent',
          content:
            data.replyText ||
            (isAr
              ? '**العنوان / الملخص:** شارك أي لعبة أو باتش أو منصة مع كلوي للحصول على معلومات البث الحي الموثقة.'
              : '**Headline / TL;DR:** Share a game, patch, or platform with Chloe for verified live-ops intel.'),
          actionDeadline: data.actionDeadline || undefined,
          focusUsed: data.focusUsed || activeFocus,
          sources: Array.isArray(data.sources) ? data.sources : undefined,
          isOutOfLane: Boolean(data.isOutOfLane),
          isRefusal: data.kind === 'refusal' || Boolean(data.isOffTopic),
          timestamp: new Date().toISOString(),
        };

        const nextState = appendNewsAgentTurn(currentState, userMsg, agentMsg, {
          focusMode: activeFocus,
        });
        onUpdateState(nextState);
      } catch (err) {
        setErrorMsg(
          isAbortOrTimeoutError(err)
            ? isAr
              ? 'انتهت مهلة كلوي — يرجى إعادة المحاولة.'
              : 'Chloe timed out — please retry.'
            : isAr
              ? 'خطأ في الشبكة أثناء التواصل مع كلوي.'
              : 'Network error reaching Chloe.'
        );
      } finally {
        setIsSending(false);
      }
    },
    [isAr, isSending, onUpdateState, promptInput, pulseHeadlines]
  );

  useEffect(() => {
    if (pendingQuery && pendingQuery.trim()) {
      const q = pendingQuery.trim();
      onConsumePendingQuery?.();
      void sendIntelRequest(q, 'all');
    }
  }, [onConsumePendingQuery, pendingQuery, sendIntelRequest]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendIntelRequest();
  };

  const quickPrompts = isAr ? QUICK_PROMPTS_AR : QUICK_PROMPTS_EN;

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[310px_1fr] lg:items-start">
      {/* Live Ops Scope & Focus Sidebar */}
      <aside
        aria-label={isAr ? 'ضوابط البث الحي لكلوي' : 'Chloe Live Ops Controls'}
        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-white">
              {isAr ? 'رادار البث الحي' : 'Live Ops Radar'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onUpdateState(createDefaultNewsAgentState())}
            aria-label={t.reset}
            title={isAr ? 'مسح المحادثة وإعادة الضبط' : 'Clear chat and reset scope'}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.reset}</span>
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="news-agent-scope"
              className="block text-xs font-medium text-slate-300"
            >
              {isAr ? 'تصفية اللعبة أو المنصة (اختياري)' : 'Game or Platform Filter (Optional)'}
            </label>
            <input
              id="news-agent-scope"
              type="text"
              value={agentState.gameOrPlatformFilter}
              onChange={(e) =>
                onUpdateState({
                  ...agentState,
                  gameOrPlatformFilter: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={
                isAr ? 'مثال: Helldivers 2 أو Epic Store أو PS5' : 'e.g. Helldivers 2, Epic Store, PS5'
              }
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300">
              {isAr ? 'مسار التركيز الإخباري' : 'Intel Focus Lane'}
            </span>
            <div
              role="group"
              aria-label={isAr ? 'مسار التركيز الإخباري' : 'Live Ops Intel Focus Lane'}
              className="mt-2 grid grid-cols-1 gap-1.5"
            >
              {FOCUS_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = agentState.focusMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateState({
                        ...agentState,
                        focusMode: opt.id,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className={`flex min-h-[40px] items-center gap-2.5 rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-[#00D4FF]/45 bg-[#182232] text-[#00D4FF]'
                        : 'border-white/[0.06] bg-[#090B10] text-slate-300 hover:border-white/15 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{formatNewsFocusLabel(opt.id, language)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-white/[0.08] pt-3.5 text-xs leading-relaxed text-slate-400">
            <div className="flex items-center gap-1.5 font-medium text-slate-200">
              <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
              <span>{isAr ? 'قواعد التحقق الصارمة' : 'Strict Verification Rules'}</span>
            </div>
            <p className="mt-1">
              {isAr
                ? 'بيانات رسمية وتقارير موثقة فقط. يتم استبعاد التسريبات غير المؤكدة إلا إذا طلبتها صراحةً وتُوسم بـ [شائعة غير مؤكدة].'
                : 'Official notes & verified reports only. Unconfirmed leaks are excluded unless you ask for them and tagged [UNVERIFIED RUMOR].'}
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile-First Scannable Live Ops Feed */}
      <div className="flex min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              {t.chloeTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {[
                formatNewsFocusLabel(agentState.focusMode, language),
                agentState.gameOrPlatformFilter.trim() ||
                  (isAr ? 'كل الألعاب والمنصات' : 'All Games & Platforms'),
                isAr ? 'موجزات محددة بالوقت' : 'Time-Aware Briefs',
              ].join(' · ')}
            </p>
          </div>
        </div>

        {/* Message List */}
        <div
          ref={feedContainerRef}
          aria-live="polite"
          className="mt-4 max-h-[480px] space-y-4 overflow-y-auto pe-1"
        >
          {agentState.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const displayContent =
              msg.id === 'news-agent-welcome' ? t.chloeWelcome : msg.content;
            const voiceId = `news-agent-${msg.id}`;
            const isPlayingThis = playingVoiceId === voiceId;
            const isLoadingThis = loadingVoiceId === voiceId;
            const isCopied = copiedId === msg.id;
            const cleanPlainText = displayContent
              .replace(/\*\*([^*]+)\*\*/g, '$1')
              .replace(/\*([^*]+)\*/g, '$1');

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-ee-sm border border-[#00D4FF]/30 bg-[#0D1E28] px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[78%]">
                    {displayContent}
                  </div>
                </div>
              );
            }

            if (msg.isRefusal) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    data-testid="news-agent-refusal"
                    className="max-w-[88%] rounded-2xl rounded-es-sm border border-amber-500/35 bg-[#16130E] px-4 py-3 text-sm font-medium text-amber-100 sm:max-w-[78%]"
                  >
                    {displayContent}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-start">
                <div
                  data-testid="news-agent-assistant-msg"
                  className="w-full max-w-[96%] rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#090B10] p-4 text-sm text-slate-200 sm:max-w-[92%]"
                >
                  {msg.actionDeadline && (
                    <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-[#16130E] px-3 py-2 text-xs leading-relaxed text-amber-100 tabular-nums">
                      <Clock
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <span>
                        <strong className="font-semibold text-amber-200">
                          {isAr ? 'الإجراء / الموعد النهائي:' : 'Action / Deadline:'}
                        </strong>{' '}
                        {msg.actionDeadline}
                      </span>
                    </div>
                  )}

                  {renderNewsAgentText(displayContent, Boolean(msg.actionDeadline))}

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 border-t border-white/[0.06] pt-2.5">
                      <span className="block text-[11px] font-medium text-slate-400">
                        {t.verifiedSources}
                      </span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {msg.sources.slice(0, 4).map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] max-w-full items-center gap-1 rounded-lg border border-white/10 bg-[#11151E] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-[#00D4FF]/45 hover:text-[#00D4FF]"
                          >
                            <span className="max-w-[190px] truncate">{src.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {onSpeakText && (
                      <button
                        type="button"
                        onClick={() => onSpeakText(voiceId, cleanPlainText)}
                        aria-label={isPlayingThis ? t.stopAudio : t.listen}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isPlayingThis
                            ? 'border-[#00D4FF]/50 bg-[#00D4FF]/15 text-[#00D4FF]'
                            : 'border-white/10 bg-[#11151E] text-slate-300 hover:border-[#00D4FF]/40 hover:text-white'
                        }`}
                      >
                        {isLoadingThis ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D4FF]" aria-hidden="true" />
                            <span>{t.generatingAudio}</span>
                          </>
                        ) : isPlayingThis ? (
                          <>
                            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>{t.stopAudio}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5 text-[#00D4FF]" aria-hidden="true" />
                            <span>{t.listen}</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, cleanPlainText)}
                      aria-label={t.copy}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#11151E] px-3 text-xs font-medium text-slate-300 hover:border-[#00D4FF]/40 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                          <span className="text-[#10B981]">{t.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          <span>{t.copy}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {isSending && (
            <div className="flex justify-start">
              <div className="rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#090B10] px-4 py-3 text-xs font-medium text-slate-300">
                {isAr
                  ? 'جارٍ التحقق من ملاحظات التحديثات الرسمية وحالة الخوادم والهدايا...'
                  : 'Verifying official patch notes, server status & expiring drops...'}
              </div>
            </div>
          )}
        </div>

        {/* Quick Intel Actions */}
        {agentState.messages.length <= 1 && !isSending && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {quickPrompts.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void sendIntelRequest(item.prompt, item.focus)}
                className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#090B10] px-3 py-2 text-start text-xs font-medium text-slate-200 transition-colors hover:border-[#00D4FF]/40 hover:text-white cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-500/40 bg-[#1B1014] px-3.5 py-2.5 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Prompt Input */}
        <form
          onSubmit={handleSubmit}
          className="mt-4 flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#090B10] p-1.5"
        >
          <Radio className="ms-2.5 h-4 w-4 shrink-0 text-[#00D4FF]" aria-hidden="true" />
          <label htmlFor="news-agent-input" className="sr-only">
            {t.askChloe}
          </label>
          <input
            id="news-agent-input"
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={t.chloeInputPlaceholder}
            disabled={isSending}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-2 text-sm text-white placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={!promptInput.trim() || isSending}
            aria-label={t.askChloe}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{isAr ? 'جلب الأخبار' : 'Get Intel'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
