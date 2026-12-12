import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Globe,
  Loader2,
  Mail,
  Newspaper,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Square,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  DailyNewsScheduleConfig,
  GamingNewsPulse,
  NewsAgentSessionState,
  TelegramDiscoveredChat,
  TelegramGatewayInfo,
} from '../types/gaming';
import { AutonomousNewsletterPanel } from './AutonomousNewsletterPanel';
import { NewsAgentPanel } from './NewsAgentPanel';
import { useLanguage } from '../contexts/LanguageContext';
import { translatePlatformLabel } from '../utils/i18n';
import {
  NEWS_AUTO_REFRESH_HOURS,
  NEWS_PLATFORM_OPTIONS,
  type NewsPlatformFilter,
  buildNewsBriefingScript,
  formatNewsRefreshCountdown,
} from '../utils/gamingNews';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import {
  DEFAULT_SCHEDULE_TIME,
  PRESET_SCHEDULE_TIMES,
  buildTelegramTargetUrl,
  formatLastRunSummary,
  getNextRunLabel,
  isBotPushCompatibleTarget,
  isValidTimeSlot,
  normalizeSendTimes,
  normalizeTelegramTarget,
} from '../utils/newsSchedule';

interface GamingNewsViewProps {
  cachedPulse: GamingNewsPulse | null;
  onSavePulse: (pulse: GamingNewsPulse) => void;
  autoRefreshEnabled: boolean;
  onToggleAutoRefresh: () => void;
  isLoadingPulse: boolean;
  pulseError: string | null;
  onFetchPulse: (targetPlatform: NewsPlatformFilter | string, forceRefresh?: boolean) => Promise<void>;
  agentState: NewsAgentSessionState;
  onUpdateAgentState: (next: NewsAgentSessionState) => void;
  playingVoiceId: string | null;
  loadingVoiceId: string | null;
  onSpeakText: (id: string, text: string) => void;
}

type NewsViewMode = 'pulse' | 'agent' | 'newsletter';

const RANK_BADGES = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'] as const;
const SCHEDULE_STORAGE_KEY = 'gsa_news_daily_schedule_telegram_v1';

function detectBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function loadLocalSchedule(): DailyNewsScheduleConfig | null {
  try {
    const raw = window.localStorage.getItem(SCHEDULE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyNewsScheduleConfig;
    return {
      ...parsed,
      sendTimes: normalizeSendTimes(parsed.sendTimes),
    };
  } catch {
    return null;
  }
}

function saveLocalSchedule(cfg: DailyNewsScheduleConfig) {
  try {
    window.localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage errors
  }
}

function formatFetchedTime(iso: string, lang: 'en' | 'ar' = 'en'): string {
  try {
    const dt = new Date(iso);
    return dt.toLocaleString(lang === 'ar' ? 'ar-SA' : [], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return lang === 'ar' ? 'الآن' : 'Just now';
  }
}

export const GamingNewsView: React.FC<GamingNewsViewProps> = ({
  cachedPulse,
  onSavePulse,
  autoRefreshEnabled,
  onToggleAutoRefresh,
  isLoadingPulse,
  pulseError,
  onFetchPulse,
  agentState,
  onUpdateAgentState,
  playingVoiceId,
  loadingVoiceId,
  onSpeakText,
}) => {
  const { language, t } = useLanguage();
  const isAr = language === 'ar';
  const browserTimeZone = useMemo(() => detectBrowserTimeZone(), []);
  const initialLocalSchedule = useMemo(() => loadLocalSchedule(), []);

  const [viewMode, setViewMode] = useState<NewsViewMode>('pulse');
  const [pulseSearchQuery, setPulseSearchQuery] = useState('');
  const [pendingAgentQuery, setPendingAgentQuery] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState<NewsPlatformFilter>(
    (cachedPulse?.platformFilter as NewsPlatformFilter) ||
      (initialLocalSchedule?.platformFilter as NewsPlatformFilter) ||
      'All Platforms'
  );
  const [pulse, setPulse] = useState<GamingNewsPulse | null>(cachedPulse);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isLoading = isLoadingPulse;
  const error = pulseError;
  const [copied, setCopied] = useState(false);

  const [schedule, setSchedule] = useState<DailyNewsScheduleConfig>(() => ({
    enabled: initialLocalSchedule?.enabled ?? false,
    telegramTarget: initialLocalSchedule?.telegramTarget ?? '',
    platformFilter: initialLocalSchedule?.platformFilter ?? 'All Platforms',
    sendTimes: normalizeSendTimes(initialLocalSchedule?.sendTimes ?? [DEFAULT_SCHEDULE_TIME]),
    timeZone: initialLocalSchedule?.timeZone || browserTimeZone,
    lastDispatchedSlotKeys: initialLocalSchedule?.lastDispatchedSlotKeys ?? [],
    lastDispatchedAt: initialLocalSchedule?.lastDispatchedAt,
    lastDeliveryStatus: initialLocalSchedule?.lastDeliveryStatus ?? 'idle',
    lastDeliveryDetail: initialLocalSchedule?.lastDeliveryDetail,
    lastDispatch: initialLocalSchedule?.lastDispatch ?? null,
  }));

  const [telegramInput, setTelegramInput] = useState<string>(
    initialLocalSchedule?.telegramTarget ?? ''
  );
  const [sendTimes, setSendTimes] = useState<string[]>(() =>
    normalizeSendTimes(initialLocalSchedule?.sendTimes ?? [DEFAULT_SCHEDULE_TIME])
  );
  const [customTimeInput, setCustomTimeInput] = useState<string>('18:00');
  const [gatewayInfo, setGatewayInfo] = useState<TelegramGatewayInfo>({
    configured: false,
    provider: 'none',
  });
  const [discoveredChats, setDiscoveredChats] = useState<TelegramDiscoveredChat[]>([]);
  const [discoveringChats, setDiscoveringChats] = useState(false);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [runningDispatchNow, setRunningDispatchNow] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState<{
    kind: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (cachedPulse) {
      setPulse(cachedPulse);
      setNowMs(Date.now());
    }
  }, [cachedPulse]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchLivePulse = useCallback(
    async (targetPlatform: NewsPlatformFilter, forceRefresh = false) => {
      await onFetchPulse(targetPlatform, forceRefresh);
    },
    [onFetchPulse]
  );

  // Sync schedule state with backend on mount
  useEffect(() => {
    let active = true;
    const syncSchedule = async () => {
      try {
        const res = await fetch('/api/news/schedule');
        if (!res.ok) return;
        const data = (await res.json()) as {
          schedule: DailyNewsScheduleConfig;
          gateway: TelegramGatewayInfo;
        };
        if (!active) return;

        setGatewayInfo(data.gateway);
        const serverHasConfig = Boolean(data.schedule?.telegramTarget || data.schedule?.enabled);
        const localSaved = loadLocalSchedule();

        if (serverHasConfig) {
          const normalized = {
            ...data.schedule,
            sendTimes: normalizeSendTimes(data.schedule.sendTimes),
          };
          setSchedule(normalized);
          setTelegramInput(normalized.telegramTarget || data.gateway?.defaultChatId || '');
          setSendTimes(normalized.sendTimes);
          saveLocalSchedule(normalized);

          if (normalized.lastDispatch?.items?.length === 5 && !cachedPulse) {
            setPulse((prev) =>
              prev ?? {
                platformFilter: normalized.lastDispatch!.platformFilter,
                fetchedAt: normalized.lastDispatch!.dispatchedAt,
                items: normalized.lastDispatch!.items,
                digestMessage: normalized.lastDispatch!.digestMessage,
                sources: [],
              }
            );
          }
        } else if (localSaved && (localSaved.enabled || localSaved.telegramTarget)) {
          const putRes = await fetch('/api/news/schedule', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'x-radahn-lang': language,
            },
            body: JSON.stringify({
              enabled: localSaved.enabled,
              telegramTarget: localSaved.telegramTarget,
              platformFilter: localSaved.platformFilter || 'All Platforms',
              sendTimes: normalizeSendTimes(localSaved.sendTimes),
              timeZone: localSaved.timeZone || browserTimeZone,
            }),
          });
          if (putRes.ok && active) {
            const putData = (await putRes.json()) as {
              schedule: DailyNewsScheduleConfig;
              gateway: TelegramGatewayInfo;
            };
            setSchedule(putData.schedule);
            setSendTimes(normalizeSendTimes(putData.schedule.sendTimes));
            setGatewayInfo(putData.gateway);
          }
        } else if (data.gateway?.defaultChatId) {
          setTelegramInput((prev) => prev || data.gateway.defaultChatId || '');
        }
      } catch {
        // Ignore transient sync errors
      }
    };
    void syncSchedule();
    return () => {
      active = false;
    };
  }, [browserTimeZone, cachedPulse, language]);

  const persistScheduleUpdate = useCallback(
    async (
      nextEnabled: boolean,
      nextTelegramRaw: string,
      nextTimes: string[],
      statusFeedback?: string
    ) => {
      const targetCheck = normalizeTelegramTarget(nextTelegramRaw);
      if (nextEnabled && !targetCheck.valid) {
        setScheduleNotice({
          kind: 'error',
          text:
            targetCheck.error ||
            (isAr
              ? 'أدخل اسم مستخدم تيليجرام صحيح (@username) أو رقم هاتف أو معرف المحادثة.'
              : 'Enter a valid Telegram @username, phone number, or numeric Chat ID.'),
        });
        return;
      }

      const normalizedTimes = normalizeSendTimes(nextTimes);
      setScheduleSaving(true);
      setScheduleNotice(null);
      try {
        const res = await fetch('/api/news/schedule', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-radahn-lang': language,
          },
          body: JSON.stringify({
            enabled: nextEnabled,
            telegramTarget: targetCheck.valid ? targetCheck.normalized : nextTelegramRaw.trim(),
            platformFilter,
            sendTimes: normalizedTimes,
            timeZone: browserTimeZone,
            language,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setScheduleNotice({
            kind: 'error',
            text:
              data.error ||
              (isAr
                ? 'تعذر تحديث إعدادات جدولة تيليجرام.'
                : 'Could not update Telegram schedule settings.'),
          });
          return;
        }

        const saved = {
          ...(data.schedule as DailyNewsScheduleConfig),
          sendTimes: normalizeSendTimes(data.schedule?.sendTimes),
        };
        setSchedule(saved);
        setTelegramInput(saved.telegramTarget || '');
        setSendTimes(saved.sendTimes);
        setGatewayInfo(data.gateway as TelegramGatewayInfo);
        saveLocalSchedule(saved);

        if (nextEnabled) {
          if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            void Notification.requestPermission().catch(() => undefined);
          }
          setScheduleNotice({
            kind: 'success',
            text:
              statusFeedback ||
              (isAr
                ? `تم تفعيل وكيل تيليجرام التلقائي لـ ${saved.telegramTarget} يومياً الساعة ${saved.sendTimes.join('، ')} (${saved.timeZone}).`
                : `Telegram Auto-Agent armed for ${saved.telegramTarget} daily at ${saved.sendTimes.join(', ')} (${saved.timeZone}).`),
          });
        } else if (statusFeedback) {
          setScheduleNotice({ kind: 'info', text: statusFeedback });
        }
      } catch {
        setScheduleNotice({
          kind: 'error',
          text: isAr
            ? 'خطأ في الشبكة أثناء حفظ إعدادات جدولة تيليجرام.'
            : 'Network error while saving Telegram schedule settings.',
        });
      } finally {
        setScheduleSaving(false);
      }
    },
    [browserTimeZone, isAr, language, platformFilter]
  );

  const handleRunDispatchNow = useCallback(
    async (
      overrideTelegram?: string,
      scheduledSlot = 'manual',
      slotKey?: string,
      isAutoScheduled = false
    ) => {
      const targetTelegram = (overrideTelegram ?? telegramInput).trim();
      const targetCheck = normalizeTelegramTarget(targetTelegram);
      if (!targetCheck.valid) {
        setScheduleNotice({
          kind: 'error',
          text:
            targetCheck.error ||
            (isAr
              ? 'أدخل اسم مستخدم تيليجرام صحيح (@username) أو رقم هاتف أو معرف المحادثة أولاً.'
              : 'Enter a valid Telegram @username, phone number, or numeric Chat ID first.'),
        });
        return;
      }

      setRunningDispatchNow(true);
      setScheduleNotice(null);
      try {
        const { res, data } = await fetchJsonWithTimeout<{
          error?: string;
          schedule?: DailyNewsScheduleConfig;
          pulse?: GamingNewsPulse;
          gateway?: TelegramGatewayInfo;
        }>('/api/news/schedule/run-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telegramTarget: targetCheck.normalized,
            platformFilter,
            sendTimes,
            timeZone: browserTimeZone,
            scheduledSlot,
            slotKey,
            language,
          }),
        });
        if (!res.ok || !data.schedule || !data.pulse) {
          setScheduleNotice({
            kind: 'error',
            text:
              data.error ||
              (isAr
                ? 'تعذر تنفيذ الإرسال الفوري لتيليجرام حالياً.'
                : 'Unable to execute immediate Telegram dispatch right now.'),
          });
          return;
        }

        const updatedSchedule = {
          ...(data.schedule as DailyNewsScheduleConfig),
          sendTimes: normalizeSendTimes(data.schedule?.sendTimes),
        };
        const freshPulse = data.pulse as GamingNewsPulse;
        setSchedule(updatedSchedule);
        setTelegramInput(updatedSchedule.telegramTarget || '');
        setSendTimes(updatedSchedule.sendTimes);
        setGatewayInfo(data.gateway as TelegramGatewayInfo);
        saveLocalSchedule(updatedSchedule);
        setPulse(freshPulse);
        onSavePulse(freshPulse);

        const noticeKind: 'success' | 'info' | 'error' =
          updatedSchedule.lastDeliveryStatus === 'sent_via_api'
            ? 'success'
            : updatedSchedule.lastDeliveryStatus === 'failed'
              ? 'error'
              : 'info';

        setScheduleNotice({
          kind: noticeKind,
          text:
            updatedSchedule.lastDeliveryDetail ||
            (isAr
              ? 'تم تجهيز أهم 5 عناوين ألعاب للإرسال عبر تيليجرام.'
              : 'Top 5 hot headlines prepared for Telegram.'),
        });

        if (
          isAutoScheduled &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(
              isAr
                ? `RADAHN · موجز تيليجرام ${scheduledSlot} جاهز`
                : `RADAHN · ${scheduledSlot} Telegram Pulse Ready`,
              {
                body:
                  updatedSchedule.lastDeliveryDetail ||
                  (isAr
                    ? 'أهم 5 أخبار عاجلة جاهزة للإرسال على تيليجرام.'
                    : 'Top 5 hot news ready for Telegram.'),
              }
            );
          } catch {
            // Ignore notification errors in restricted contexts
          }
        }
      } catch (err) {
        setScheduleNotice({
          kind: 'error',
          text: isAbortOrTimeoutError(err)
            ? isAr
              ? 'انتهت مهلة الإرسال — يرجى إعادة المحاولة.'
              : 'Dispatch timed out — please retry.'
            : isAr
              ? 'خطأ في الشبكة أثناء إرسال أهم 5 أخبار لتيليجرام.'
              : 'Network error while dispatching Top 5 Hot News to Telegram.',
        });
      } finally {
        setRunningDispatchNow(false);
      }
    },
    [browserTimeZone, isAr, language, onSavePulse, platformFilter, sendTimes, telegramInput]
  );

  const handleDiscoverChats = async () => {
    setDiscoveringChats(true);
    setScheduleNotice(null);
    try {
      const { res, data } = await fetchJsonWithTimeout<{
        error?: string;
        chats?: TelegramDiscoveredChat[];
      }>('/api/news/telegram/discover-chats', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-radahn-lang': language,
        },
        body: JSON.stringify({ language }),
      });
      if (!res.ok) {
        setScheduleNotice({
          kind: 'error',
          text:
            data.error ||
            (isAr
              ? 'تعذر فحص محادثات البوت الآن.'
              : 'Could not inspect bot chats right now.'),
        });
        return;
      }
      const found = Array.isArray(data.chats) ? data.chats : [];
      setDiscoveredChats(found);
      if (found.length === 0) {
        setScheduleNotice({
          kind: 'info',
          text: isAr
            ? `لم تصل رسائل بعد إلى البوت${gatewayInfo.botUsername ? ` (@${gatewayInfo.botUsername})` : ''}. أرسل /start للبوت على تيليجرام ثم اضغط اكتشاف مرة أخرى.`
            : `No recent chats found for your bot${gatewayInfo.botUsername ? ` (@${gatewayInfo.botUsername})` : ''}. Send /start to your bot in Telegram, then click Detect again.`,
        });
      } else if (found.length === 1) {
        setTelegramInput(found[0].chatId);
        setScheduleNotice({
          kind: 'success',
          text: isAr
            ? `تم العثور على معرف المحادثة وتعبئته تلقائياً: ${found[0].title} (${found[0].chatId})`
            : `Detected and selected Chat ID: ${found[0].title} (${found[0].chatId})`,
        });
      }
    } catch {
      setScheduleNotice({
        kind: 'error',
        text: isAr
          ? 'خطأ في الشبكة أثناء البحث عن معرف Chat ID.'
          : 'Network error while discovering Telegram Chat IDs.',
      });
    } finally {
      setDiscoveringChats(false);
    }
  };

  // Authoritative server schedule tick every 30s while open so UI mirrors autonomous server dispatches without racing
  useEffect(() => {
    if (!schedule.enabled || runningDispatchNow) return;
    let active = true;
    const pollServerTick = async () => {
      try {
        const res = await fetch('/api/news/schedule/tick', { method: 'POST' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          dispatchedCount?: number;
          schedule?: DailyNewsScheduleConfig;
          gateway?: TelegramGatewayInfo;
        };
        if (data.gateway) {
          setGatewayInfo(data.gateway);
        }
        if (data.schedule) {
          const normalized = {
            ...data.schedule,
            sendTimes: normalizeSendTimes(data.schedule.sendTimes),
          };
          setSchedule(normalized);
          saveLocalSchedule(normalized);
          if ((data.dispatchedCount ?? 0) > 0 && normalized.lastDispatch) {
            setScheduleNotice({
              kind:
                normalized.lastDeliveryStatus === 'sent_via_api'
                  ? 'success'
                  : normalized.lastDeliveryStatus === 'failed'
                    ? 'error'
                    : 'info',
              text: normalized.lastDeliveryDetail || '',
            });
            if (normalized.lastDispatch.items?.length) {
              const freshPulse: GamingNewsPulse = {
                platformFilter: normalized.lastDispatch.platformFilter,
                fetchedAt: normalized.lastDispatch.dispatchedAt,
                language,
                items: normalized.lastDispatch.items,
                digestMessage: normalized.lastDispatch.digestMessage,
                sources: [],
              };
              setPulse(freshPulse);
              onSavePulse(freshPulse);
            }
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    const timer = window.setInterval(() => {
      void pollServerTick();
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [language, onSavePulse, runningDispatchNow, schedule.enabled]);

  const handleToggleDailyAgent = () => {
    const nextEnabled = !schedule.enabled;
    void persistScheduleUpdate(
      nextEnabled,
      telegramInput,
      sendTimes,
      nextEnabled
        ? undefined
        : isAr
          ? 'تم إيقاف الإرسال التلقائي المجدول على تيليجرام مؤقتاً.'
          : 'Scheduled Telegram auto-dispatch paused.'
    );
  };

  const handleAddTimeSlot = (candidateTime: string) => {
    if (!isValidTimeSlot(candidateTime)) return;
    const nextTimes = normalizeSendTimes([...sendTimes, candidateTime]);
    setSendTimes(nextTimes);
    if (schedule.enabled) {
      void persistScheduleUpdate(
        true,
        telegramInput,
        nextTimes,
        `Added ${candidateTime} · Daily Telegram schedule: ${nextTimes.join(', ')}.`
      );
    }
  };

  const handleRemoveTimeSlot = (slotToRemove: string) => {
    if (sendTimes.length <= 1) return;
    const nextTimes = normalizeSendTimes(sendTimes.filter((t) => t !== slotToRemove));
    setSendTimes(nextTimes);
    if (schedule.enabled) {
      void persistScheduleUpdate(
        true,
        telegramInput,
        nextTimes,
        `Updated daily Telegram schedule: ${nextTimes.join(', ')}.`
      );
    }
  };

  const handlePlatformChange = (nextPlatform: NewsPlatformFilter) => {
    setPlatformFilter(nextPlatform);
    void fetchLivePulse(nextPlatform, false);
  };

  const handleCopyDigest = async () => {
    if (!pulse?.digestMessage) return;
    try {
      await navigator.clipboard.writeText(pulse.digestMessage);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const telegramShareHref = useMemo(() => {
    if (!pulse?.digestMessage) return 'https://t.me/';
    return buildTelegramTargetUrl(telegramInput, pulse.digestMessage);
  }, [pulse?.digestMessage, telegramInput]);

  const voiceId = `news-pulse-${platformFilter}`;
  const isPlayingBriefing = playingVoiceId === voiceId;
  const isLoadingBriefing = loadingVoiceId === voiceId;
  const nextRunText = useMemo(
    () => getNextRunLabel({ ...schedule, sendTimes }, new Date(nowMs), language),
    [language, nowMs, schedule, sendTimes]
  );

  const botCompatibility = useMemo(
    () => (telegramInput.trim() ? isBotPushCompatibleTarget(telegramInput) : null),
    [telegramInput]
  );

  const nextAutoRefreshCountdown = useMemo(
    () => formatNewsRefreshCountdown(pulse?.fetchedAt, nowMs, undefined, language),
    [language, nowMs, pulse?.fetchedAt]
  );

  return (
    <div className="mx-auto max-w-6xl px-4 pt-5 pb-24 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-amber-400" aria-hidden="true" />
            <h1 className="font-display text-xl font-semibold text-white sm:text-2xl">
              {t.newsTitle}
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">{t.newsSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleAutoRefresh}
            aria-pressed={autoRefreshEnabled}
            data-testid="news-autorefresh-toggle"
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoRefreshEnabled
                ? 'border-[#10B981]/40 bg-[#0A1F18] text-emerald-200 hover:border-[#10B981]/60'
                : 'border-white/10 bg-[#11151E] text-slate-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <Clock
              className={`h-4 w-4 ${autoRefreshEnabled ? 'text-[#10B981]' : 'text-slate-400'}`}
              aria-hidden="true"
            />
            <span>{autoRefreshEnabled ? t.autoRefresh12hOn : t.autoRefresh12hOff}</span>
          </button>

          {pulse && pulse.items.length > 0 && (
            <button
              type="button"
              onClick={() => onSpeakText(voiceId, buildNewsBriefingScript(pulse.items, language))}
              aria-label={isPlayingBriefing ? t.stopBriefing : t.listenBriefing}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPlayingBriefing
                  ? 'border-[#00D4FF]/50 bg-[#00D4FF]/15 text-[#00D4FF]'
                  : 'border-white/10 bg-[#11151E] text-slate-200 hover:border-[#00D4FF]/40 hover:text-white'
              }`}
            >
              {isLoadingBriefing ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#00D4FF]" aria-hidden="true" />
              ) : isPlayingBriefing ? (
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
              )}
              <span>{isPlayingBriefing ? t.stopBriefing : t.listenBriefing}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLoading}
            onClick={() => fetchLivePulse(platformFilter, true)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#00D4FF] px-4 py-2 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isLoading ? t.scanningLiveNews : t.refreshLiveNews}</span>
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label={t.newsTitle}
        className="mt-4 flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#11151E] p-1.5 sm:inline-flex sm:w-auto sm:flex-nowrap sm:gap-1 sm:p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'pulse'}
          onClick={() => setViewMode('pulse')}
          className={`inline-flex min-h-[38px] shrink-0 grow items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer sm:min-h-[40px] sm:grow-0 sm:gap-2 sm:px-3.5 ${
            viewMode === 'pulse'
              ? 'bg-[#182232] text-[#00D4FF]'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Newspaper className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t.top5PulseTab}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'agent'}
          onClick={() => setViewMode('agent')}
          className={`inline-flex min-h-[38px] shrink-0 grow items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer sm:min-h-[40px] sm:grow-0 sm:gap-2 sm:px-3.5 ${
            viewMode === 'agent'
              ? 'bg-[#182232] text-[#00D4FF]'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t.chloeLiveOpsTab}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'newsletter'}
          onClick={() => setViewMode('newsletter')}
          className={`inline-flex min-h-[38px] shrink-0 grow items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer sm:min-h-[40px] sm:grow-0 sm:gap-2 sm:px-3.5 ${
            viewMode === 'newsletter'
              ? 'bg-[#182232] text-[#10B981]'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t.chloeNewsletterTab}</span>
        </button>
      </div>

      {viewMode === 'agent' ? (
        <NewsAgentPanel
          agentState={agentState}
          onUpdateState={onUpdateAgentState}
          cachedPulse={pulse}
          pendingQuery={pendingAgentQuery}
          onConsumePendingQuery={() => setPendingAgentQuery(null)}
          playingVoiceId={playingVoiceId}
          loadingVoiceId={loadingVoiceId}
          onSpeakText={onSpeakText}
        />
      ) : viewMode === 'newsletter' ? (
        <AutonomousNewsletterPanel />
      ) : (
        <>
          {/* Platform Filter Tabs */}
          <div
            role="tablist"
            aria-label={t.platformFocus}
            className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-1"
          >
            {NEWS_PLATFORM_OPTIONS.map((platform) => {
              const active = platformFilter === platform;
              return (
                <button
                  key={platform}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={isLoading}
                  onClick={() => handlePlatformChange(platform)}
                  className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border border-[#00D4FF]/40 bg-[#182232] text-[#00D4FF]'
                      : 'border border-white/[0.06] bg-[#11151E] text-slate-300 hover:text-white'
                  }`}
                >
                  {translatePlatformLabel(platform, language)}
                </button>
              );
            })}
          </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-[#1A140B] px-4 py-3 text-xs text-amber-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => fetchLivePulse(platformFilter, true)}
            className="min-h-[36px] rounded-lg border border-amber-400/40 px-3 font-semibold text-amber-100 hover:bg-amber-500/15 cursor-pointer"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_400px]">
        {/* Top 5 Headlines Column */}
        <div className="space-y-4">
          {isLoading && !pulse ? (
            <div className="space-y-3" aria-label={t.scanningLiveNews}>
              {[1, 2, 3, 4, 5].map((n) => (
                <div
                  key={n}
                  className="animate-pulse rounded-2xl border border-white/[0.08] bg-[#11151E] p-5"
                >
                  <div className="h-4 w-2/3 rounded bg-white/10" />
                  <div className="mt-3 h-3 w-full rounded bg-white/5" />
                  <div className="mt-2 h-3 w-4/5 rounded bg-white/5" />
                </div>
              ))}
            </div>
          ) : pulse && pulse.items.length > 0 ? (
            <>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <label htmlFor="news-pulse-search-input" className="sr-only">
                  {isAr ? 'تصفية عناوين الأخبار أو اسأل كلوي' : 'Filter news headlines or ask Chloe'}
                </label>
                <input
                  id="news-pulse-search-input"
                  type="text"
                  value={pulseSearchQuery}
                  onChange={(e) => setPulseSearchQuery(e.target.value)}
                  placeholder={
                    isAr
                      ? 'تصفية فورية للعناوين أو الألعاب أو المواضيع...'
                      : 'Instant filter headlines, games, or topics...'
                  }
                  className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#11151E] py-2 ps-10 pe-10 text-xs text-white placeholder:text-slate-400 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
                />
                {pulseSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setPulseSearchQuery('')}
                    aria-label={t.clear}
                    className="absolute end-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Newspaper className="h-3.5 w-3.5 text-[#00D4FF]" aria-hidden="true" />
                  {isAr ? 'أهم 5 أخبار' : 'Top 5 Stories'} ·{' '}
                  {translatePlatformLabel(pulse.platformFilter, language)}
                </span>
                <div
                  data-testid="news-refresh-status"
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums"
                >
                  <span>
                    {isAr ? 'آخر تحديث' : 'Updated'} {formatFetchedTime(pulse.fetchedAt, language)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={autoRefreshEnabled ? 'text-[#10B981]' : 'text-slate-400'}>
                    {autoRefreshEnabled
                      ? isAr
                        ? `التحديث القادم خلال ${nextAutoRefreshCountdown}`
                        : `Next auto-refresh in ${nextAutoRefreshCountdown}`
                      : isAr
                        ? `تم إيقاف التحديث كل ${NEWS_AUTO_REFRESH_HOURS}س`
                        : `${NEWS_AUTO_REFRESH_HOURS}h auto-refresh paused`}
                  </span>
                </div>
              </div>

              {(() => {
                const q = pulseSearchQuery.trim().toLowerCase();
                const visibleItems = q
                  ? pulse.items.filter((item) =>
                      `${item.headline} ${item.summary}`.toLowerCase().includes(q)
                    )
                  : pulse.items;

                if (visibleItems.length === 0) {
                  return (
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-6 text-center">
                      <p className="text-sm font-medium text-slate-200">
                        {isAr
                          ? `لا يوجد خبر في أهم 5 أخبار يطابق "${pulseSearchQuery.trim()}".`
                          : `No Top 5 Pulse story matches “${pulseSearchQuery.trim()}”.`}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        {isAr
                          ? 'اسأل كلوي لفحص التحديثات والأخبار الموثقة لهذه اللعبة أو الموضوع فوراً.'
                          : 'Ask Chloe to scan verified live-ops intel for this game or topic immediately.'}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPendingAgentQuery(
                              isAr
                                ? `أحدث الأخبار والتحديثات الموثقة حول ${pulseSearchQuery.trim()}`
                                : `Latest verified news, patches, or updates for ${pulseSearchQuery.trim()}`
                            );
                            setViewMode('agent');
                          }}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] cursor-pointer"
                        >
                          <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isAr
                              ? `اسأل كلوي عن "${pulseSearchQuery.trim()}"`
                              : `Ask Chloe about “${pulseSearchQuery.trim()}”`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPulseSearchQuery('')}
                          className="inline-flex min-h-[42px] items-center rounded-xl border border-white/10 bg-[#090B10] px-4 text-xs font-medium text-slate-200 hover:border-white/25 hover:text-white cursor-pointer"
                        >
                          {t.clear}
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="space-y-3">
                    {visibleItems.map((item) => (
                      <article
                        key={`${item.rank}-${item.headline}`}
                        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-5 transition-colors hover:border-[#00D4FF]/30"
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className="mt-0.5 text-lg leading-none select-none"
                            aria-hidden="true"
                          >
                            {RANK_BADGES[item.rank - 1] ?? `${item.rank}.`}
                          </span>
                          <div className="min-w-0 flex-1">
                            <h2 className="font-display text-base font-semibold leading-snug text-white">
                              {item.headline}
                            </h2>
                            <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                              {item.summary}
                            </p>
                            <div className="mt-2.5 flex justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingAgentQuery(
                                    isAr
                                      ? `أعطني تفاصيل البث الحي الموثقة وأي مواعيد نهائية مهمة لـ: "${item.headline}"`
                                      : `Give me the verified Live Ops breakdown and any actionable deadlines for: "${item.headline}"`
                                  );
                                  setViewMode('agent');
                                }}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-[#00D4FF]/45 hover:text-[#00D4FF] cursor-pointer"
                              >
                                <Radio className="h-3 w-3" aria-hidden="true" />
                                <span>{t.askChloe}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                );
              })()}

              {/* Verified Real-Time Sources */}
              {pulse.sources.length > 0 && (
                <section
                  aria-label={t.verifiedSources}
                  className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Globe className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                    <span>{t.verifiedSources}</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {pulse.sources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-[#00D4FF]/45 hover:text-[#00D4FF]"
                      >
                        <span className="max-w-[220px] truncate">{src.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : (
            <div className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-8 text-center">
              <p className="text-sm font-medium text-slate-200">
                {isAr ? 'لم يتم تحميل موجز أخبار الألعاب بعد.' : 'No gaming news digest loaded yet.'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {isAr
                  ? 'اضغط على تحديث الأخبار الآن لجلب أهم 5 أخبار هذا الأسبوع.'
                  : 'Click Refresh Live News to fetch the 5 hottest stories of the week.'}
              </p>
            </div>
          )}
        </div>

        {/* Telegram Auto-Agent & Digest Sidebar */}
        <aside className="space-y-4">
          <section
            aria-label={isAr ? 'وكيل الإرسال التلقائي لتيليجرام' : 'Telegram Auto-Dispatch Agent'}
            className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2">
                <BellRing
                  className={`h-4 w-4 ${schedule.enabled ? 'text-[#2AABEE]' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <h2 className="font-display text-sm font-semibold text-white">
                  {isAr ? 'وكيل تيليجرام' : 'Telegram Agent'}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <span
                  data-testid="telegram-gateway-badge"
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                    gatewayInfo.configured
                      ? 'border-[#10B981]/40 bg-[#0A1F18] text-emerald-200'
                      : 'border-amber-500/40 bg-[#1A140B] text-amber-200'
                  }`}
                >
                  {gatewayInfo.configured
                    ? gatewayInfo.botUsername
                      ? isAr
                        ? `البوت متصل (@${gatewayInfo.botUsername})`
                        : `Bot Connected (@${gatewayInfo.botUsername})`
                      : isAr
                        ? 'البوت متصل'
                        : 'Bot Connected'
                    : isAr
                      ? 'يتطلب توكن البوت'
                      : 'Bot Secret Needed'}
                </span>
                <span
                  data-testid="daily-schedule-status"
                  className={`font-mono text-[11px] font-medium ${
                    schedule.enabled ? 'text-[#10B981]' : 'text-slate-400'
                  }`}
                >
                  {schedule.enabled
                    ? `${isAr ? 'نشط' : 'ACTIVE'} · ${sendTimes.join(', ')}`
                    : isAr
                      ? 'متوقف مؤقتاً'
                      : 'PAUSED'}
                </span>
              </div>
            </div>

            <div className="mt-3 space-y-3">
              {!gatewayInfo.configured && (
                <div
                  data-testid="telegram-bot-setup-banner"
                  className="rounded-xl border border-amber-500/35 bg-[#1A140B] p-3 text-[11px] leading-relaxed text-amber-100"
                >
                  <div className="font-semibold text-amber-200">
                    {isAr
                      ? 'لماذا لا يُرسل تلقائياً على تيليجرام بعد؟'
                      : 'Why autonomous daily Telegram push is inactive'}
                  </div>
                  <p className="mt-1 text-amber-100/90">
                    {isAr
                      ? 'الإرسال التلقائي في الخلفية يتطلب إضافة TELEGRAM_BOT_TOKEN (من @BotFather) في الإعدادات > Secrets، وإدخال معرف Chat ID الرقمي أو @channel. بدون ذلك، يجهز RADAHN الملخص هنا للإرسال بضغطة واحدة.'
                      : 'Background auto-push requires TELEGRAM_BOT_TOKEN (from @BotFather) in Settings > Secrets, plus your numeric Chat ID or @channel. Without it, RADAHN prepares your daily digest here for 1-tap Send via Telegram.'}
                  </p>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="telegram-recipient-target"
                    className="block text-[11px] font-medium text-slate-300"
                  >
                    {isAr
                      ? 'معرف Chat ID الرقمي أو القناة (@channel)'
                      : 'Numeric Chat ID or @channel'}
                  </label>
                  {gatewayInfo.configured && (
                    <button
                      type="button"
                      disabled={discoveringChats}
                      onClick={() => void handleDiscoverChats()}
                      data-testid="telegram-detect-chat-btn"
                      className="inline-flex min-h-[26px] items-center gap-1 rounded-lg border border-[#2AABEE]/40 bg-[#0B1C28] px-2 text-[10px] font-semibold text-[#7AD3FF] hover:border-[#2AABEE] disabled:opacity-60 cursor-pointer"
                    >
                      {discoveringChats ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Search className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{isAr ? 'اكتشاف Chat ID' : 'Detect My Chat ID'}</span>
                    </button>
                  )}
                </div>
                <input
                  id="telegram-recipient-target"
                  type="text"
                  value={telegramInput}
                  onChange={(e) => setTelegramInput(e.target.value)}
                  placeholder={
                    isAr
                      ? 'مثال: 123456789 أو -1001234567890 أو @channel'
                      : 'e.g. 123456789, -1001234567890, or @my_channel'
                  }
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#2AABEE] focus:outline-none"
                />
                {botCompatibility && !botCompatibility.compatible && telegramInput.trim() && (
                  <p className="mt-1 text-[11px] text-amber-300">
                    {isAr ? botCompatibility.warningAr : botCompatibility.warningEn}
                  </p>
                )}
                {discoveredChats.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {discoveredChats.map((chat) => (
                      <button
                        key={chat.chatId}
                        type="button"
                        onClick={() => setTelegramInput(chat.chatId)}
                        className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg border px-2 text-[11px] cursor-pointer ${
                          telegramInput.trim() === chat.chatId
                            ? 'border-[#10B981] bg-[#0A1F18] text-emerald-200'
                            : 'border-white/10 bg-[#090B10] text-slate-300 hover:border-[#2AABEE]/50'
                        }`}
                      >
                        <span className="truncate max-w-[140px]">{chat.title}</span>
                        <span className="font-mono text-[10px] text-[#7AD3FF]">{chat.chatId}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Multi-Time / Custom Daily Time Schedule Controls */}
              <div>
                <span className="block text-[11px] font-medium text-slate-300">
                  {isAr ? 'مواعيد الإرسال اليومية' : 'Daily Send Times'} ({browserTimeZone})
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {sendTimes.map((slot) => (
                    <span
                      key={slot}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#2AABEE]/40 bg-[#0B1C28] px-2.5 text-xs font-mono font-semibold text-[#7AD3FF]"
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>{slot}</span>
                      {sendTimes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveTimeSlot(slot)}
                          aria-label={isAr ? `حذف موعد ${slot}` : `Remove ${slot} schedule`}
                          className="ms-0.5 rounded p-0.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {PRESET_SCHEDULE_TIMES.filter((tItem) => !sendTimes.includes(tItem)).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleAddTimeSlot(preset)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-[11px] font-mono text-slate-300 hover:border-[#2AABEE]/45 hover:text-white cursor-pointer"
                    >
                      <Plus className="h-3 w-3 text-[#2AABEE]" aria-hidden="true" />
                      <span>{preset}</span>
                    </button>
                  ))}
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <label htmlFor="custom-schedule-time" className="sr-only">
                    {isAr ? 'إضافة وقت يومي مخصص' : 'Add custom daily time'}
                  </label>
                  <input
                    id="custom-schedule-time"
                    type="time"
                    value={customTimeInput}
                    onChange={(e) => setCustomTimeInput(e.target.value)}
                    className="min-h-[38px] flex-1 rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs font-mono text-white focus:border-[#2AABEE] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTimeSlot(customTimeInput)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#0C0F16] px-3 text-xs font-semibold text-slate-200 hover:border-[#2AABEE]/50 hover:text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#2AABEE]" aria-hidden="true" />
                    <span>{isAr ? 'إضافة وقت' : 'Add Time'}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#090B10] px-3 py-2.5 text-[11px] text-slate-300">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-slate-400">
                    <Clock className="h-3.5 w-3.5 text-[#2AABEE]" aria-hidden="true" />
                    {isAr ? 'التشغيل المجدول القادم' : 'Next scheduled run'}
                  </span>
                  <span className="font-medium text-white">{nextRunText}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                  {gatewayInfo.configured
                    ? isAr
                      ? 'بوابة بوت تيليجرام متصلة. ترسل تلقائياً في مواعيدك اليومية أو فوراً عند الطلب.'
                      : 'Telegram Bot gateway connected. Pushes automatically at your daily times or immediately on demand.'
                    : isAr
                      ? 'بدون TELEGRAM_BOT_TOKEN، تُحضر النشرة يومياً في هذه الصفحة لتفتحها وترسلها عبر زر تيليجرام.'
                      : 'Without TELEGRAM_BOT_TOKEN in Secrets, daily digests are prepared here for 1-tap Send via Telegram.'}
                </p>
                {gatewayInfo.configured && schedule.enabled && (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[10px] text-slate-400">
                    <span className="truncate">
                      {isAr
                        ? 'مُشغّل Cron اختياري للسحابة:'
                        : 'Optional Cloud Cron URL:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/api/news/schedule/tick`;
                        void navigator.clipboard.writeText(url).then(() => {
                          setCopiedCronUrl(true);
                          window.setTimeout(() => setCopiedCronUrl(false), 2000);
                        });
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 bg-[#11151E] px-2 py-0.5 font-mono text-[10px] text-[#7AD3FF] hover:border-[#2AABEE]/50 cursor-pointer"
                    >
                      {copiedCronUrl ? (
                        <Check className="h-2.5 w-2.5 text-[#10B981]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                      <span>{copiedCronUrl ? t.copied : '/api/news/schedule/tick'}</span>
                    </button>
                  </div>
                )}
              </div>

              {scheduleNotice && (
                <div
                  role={scheduleNotice.kind === 'error' ? 'alert' : 'status'}
                  className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                    scheduleNotice.kind === 'error'
                      ? 'border-amber-500/40 bg-[#1A140B] text-amber-200'
                      : scheduleNotice.kind === 'success'
                        ? 'border-[#10B981]/40 bg-[#0A1F18] text-emerald-200'
                        : 'border-[#2AABEE]/40 bg-[#0B1C28] text-sky-200'
                  }`}
                >
                  {scheduleNotice.text}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  disabled={runningDispatchNow}
                  onClick={() =>
                    void handleRunDispatchNow(telegramInput, 'manual', undefined, false)
                  }
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#2AABEE] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#49BAFF] disabled:opacity-60 cursor-pointer"
                >
                  {runningDispatchNow ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Zap className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {runningDispatchNow
                      ? isAr
                        ? 'جارٍ إرسال أهم 5 أخبار...'
                        : 'Sending Top 5 Hot News...'
                      : gatewayInfo.configured
                        ? isAr
                          ? 'أرسل أهم 5 أخبار الآن'
                          : 'Send Top 5 News Immediately'
                        : isAr
                          ? 'تجهيز أهم 5 أخبار لتيليجرام'
                          : 'Prepare Top 5 Digest Now'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={scheduleSaving}
                  onClick={handleToggleDailyAgent}
                  className={`inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                    schedule.enabled
                      ? 'border-amber-400/40 bg-[#1A140B] text-amber-200 hover:bg-amber-500/15'
                      : 'border-white/15 bg-[#0C0F16] text-white hover:border-[#2AABEE]/50'
                  }`}
                >
                  {scheduleSaving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : schedule.enabled ? (
                    <Pause className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 text-[#2AABEE]" aria-hidden="true" />
                  )}
                  <span>
                    {schedule.enabled
                      ? isAr
                        ? 'إيقاف الجدول اليومي مؤقتاً'
                        : 'Pause Daily Schedule'
                      : isAr
                        ? 'تفعيل الجدول اليومي التلقائي'
                        : 'Enable Daily Auto-Schedule'}
                  </span>
                </button>
              </div>

              {schedule.lastDispatchedAt && (
                <p className="text-[11px] text-slate-400">
                  {isAr ? 'آخر إرسال:' : 'Last run:'}{' '}
                  {formatFetchedTime(schedule.lastDispatchedAt, language)} ·{' '}
                  {formatLastRunSummary(
                    schedule.lastDeliveryStatus,
                    schedule.lastDeliveryDetail,
                    language
                  )}
                </p>
              )}
            </div>
          </section>

          {/* Telegram Digest Preview Card */}
          <section
            aria-label={isAr ? 'معاينة ملخص تيليجرام' : 'Telegram Digest Ready'}
            className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2">
                <Send className="h-4 w-4 text-[#2AABEE]" aria-hidden="true" />
                <h2 className="font-display text-sm font-semibold text-white">
                  {isAr ? 'ملخص تيليجرام' : 'Telegram Digest'}
                </h2>
              </div>
              <span className="font-mono text-[11px] font-medium text-[#10B981]">
                {isAr ? '5 عناوين' : '5 Headlines'}
              </span>
            </div>

            <div
              data-testid="telegram-digest-preview"
              className="mt-3 max-h-[280px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-[#090B10] p-3.5 text-xs leading-relaxed text-slate-200"
            >
              {pulse?.digestMessage ||
                (isAr
                  ? '🎮 *نبض الألعاب* 🔥\nجارٍ جلب أهم 5 عناوين لهذا الأسبوع...'
                  : '🎮 *THE GAMING PULSE* 🔥\nFetching this week’s top 5 headlines...')}
            </div>

            <div className="mt-3 space-y-2">
              <button
                type="button"
                disabled={!pulse?.digestMessage}
                onClick={handleCopyDigest}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0C0F16] px-4 text-xs font-semibold text-white transition-colors hover:border-[#2AABEE]/50 hover:text-[#7AD3FF] disabled:opacity-50 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
                    <span>{isAr ? 'تم نسخ ملخص تيليجرام' : 'Copied Telegram Digest'}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>{isAr ? 'نسخ ملخص تيليجرام' : 'Copy Telegram Digest'}</span>
                  </>
                )}
              </button>

              <a
                href={telegramShareHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-disabled={!pulse?.digestMessage}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#2AABEE] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#49BAFF]"
              >
                <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'إرسال عبر تيليجرام' : 'Send via Telegram'}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </section>
        </aside>
      </div>
        </>
      )}
    </div>
  );
};
