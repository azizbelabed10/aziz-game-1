import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Mail,
  Radio,
  RefreshCw,
  Rss,
  Save,
  Send,
} from 'lucide-react';
import type {
  AutonomousNewsStatusPayload,
  NewsletterEdition,
  ScrapedStreamArticle,
} from '../types/gaming';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import { NEWS_PLATFORM_OPTIONS } from '../utils/gamingNews';
import { useLanguage } from '../contexts/LanguageContext';
import { translatePlatformLabel } from '../utils/i18n';
import {
  DEFAULT_AUTONOMOUS_NEWS_CONFIG,
  validateEmailRecipientList,
  validatePublicWebhookUrl,
} from '../utils/newsAutomation';

function formatShortTime(iso: string | null, lang: 'en' | 'ar' = 'en'): string {
  if (!iso) return lang === 'ar' ? 'ليس بعد' : 'Not yet';
  try {
    return new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA' : [], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function categoryLabel(
  category: ScrapedStreamArticle['category'],
  lang: 'en' | 'ar' = 'en'
): {
  text: string;
  colorClass: string;
} {
  if (category === 'freebie') {
    return {
      text: lang === 'ar' ? 'مجانية / هدية' : 'FREEBIE / DROP',
      colorClass: 'text-[#10B981]',
    };
  }
  if (category === 'patch') {
    return {
      text: lang === 'ar' ? 'تحديث / بث حي' : 'PATCH / LIVE OPS',
      colorClass: 'text-[#00D4FF]',
    };
  }
  return {
    text: lang === 'ar' ? 'عاجل' : 'BREAKING',
    colorClass: 'text-amber-300',
  };
}

export const AutonomousNewsletterPanel: React.FC = () => {
  const { language, t } = useLanguage();
  const isAr = language === 'ar';
  const [statusData, setStatusData] = useState<AutonomousNewsStatusPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(
    null
  );

  // Editable config draft
  const [enabled, setEnabled] = useState(DEFAULT_AUTONOMOUS_NEWS_CONFIG.enabled);
  const [intervalMinutes, setIntervalMinutes] = useState(
    DEFAULT_AUTONOMOUS_NEWS_CONFIG.scrapeIntervalMinutes
  );
  const [autoDistribute, setAutoDistribute] = useState(
    DEFAULT_AUTONOMOUS_NEWS_CONFIG.autoDistribute
  );
  const [platformFocus, setPlatformFocus] = useState(
    DEFAULT_AUTONOMOUS_NEWS_CONFIG.platformFocus
  );
  const [telegramTarget, setTelegramTarget] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [emailInput, setEmailInput] = useState('');

  const [selectedEditionId, setSelectedEditionId] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'md' | 'txt' | null>(null);

  const applyPayload = useCallback((payload: AutonomousNewsStatusPayload) => {
    setStatusData(payload);
    setEnabled(payload.config.enabled);
    setIntervalMinutes(payload.config.scrapeIntervalMinutes);
    setAutoDistribute(payload.config.autoDistribute);
    setPlatformFocus(payload.config.platformFocus);
    setTelegramTarget(payload.config.telegramTarget);
    setWebhookUrl(payload.config.webhookUrl);
    setEmailInput(payload.config.emailRecipients.join(', '));
    setSelectedEditionId((prev) => {
      if (prev && payload.editions.some((e) => e.id === prev)) return prev;
      return payload.editions[0]?.id ?? null;
    });
  }, []);

  const loadStatus = useCallback(async () => {
    setIsLoading(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<
        AutonomousNewsStatusPayload & { error?: string }
      >('/api/news/autonomous/status');
      if (!res.ok) {
        setNotice({
          kind: 'error',
          text:
            data.error ||
            (isAr
              ? 'تعذر تحميل حالة جامع كلوي التلقائي.'
              : 'Could not load Chloe autonomous scraper status.'),
        });
        return;
      }
      applyPayload(data);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة تحميل حالة الجامع التلقائي.'
            : 'Timed out loading autonomous scraper status.'
          : isAr
            ? 'خطأ في الشبكة أثناء تحميل حالة الجامع التلقائي.'
            : 'Network error loading autonomous scraper status.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [applyPayload, isAr]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const hookCheck = validatePublicWebhookUrl(webhookUrl);
    if (!hookCheck.valid) {
      setNotice({
        kind: 'error',
        text: hookCheck.error || (isAr ? 'رابط Webhook غير صالح.' : 'Invalid webhook URL.'),
      });
      return;
    }

    const recipients = validateEmailRecipientList(emailInput);

    setIsSaving(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<
        AutonomousNewsStatusPayload & { error?: string }
      >('/api/news/autonomous/config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-radahn-lang': language,
        },
        body: JSON.stringify({
          enabled,
          scrapeIntervalMinutes: intervalMinutes,
          autoDistribute,
          platformFocus,
          telegramTarget: telegramTarget.trim(),
          webhookUrl: hookCheck.normalized,
          emailRecipients: recipients,
        }),
      });
      if (!res.ok) {
        setNotice({
          kind: 'error',
          text:
            data.error ||
            (isAr
              ? 'فشل حفظ إعدادات الجامع التلقائي.'
              : 'Failed to save autonomous scraper configuration.'),
        });
        return;
      }
      applyPayload(data);
      setNotice({
        kind: 'success',
        text: isAr
          ? 'تم حفظ إعدادات الجامع التلقائي وقنوات توزيع النشرة.'
          : 'Autonomous scraper & newsletter distribution channels saved.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة حفظ الإعدادات.'
            : 'Saving configuration timed out.'
          : isAr
            ? 'خطأ في الشبكة أثناء حفظ الإعدادات.'
            : 'Network error saving scraper settings.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunNow = async (distribute: boolean) => {
    setNotice(null);
    const hookCheck = validatePublicWebhookUrl(webhookUrl);
    if (!hookCheck.valid) {
      setNotice({
        kind: 'error',
        text: hookCheck.error || (isAr ? 'رابط Webhook غير صالح.' : 'Invalid webhook URL.'),
      });
      return;
    }

    setIsRunning(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<
        AutonomousNewsStatusPayload & {
          error?: string;
          compiledEdition?: NewsletterEdition | null;
        }
      >('/api/news/autonomous/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          forceCompile: true,
          distribute,
          language,
          configOverride: {
            enabled,
            scrapeIntervalMinutes: intervalMinutes,
            autoDistribute,
            platformFocus,
            telegramTarget: telegramTarget.trim(),
            webhookUrl: hookCheck.normalized,
            emailRecipients: validateEmailRecipientList(emailInput),
          },
        }),
      });
      if (!res.ok) {
        setNotice({
          kind: 'error',
          text: data.error || (isAr ? 'فشل تشغيل الجامع الخلفي.' : 'Background scraper run failed.'),
        });
        return;
      }
      applyPayload(data);
      if (data.compiledEdition?.id) {
        setSelectedEditionId(data.compiledEdition.id);
      }
      setNotice({
        kind: 'success',
        text: distribute
          ? isAr
            ? `تم فحص ${data.totalArticlesScanned} مقالاً، وتجميع العدد #${data.compiledEdition?.editionNumber ?? ''}، وتشغيل التوزيع للقنوات.`
            : `Scraped ${data.totalArticlesScanned} articles, compiled Edition #${data.compiledEdition?.editionNumber ?? ''}, and ran channel distribution.`
          : isAr
            ? `تم فحص ${data.totalArticlesScanned} مقالاً مباشراً وتجميع العدد #${data.compiledEdition?.editionNumber ?? ''}.`
            : `Scraped ${data.totalArticlesScanned} live articles and compiled Edition #${data.compiledEdition?.editionNumber ?? ''}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة فحص البث المباشر — يرجى إعادة المحاولة.'
            : 'Live stream scrape timed out — please retry.'
          : isAr
            ? 'خطأ في الشبكة أثناء تشغيل الجامع التلقائي.'
            : 'Network error running autonomous scraper.',
      });
    } finally {
      setIsRunning(false);
    }
  };

  const activeEdition =
    statusData?.editions.find((ed) => ed.id === selectedEditionId) ??
    statusData?.editions[0] ??
    null;

  const handleCopyEdition = async (kind: 'md' | 'txt') => {
    if (!activeEdition) return;
    const text = kind === 'md' ? activeEdition.markdownBody : activeEdition.textBody;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2000);
    } catch {
      setNotice({
        kind: 'error',
        text: isAr ? 'حظر المتصفح النسخ إلى الحافظة.' : 'Clipboard write blocked by browser.',
      });
    }
  };

  const handleDownloadHtml = () => {
    if (!activeEdition) return;
    const blob = new Blob([activeEdition.htmlBody], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `radahn-pulse-edition-${activeEdition.editionNumber}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const recentArticles = statusData?.recentStreamArticles ?? [];
  const editions = statusData?.editions ?? [];

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[360px_1fr] lg:items-start">
      {/* Left Column: Scraper Engine & Distribution Channels */}
      <aside
        aria-label={t.scraperEngineTitle}
        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <Rss className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-white">
              {t.scraperEngineTitle}
            </h2>
          </div>
          <span className="font-mono text-[11px] font-medium text-[#10B981]">
            {enabled
              ? `${isAr ? 'مفعل' : 'ON'} · ${intervalMinutes}${isAr ? 'د' : 'm'}`
              : isAr
                ? 'متوقف'
                : 'PAUSED'}
          </span>
        </div>

        {/* Live Telemetry Summary */}
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-2.5">
            <div className="text-[11px] text-slate-400">{t.streamsScanned}</div>
            <div
              data-testid="autonomous-articles-count"
              className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white"
            >
              {statusData?.totalArticlesScanned ?? 0} {t.articlesUnit}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-2.5">
            <div className="text-[11px] text-slate-400">{t.editionsCompiled}</div>
            <div
              data-testid="autonomous-editions-count"
              className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#00D4FF]"
            >
              {editions.length} {t.issuesUnit}
            </div>
          </div>
        </div>

        <div className="mt-2 rounded-xl border border-white/[0.06] bg-[#090B10] px-3 py-2 text-[11px] text-slate-400 tabular-nums">
          <div>
            {t.lastSweep}: {formatShortTime(statusData?.lastScrapedAt ?? null, language)}
          </div>
          <div>
            {t.nextSweep}:{' '}
            {enabled
              ? formatShortTime(statusData?.nextScrapeAt ?? null, language)
              : isAr
                ? 'متوقف مؤقتاً'
                : 'Paused'}
          </div>
        </div>

        <form onSubmit={handleSaveConfig} className="mt-4 space-y-3">
          <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-xl border border-white/[0.08] bg-[#090B10] px-3 text-xs text-slate-200">
            <span>{t.enableBgScraper}</span>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#00D4FF]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="auto-scrape-interval"
                className="block text-[11px] font-medium text-slate-300"
              >
                {t.intervalMin}
              </label>
              <select
                id="auto-scrape-interval"
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-2.5 text-xs text-white focus:border-[#00D4FF] focus:outline-none"
              >
                <option value={5}>{isAr ? 'كل 5 دقائق' : 'Every 5 min'}</option>
                <option value={15}>{isAr ? 'كل 15 دقيقة' : 'Every 15 min'}</option>
                <option value={30}>{isAr ? 'كل 30 دقيقة' : 'Every 30 min'}</option>
                <option value={60}>{isAr ? 'كل ساعة' : 'Hourly'}</option>
                <option value={360}>{isAr ? 'كل 6 ساعات' : 'Every 6 hrs'}</option>
                <option value={720}>{isAr ? 'كل 12 ساعة' : 'Every 12 hrs'}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="auto-platform-focus"
                className="block text-[11px] font-medium text-slate-300"
              >
                {t.platformFocus}
              </label>
              <select
                id="auto-platform-focus"
                value={platformFocus}
                onChange={(e) => setPlatformFocus(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-2.5 text-xs text-white focus:border-[#00D4FF] focus:outline-none"
              >
                {NEWS_PLATFORM_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {translatePlatformLabel(opt, language)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-xl border border-white/[0.08] bg-[#090B10] px-3 text-xs text-slate-200">
            <span>{t.autoDistributeEditions}</span>
            <input
              type="checkbox"
              checked={autoDistribute}
              onChange={(e) => setAutoDistribute(e.target.checked)}
              className="h-4 w-4 accent-[#10B981]"
            />
          </label>

          <div>
            <label
              htmlFor="auto-telegram-target"
              className="block text-[11px] font-medium text-slate-300"
            >
              {t.telegramChannelOptional}
            </label>
            <input
              id="auto-telegram-target"
              type="text"
              value={telegramTarget}
              onChange={(e) => setTelegramTarget(e.target.value)}
              placeholder={isAr ? '@channel أو Chat ID الرقمي' : '@channel or numeric Chat ID'}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
            />
            {statusData && !statusData.gateway.telegramConfigured && (
              <p className="mt-1 text-[10px] leading-relaxed text-amber-300">
                {isAr
                  ? 'ملاحظة: التوزيع التلقائي على تيليجرام يتطلب إضافة TELEGRAM_BOT_TOKEN في الإعدادات > Secrets.'
                  : 'Note: Autonomous Telegram push requires TELEGRAM_BOT_TOKEN in Settings > Secrets.'}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="auto-webhook-url"
              className="block text-[11px] font-medium text-slate-300"
            >
              {t.webhookUrlOptional}
            </label>
            <input
              id="auto-webhook-url"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/..."
              className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="auto-email-recipients"
              className="block text-[11px] font-medium text-slate-300"
            >
              {t.emailSubscribersLabel}
            </label>
            <input
              id="auto-email-recipients"
              type="text"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="player@squad.gg, news@guild.org"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#090B10] px-4 text-xs font-semibold text-white transition-colors hover:border-[#00D4FF]/50 hover:text-[#00D4FF] disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{isSaving ? t.savingSettings : t.saveAutomationSettings}</span>
          </button>
        </form>

        <div className="mt-3 grid grid-cols-1 gap-2 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleRunNow(false)}
            data-testid="autonomous-scrape-compile-btn"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:opacity-60 cursor-pointer"
          >
            {isRunning ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{isRunning ? t.compiling : t.scrapeCompileNow}</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleRunNow(true)}
            data-testid="autonomous-compile-distribute-btn"
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#0D1E1A] px-4 text-xs font-semibold text-[#10B981] transition-colors hover:bg-[#10B981]/20 disabled:opacity-60 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.compileDistribute}</span>
          </button>
        </div>

        {notice && (
          <div
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
              notice.kind === 'error'
                ? 'border-rose-500/40 bg-[#1B1014] text-rose-200'
                : notice.kind === 'success'
                  ? 'border-[#10B981]/40 bg-[#0A1F18] text-emerald-200'
                  : 'border-[#00D4FF]/40 bg-[#0B1C28] text-sky-200'
            }`}
          >
            {notice.text}
          </div>
        )}
      </aside>

      {/* Right Column: Compiled Newsletter Reader + Live Scraped Stream */}
      <div className="min-w-0 space-y-5">
        {/* Newsletter Archive & Reader */}
        <section
          aria-label={t.compiledEditionsTitle}
          className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-white">
                  {t.compiledEditionsTitle}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-400">{t.compiledEditionsSubtitle}</p>
            </div>

            {activeEdition && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyEdition('md')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-xs font-medium text-slate-200 hover:border-[#00D4FF]/45 hover:text-white cursor-pointer"
                >
                  {copiedType === 'md' ? (
                    <Check className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[#00D4FF]" aria-hidden="true" />
                  )}
                  <span>{copiedType === 'md' ? t.copied : t.copyMarkdown}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadHtml}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-xs font-medium text-slate-200 hover:border-[#10B981]/45 hover:text-[#10B981] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.exportHtml}</span>
                </button>
              </div>
            )}
          </div>

          {editions.length > 1 && (
            <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
              {editions.map((ed) => {
                const active = activeEdition?.id === ed.id;
                return (
                  <button
                    key={ed.id}
                    type="button"
                    onClick={() => setSelectedEditionId(ed.id)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border border-[#00D4FF]/45 bg-[#182232] text-[#00D4FF]'
                        : 'border border-white/10 bg-[#090B10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {isAr ? `العدد #${ed.editionNumber}` : `Issue #${ed.editionNumber}`} ·{' '}
                    {formatShortTime(ed.compiledAt, language)}
                  </button>
                );
              })}
            </div>
          )}

          {isLoading && !statusData ? (
            <div className="py-10 text-center text-xs text-slate-400">
              {isAr ? 'جارٍ تحميل أرشيف نشرات كلوي...' : 'Loading Chloe newsletter archive...'}
            </div>
          ) : !activeEdition ? (
            <div
              data-testid="empty-newsletter-state"
              className="mt-4 rounded-xl border border-white/[0.06] bg-[#090B10] p-6 text-center"
            >
              <p className="text-sm font-medium text-white">{t.noEditionsTitle}</p>
              <p className="mt-1 text-xs text-slate-400">{t.noEditionsSubtitle}</p>
            </div>
          ) : (
            <article
              data-testid="active-newsletter-edition"
              className="mt-4 space-y-4 rounded-xl border border-white/[0.08] bg-[#090B10] p-4 sm:p-5"
            >
              <header className="border-b border-white/[0.08] pb-3">
                <div className="text-[11px] font-mono font-semibold text-[#00D4FF]">
                  {isAr ? `العدد #${activeEdition.editionNumber}` : `EDITION #${activeEdition.editionNumber}`} ·{' '}
                  {translatePlatformLabel(activeEdition.platformFocus, language)} ·{' '}
                  {formatShortTime(activeEdition.compiledAt, language)}
                </div>
                <h3 className="mt-1 font-display text-lg font-semibold text-white">
                  {activeEdition.subject}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                  {activeEdition.introBrief}
                </p>
              </header>

              {[
                { title: t.breakingNewsReleases, list: activeEdition.breakingAndReleases },
                { title: t.patchNotesMeta, list: activeEdition.patchNotes },
                { title: t.freebiesDrops, list: activeEdition.freebiesAndDrops },
              ]
                .filter((sec) => sec.list.length > 0)
                .map((sec) => (
                  <div key={sec.title} className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#10B981]">
                      {sec.title}
                    </h4>
                    <ul className="space-y-2">
                      {sec.list.map((art) => (
                        <li
                          key={art.url}
                          className="rounded-xl border border-white/[0.06] bg-[#11151E] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                            <span className="font-medium text-[#00D4FF]">
                              {art.sourceName} · {translatePlatformLabel(art.platformHint, language)}
                            </span>
                            <a
                              href={art.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-300 hover:text-[#00D4FF]"
                            >
                              <span>{t.sourceLink}</span>
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          </div>
                          <div className="mt-1 text-sm font-semibold text-white">{art.title}</div>
                          {art.summary && (
                            <p className="mt-1 text-xs leading-relaxed text-slate-300">
                              {art.summary}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}

              {activeEdition.deliveryLog.length > 0 && (
                <div className="border-t border-white/[0.08] pt-3">
                  <div className="text-xs font-semibold text-slate-300">{t.deliveryLogTitle}</div>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {activeEdition.deliveryLog.map((entry, idx) => (
                      <li
                        key={`${entry.channel}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#11151E] px-3 py-2"
                      >
                        <span className="font-mono uppercase text-slate-200">
                          {entry.channel} · {entry.target}
                        </span>
                        <span
                          className={
                            entry.status === 'sent'
                              ? 'text-[#10B981]'
                              : entry.status === 'failed'
                                ? 'text-rose-300'
                                : 'text-[#00D4FF]'
                          }
                        >
                          {entry.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          )}
        </section>

        {/* Live Scraped Stream Feed */}
        <section
          aria-label={t.monitoredStreamsTitle}
          className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
        >
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-white">
                {t.monitoredStreamsTitle} ({recentArticles.length})
              </h2>
            </div>
            <span className="text-[11px] text-slate-400">
              {isAr ? 'مصادر RSS و Atom متعددة' : 'Multi-source RSS & Atom'}
            </span>
          </div>

          {recentArticles.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">
              {isAr
                ? 'شغّل مسحاً مباشراً لاستعراض تدفقات الأخبار الفورية.'
                : 'Run a scrape sweep to inspect incoming real-time stream entries.'}
            </p>
          ) : (
            <ul className="mt-3 max-h-[340px] space-y-2 overflow-y-auto pe-1">
              {recentArticles.slice(0, 15).map((art) => {
                const badge = categoryLabel(art.category, language);
                return (
                  <li
                    key={art.url}
                    className="rounded-xl border border-white/[0.06] bg-[#090B10] px-3.5 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-400">
                        <span className={badge.colorClass}>{badge.text}</span> · {art.sourceName} ·{' '}
                        {translatePlatformLabel(art.platformHint, language)}
                      </span>
                      <a
                        href={art.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#00D4FF] hover:underline"
                      >
                        <span>{isAr ? 'فتح' : 'Open'}</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                    <div className="mt-1 text-xs font-medium text-white">{art.title}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
