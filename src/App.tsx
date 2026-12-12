import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import { BossBuildHubView } from './components/BossBuildHubView';
import { ChatAssistantView } from './components/ChatAssistantView';
import { GamingNewsView } from './components/GamingNewsView';
import { GuidesView } from './components/GuidesView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProgressTrackerView } from './components/ProgressTrackerView';
import { TopAppBar } from './components/TopAppBar';
import {
  SEED_BOSS_GUIDES,
  SEED_TRACKED_GAMES,
  SEED_WELCOME_MESSAGES,
} from './data/seedData';
import { SEED_GAME_GUIDES } from './data/seedGuides';
import { useLanguage } from './contexts/LanguageContext';
import { useVoicePlayer } from './hooks/useVoicePlayer';
import type {
  AppTab,
  BossCoachSessionState,
  BossGuide,
  ChatMessage,
  ChatSession,
  ChatTopicFocus,
  GameGuide,
  GamingNewsPulse,
  GamingNewsSource,
  GuideAgentSessionState,
  MilestoneItem,
  NewsAgentSessionState,
  ProgressAgentSessionState,
  ProgressVisionScan,
  TrackedGame,
} from './types/gaming';
import {
  BOSS_COACH_WELCOME_MESSAGE,
  createDefaultBossCoachState,
} from './utils/bossCoach';
import { removeBossGuide } from './utils/bossFilter';
import {
  appendMessagesToSession,
  createChatSession,
  deleteChatSession,
  deriveSessionTitle,
  migrateLegacyChatMessages,
  renameChatSession,
  setSessionTopicFocus,
  toggleSessionPin,
} from './utils/chatHistory';
import { stripMarkdownToPlainText } from './utils/chatMarkdown';
import {
  GUIDE_AGENT_WELCOME_MESSAGE,
  createDefaultGuideAgentState,
} from './utils/guideAgent';
import {
  removeGameGuide,
  toggleGuideBookmark,
  toggleGuideStep,
} from './utils/guideFilter';
import { addGameHours, removeTrackedGame, toggleGameItem } from './utils/progressStats';
import {
  PROGRESS_AGENT_WELCOME_MESSAGE,
  createDefaultProgressAgentState,
} from './utils/progressAgent';
import {
  NEWS_AGENT_WELCOME_MESSAGE,
  createDefaultNewsAgentState,
} from './utils/newsAgent';
import { isNewsPulseStale, type NewsPlatformFilter } from './utils/gamingNews';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from './utils/apiClient';
import {
  DEFAULT_VOICE_PRESET,
  normalizeVoiceName,
  type VoicePresetId,
} from './utils/voiceHelpers';
import { mergeVisualRoadmapIntoTrackedGames } from './utils/visionAgents';

const STORAGE_KEYS = {
  chat: 'gsa_chat_messages_v1',
  chatSessions: 'gsa_chat_sessions_v1',
  activeChatId: 'gsa_active_chat_id_v1',
  bosses: 'gsa_boss_guides_v1',
  removedBosses: 'gsa_removed_boss_ids_v1',
  bossCoach: 'gsa_boss_coach_state_v1',
  guides: 'gsa_game_guides_v1',
  removedGuides: 'gsa_removed_guide_ids_v1',
  guideAgent: 'gsa_guide_agent_state_v1',
  games: 'gsa_tracked_games_v1',
  progressAgent: 'gsa_progress_agent_state_v1',
  psnId: 'gsa_psn_id_v1',
  newsPulse: 'gsa_news_pulse_v1',
  newsAutoRefresh: 'gsa_news_autorefresh_12h_v1',
  newsAgent: 'gsa_news_agent_state_v1',
  voiceAutoRead: 'gsa_voice_autoread_v1',
  voicePreset: 'gsa_voice_preset_v1',
};

function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadBossGuides(): BossGuide[] {
  const stored = loadStored<BossGuide[]>(STORAGE_KEYS.bosses, SEED_BOSS_GUIDES);
  const removedIds = new Set(loadStored<string[]>(STORAGE_KEYS.removedBosses, []));
  const seedMap = new Map(SEED_BOSS_GUIDES.map((s) => [s.id, s]));

  const merged = stored
    .filter((guide) => !removedIds.has(guide.id))
    .map((guide) => {
      const seed = seedMap.get(guide.id);
      if (!seed || guide.isCustom) return guide;
      return {
        ...seed,
        ...guide,
        imageUrl: seed.imageUrl ?? guide.imageUrl,
        arenaLocation: seed.arenaLocation ?? guide.arenaLocation,
        weaknesses: seed.weaknesses ?? guide.weaknesses,
      };
    });

  const existingIds = new Set(merged.map((g) => g.id));
  const missingSeeds = SEED_BOSS_GUIDES.filter(
    (s) => !existingIds.has(s.id) && !removedIds.has(s.id)
  );
  return missingSeeds.length > 0 ? [...merged, ...missingSeeds] : merged;
}

function loadChatSessions(): ChatSession[] {
  const storedSessions = loadStored<ChatSession[] | null>(STORAGE_KEYS.chatSessions, null);
  if (Array.isArray(storedSessions) && storedSessions.length > 0) {
    return storedSessions.map((session) => ({
      ...session,
      topicFocus: session.topicFocus || 'All Topics',
      messages:
        Array.isArray(session.messages) && session.messages.length > 0
          ? session.messages
          : SEED_WELCOME_MESSAGES,
    }));
  }

  const legacyMessages = loadStored<ChatMessage[]>(STORAGE_KEYS.chat, SEED_WELCOME_MESSAGES).map(
    (msg) =>
      msg.id === 'welcome-1' && msg.content.startsWith('Game Subject Agent ready.')
        ? { ...msg, content: SEED_WELCOME_MESSAGES[0].content }
        : msg
  );

  return migrateLegacyChatMessages(legacyMessages, SEED_WELCOME_MESSAGES);
}

function loadGameGuides(): GameGuide[] {
  const stored = loadStored<GameGuide[]>(STORAGE_KEYS.guides, SEED_GAME_GUIDES);
  const removedIds = new Set(loadStored<string[]>(STORAGE_KEYS.removedGuides, []));
  const seedMap = new Map(SEED_GAME_GUIDES.map((s) => [s.id, s]));

  const merged = stored
    .filter((guide) => !removedIds.has(guide.id))
    .map((guide) => {
      const seed = seedMap.get(guide.id);
      if (!seed || guide.isCustom) return guide;
      const completedMap = new Map(guide.steps.map((st) => [st.id, Boolean(st.completed)]));
      return {
        ...seed,
        bookmarked: guide.bookmarked ?? seed.bookmarked,
        updatedAt: guide.updatedAt || seed.updatedAt,
        steps: seed.steps.map((st) => ({
          ...st,
          completed: completedMap.get(st.id) ?? Boolean(st.completed),
        })),
      };
    });

  const existingIds = new Set(merged.map((g) => g.id));
  const missingSeeds = SEED_GAME_GUIDES.filter(
    (s) => !existingIds.has(s.id) && !removedIds.has(s.id)
  );
  return missingSeeds.length > 0 ? [...merged, ...missingSeeds] : merged;
}

function syncWelcomeMessage<T extends { messages: Array<{ id: string; content: string }> }>(
  state: T,
  welcomeMessage: T['messages'][number]
): T {
  if (!Array.isArray(state.messages) || state.messages.length === 0) {
    return { ...state, messages: [welcomeMessage] };
  }
  const hasStaleWelcome = state.messages.some(
    (m) => m.id === welcomeMessage.id && m.content !== welcomeMessage.content
  );
  if (!hasStaleWelcome) return state;
  return {
    ...state,
    messages: state.messages.map((m) =>
      m.id === welcomeMessage.id ? { ...m, content: welcomeMessage.content } : m
    ),
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat');
  const [selectedBossId, setSelectedBossId] = useState<string | null>(null);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>(loadChatSessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const savedId = loadStored<string>(STORAGE_KEYS.activeChatId, '');
    return savedId;
  });
  const [bossGuides, setBossGuides] = useState<BossGuide[]>(loadBossGuides);
  const [removedBossIds, setRemovedBossIds] = useState<string[]>(() =>
    loadStored<string[]>(STORAGE_KEYS.removedBosses, [])
  );
  const [bossCoachState, setBossCoachState] = useState<BossCoachSessionState>(() =>
    syncWelcomeMessage(
      loadStored<BossCoachSessionState>(STORAGE_KEYS.bossCoach, createDefaultBossCoachState()),
      BOSS_COACH_WELCOME_MESSAGE
    )
  );
  const [gameGuides, setGameGuides] = useState<GameGuide[]>(loadGameGuides);
  const [removedGuideIds, setRemovedGuideIds] = useState<string[]>(() =>
    loadStored<string[]>(STORAGE_KEYS.removedGuides, [])
  );
  const [guideAgentState, setGuideAgentState] = useState<GuideAgentSessionState>(() =>
    syncWelcomeMessage(
      loadStored<GuideAgentSessionState>(STORAGE_KEYS.guideAgent, createDefaultGuideAgentState()),
      GUIDE_AGENT_WELCOME_MESSAGE
    )
  );
  const [trackedGames, setTrackedGames] = useState<TrackedGame[]>(() =>
    loadStored(STORAGE_KEYS.games, SEED_TRACKED_GAMES)
  );
  const trackedGamesRef = useRef<TrackedGame[]>(trackedGames);
  trackedGamesRef.current = trackedGames;
  const [progressAgentState, setProgressAgentState] = useState<ProgressAgentSessionState>(() =>
    syncWelcomeMessage(
      loadStored<ProgressAgentSessionState>(
        STORAGE_KEYS.progressAgent,
        createDefaultProgressAgentState()
      ),
      PROGRESS_AGENT_WELCOME_MESSAGE
    )
  );
  const [linkedPsnId, setLinkedPsnId] = useState<string>(() =>
    loadStored<string>(STORAGE_KEYS.psnId, '')
  );
  const [newsPulse, setNewsPulse] = useState<GamingNewsPulse | null>(() =>
    loadStored<GamingNewsPulse | null>(STORAGE_KEYS.newsPulse, null)
  );
  const [newsAutoRefresh, setNewsAutoRefresh] = useState<boolean>(() =>
    loadStored<boolean>(STORAGE_KEYS.newsAutoRefresh, true)
  );
  const [newsAgentState, setNewsAgentState] = useState<NewsAgentSessionState>(() =>
    syncWelcomeMessage(
      loadStored<NewsAgentSessionState>(
        STORAGE_KEYS.newsAgent,
        createDefaultNewsAgentState()
      ),
      NEWS_AGENT_WELCOME_MESSAGE
    )
  );
  const [isNewsLoading, setIsNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const newsFetchInFlightRef = useRef(false);
  const lastAutoNewsAttemptRef = useRef(0);

  const [autoReadVoice, setAutoReadVoice] = useState<boolean>(() =>
    loadStored<boolean>(STORAGE_KEYS.voiceAutoRead, false)
  );
  const [voicePreset, setVoicePreset] = useState<VoicePresetId>(() =>
    normalizeVoiceName(loadStored<string>(STORAGE_KEYS.voicePreset, DEFAULT_VOICE_PRESET))
  );
  const [isChatLoading, setIsChatLoading] = useState(false);

  const voicePlayer = useVoicePlayer();

  const activeSession = useMemo(() => {
    return chatSessions.find((s) => s.id === activeSessionId) ?? chatSessions[0];
  }, [activeSessionId, chatSessions]);

  useEffect(() => {
    if (activeSession && activeSession.id !== activeSessionId) {
      setActiveSessionId(activeSession.id);
    }
  }, [activeSession, activeSessionId]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.psnId, JSON.stringify(linkedPsnId));
    } catch {
      // Ignore storage quota errors
    }
  }, [linkedPsnId]);

  useEffect(() => {
    try {
      if (newsPulse) {
        window.localStorage.setItem(STORAGE_KEYS.newsPulse, JSON.stringify(newsPulse));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [newsPulse]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.newsAutoRefresh,
        JSON.stringify(newsAutoRefresh)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [newsAutoRefresh]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.newsAgent,
        JSON.stringify(newsAgentState)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [newsAgentState]);

  const { t, language } = useLanguage();

  const fetchNewsPulse = useCallback(
    async (targetPlatform: NewsPlatformFilter | string, forceRefresh = false) => {
      if (newsFetchInFlightRef.current) return;
      newsFetchInFlightRef.current = true;
      setIsNewsLoading(true);
      setNewsError(null);
      try {
        const { res, data } = await fetchJsonWithTimeout<
          GamingNewsPulse & { error?: string }
        >('/api/news/pulse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platformFilter: targetPlatform,
            forceRefresh,
            language,
          }),
        });
        if (!res.ok) {
          setNewsError(
            data.error ||
              (language === 'ar'
                ? 'تعذر جلب أخبار الألعاب المباشرة حالياً.'
                : 'Unable to fetch live gaming news right now.')
          );
          return;
        }
        setNewsPulse(data as GamingNewsPulse);
      } catch (err) {
        setNewsError(
          isAbortOrTimeoutError(err)
            ? language === 'ar'
              ? 'انتهت مهلة فحص الأخبار. اضغط إعادة المحاولة.'
              : 'News scan timed out. Please click Retry.'
            : language === 'ar'
              ? 'خطأ في الشبكة أثناء الاتصال بنبض أخبار الألعاب.'
              : 'Network error while connecting to Gaming News Pulse.'
        );
      } finally {
        newsFetchInFlightRef.current = false;
        setIsNewsLoading(false);
      }
    },
    [language]
  );

  // Automatic 12-hour news self-refresh: triggers on mount/tab open, focus/visibility, language mismatch, and every 60s if stale
  useEffect(() => {
    if (!newsAutoRefresh) return;

    const maybeAutoRefresh = () => {
      if (newsFetchInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const hasCached = Boolean(newsPulse);
      const languageMismatch = hasCached && (newsPulse?.language ?? 'en') !== language;
      const stale = hasCached
        ? isNewsPulseStale(newsPulse?.fetchedAt) || languageMismatch
        : activeTab === 'news';
      if (!stale) return;

      const now = Date.now();
      if (!languageMismatch && now - lastAutoNewsAttemptRef.current < 120_000) return;
      lastAutoNewsAttemptRef.current = now;

      const targetPlatform = newsPulse?.platformFilter || 'All Platforms';
      void fetchNewsPulse(targetPlatform, hasCached && !languageMismatch);
    };

    maybeAutoRefresh();

    const intervalId = window.setInterval(maybeAutoRefresh, 60_000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        maybeAutoRefresh();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [activeTab, fetchNewsPulse, language, newsAutoRefresh, newsPulse]);

  const handleToggleNewsAutoRefresh = useCallback(() => {
    lastAutoNewsAttemptRef.current = 0;
    setNewsAutoRefresh((prev) => !prev);
  }, []);

  // Keep server daily Telegram schedule synced and trigger catch-up ticks on app mount/focus even when user isn't on the News tab
  useEffect(() => {
    let active = true;
    const syncAndTickDailyTelegram = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const res = await fetch('/api/news/schedule');
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          schedule?: {
            enabled?: boolean;
            telegramTarget?: string;
            platformFilter?: string;
            sendTimes?: string[];
            timeZone?: string;
            language?: 'en' | 'ar';
          };
        };
        const serverHasConfig = Boolean(
          data.schedule?.enabled || data.schedule?.telegramTarget
        );

        let localCfg: {
          enabled?: boolean;
          telegramTarget?: string;
          platformFilter?: string;
          sendTimes?: string[];
          timeZone?: string;
        } | null = null;
        try {
          const raw = window.localStorage.getItem('gsa_news_daily_schedule_telegram_v1');
          if (raw) localCfg = JSON.parse(raw);
        } catch {
          localCfg = null;
        }

        const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        if (!serverHasConfig && localCfg && (localCfg.enabled || localCfg.telegramTarget)) {
          await fetch('/api/news/schedule', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'x-radahn-lang': language,
            },
            body: JSON.stringify({
              enabled: Boolean(localCfg.enabled),
              telegramTarget: localCfg.telegramTarget || '',
              platformFilter: localCfg.platformFilter || 'All Platforms',
              sendTimes: Array.isArray(localCfg.sendTimes) ? localCfg.sendTimes : ['09:00'],
              timeZone: localCfg.timeZone || browserTz,
              language,
            }),
          });
        } else if (
          serverHasConfig &&
          data.schedule &&
          ((data.schedule.timeZone === 'UTC' && browserTz !== 'UTC' && !localCfg) ||
            data.schedule.language !== language)
        ) {
          await fetch('/api/news/schedule', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'x-radahn-lang': language,
            },
            body: JSON.stringify({
              enabled: Boolean(data.schedule.enabled),
              telegramTarget: data.schedule.telegramTarget || '',
              platformFilter: data.schedule.platformFilter || 'All Platforms',
              sendTimes: Array.isArray(data.schedule.sendTimes)
                ? data.schedule.sendTimes
                : ['09:00'],
              timeZone:
                data.schedule.timeZone === 'UTC' && browserTz !== 'UTC' && !localCfg
                  ? browserTz
                  : data.schedule.timeZone || browserTz,
              language,
            }),
          });
        }

        if (serverHasConfig || localCfg?.enabled) {
          const tickRes = await fetch('/api/news/schedule/tick', { method: 'POST' });
          if (tickRes.ok && active) {
            const tickData = (await tickRes.json()) as {
              dispatchedCount?: number;
              schedule?: { lastDispatch?: { items?: GamingNewsPulse['items']; platformFilter?: string; dispatchedAt?: string; digestMessage?: string } | null };
            };
            if (tickData.schedule) {
              try {
                window.localStorage.setItem(
                  'gsa_news_daily_schedule_telegram_v1',
                  JSON.stringify(tickData.schedule)
                );
              } catch {
                // Ignore storage quota errors
              }
              if ((tickData.dispatchedCount ?? 0) > 0 && tickData.schedule.lastDispatch?.items?.length) {
                setNewsPulse({
                  platformFilter: tickData.schedule.lastDispatch.platformFilter || 'All Platforms',
                  fetchedAt: tickData.schedule.lastDispatch.dispatchedAt || new Date().toISOString(),
                  language,
                  items: tickData.schedule.lastDispatch.items,
                  digestMessage: tickData.schedule.lastDispatch.digestMessage || '',
                  sources: [],
                });
              }
            }
          }
        }
      } catch {
        // Ignore transient background schedule check errors
      }
    };

    void syncAndTickDailyTelegram();
    const intervalId = window.setInterval(() => {
      void syncAndTickDailyTelegram();
    }, 60_000);
    const onFocusOrVis = () => {
      if (document.visibilityState === 'visible') {
        void syncAndTickDailyTelegram();
      }
    };
    window.addEventListener('focus', onFocusOrVis);
    document.addEventListener('visibilitychange', onFocusOrVis);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrVis);
      document.removeEventListener('visibilitychange', onFocusOrVis);
    };
  }, [language]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.voiceAutoRead, JSON.stringify(autoReadVoice));
    } catch {
      // Ignore storage quota errors
    }
  }, [autoReadVoice]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.voicePreset, JSON.stringify(voicePreset));
    } catch {
      // Ignore storage quota errors
    }
  }, [voicePreset]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.chatSessions, JSON.stringify(chatSessions));
    } catch {
      // Ignore storage quota errors
    }
  }, [chatSessions]);

  useEffect(() => {
    try {
      if (activeSession?.id) {
        window.localStorage.setItem(STORAGE_KEYS.activeChatId, JSON.stringify(activeSession.id));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [activeSession?.id]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.bosses, JSON.stringify(bossGuides));
    } catch {
      // Ignore storage quota errors
    }
  }, [bossGuides]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.removedBosses,
        JSON.stringify(removedBossIds)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [removedBossIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.bossCoach, JSON.stringify(bossCoachState));
    } catch {
      // Ignore storage quota errors
    }
  }, [bossCoachState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.guides, JSON.stringify(gameGuides));
    } catch {
      // Ignore storage quota errors
    }
  }, [gameGuides]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.removedGuides, JSON.stringify(removedGuideIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [removedGuideIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.guideAgent, JSON.stringify(guideAgentState));
    } catch {
      // Ignore storage quota errors
    }
  }, [guideAgentState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.games, JSON.stringify(trackedGames));
    } catch {
      // Ignore storage quota errors
    }
  }, [trackedGames]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.progressAgent,
        JSON.stringify(progressAgentState)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [progressAgentState]);

  const savedBossIds = useMemo(
    () => new Set(bossGuides.map((g) => g.id)),
    [bossGuides]
  );

  const sendChatPrompt = async (prompt: string, retryErrorMsgId?: string) => {
    const targetSession = activeSession;
    if (!targetSession || isChatLoading) return;

    const cleanedMessages = retryErrorMsgId
      ? targetSession.messages.filter((m) => m.id !== retryErrorMsgId)
      : targetSession.messages;

    const lastMsg = cleanedMessages[cleanedMessages.length - 1];
    const shouldReuseLastUser =
      Boolean(retryErrorMsgId) && lastMsg?.role === 'user' && lastMsg.content === prompt;

    const userMsg: ChatMessage | null = shouldReuseLastUser
      ? null
      : {
          id: `user-${Date.now()}`,
          role: 'user',
          content: prompt,
          kind: 'general_gaming',
          timestamp: new Date().toISOString(),
        };

    const nextHistory = userMsg ? [...cleanedMessages, userMsg] : cleanedMessages;

    setChatSessions((prev) =>
      prev.map((session) => {
        if (session.id !== targetSession.id) return session;
        const firstUserMsg = nextHistory.find((m) => m.role === 'user');
        const shouldAutoTitle =
          session.title === 'New Conversation' || session.title.trim() === '';
        return {
          ...session,
          title:
            shouldAutoTitle && firstUserMsg
              ? deriveSessionTitle(firstUserMsg.content)
              : session.title,
          messages: nextHistory,
          updatedAt: new Date().toISOString(),
        };
      })
    );
    setIsChatLoading(true);

    try {
      const { res: response, data } = await fetchJsonWithTimeout<{
        error?: string;
        text: string;
        kind?: ChatMessage['kind'];
        bossGuide?: BossGuide;
        sources?: GamingNewsSource[];
      }>('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          topicFocus: targetSession.topicFocus,
          history: nextHistory.slice(-4).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!response.ok) {
        const errMsg: ChatMessage = {
          id: `err-${Date.now()}`,
          role: 'agent',
          content:
            data.error ||
            (language === 'ar'
              ? 'تعذر الوصول إلى RADAHN حالياً.'
              : 'Unable to reach RADAHN right now.'),
          kind: 'error',
          retryPrompt: prompt,
          timestamp: new Date().toISOString(),
        };
        setChatSessions((prev) =>
          appendMessagesToSession(prev, targetSession.id, [errMsg])
        );
        return;
      }

      const agentMsgId = `agent-${Date.now()}`;
      const agentMsg: ChatMessage = {
        id: agentMsgId,
        role: 'agent',
        content: data.text,
        kind: data.kind || 'general_gaming',
        bossGuide: data.bossGuide,
        sources: Array.isArray(data.sources) ? data.sources : undefined,
        timestamp: new Date().toISOString(),
      };
      setChatSessions((prev) =>
        appendMessagesToSession(prev, targetSession.id, [agentMsg])
      );

      if (autoReadVoice && data.text) {
        void voicePlayer.playText(agentMsgId, stripMarkdownToPlainText(data.text), voicePreset);
      }
    } catch (err) {
      const netErrMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        role: 'agent',
        content: isAbortOrTimeoutError(err)
          ? language === 'ar'
            ? 'انتهت مهلة الطلب — يرجى إعادة المحاولة.'
            : 'Request timed out — please retry your search.'
          : language === 'ar'
            ? 'فشل الاتصال بالشبكة. تحقق من اتصالك وأعد المحاولة.'
            : 'Network connection failed. Check your connection and try again.',
        kind: 'error',
        retryPrompt: prompt,
        timestamp: new Date().toISOString(),
      };
      setChatSessions((prev) =>
        appendMessagesToSession(prev, targetSession.id, [netErrMsg])
      );
    } finally {
      setIsChatLoading(false);
    }
  };

  const handleSendMessage = async (prompt: string) => {
    await sendChatPrompt(prompt);
  };

  const handleRetryChatMessage = async (errorMsgId: string, prompt: string) => {
    await sendChatPrompt(prompt, errorMsgId);
  };

  const handleAppendDiagnosticMessage = useCallback(
    (diagMsg: ChatMessage) => {
      if (!activeSession) return;
      setChatSessions((prev) => appendMessagesToSession(prev, activeSession.id, [diagMsg]));
      if (autoReadVoice && diagMsg.content) {
        void voicePlayer.playText(diagMsg.id, stripMarkdownToPlainText(diagMsg.content), voicePreset);
      }
    },
    [activeSession, autoReadVoice, voicePlayer, voicePreset]
  );

  const handleNewConversation = () => {
    voicePlayer.stop();
    const fresh = createChatSession(SEED_WELCOME_MESSAGES, 'All Topics');
    setChatSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
  };

  const handleSelectSession = (sessionId: string) => {
    setActiveSessionId(sessionId);
  };

  const handleDeleteSession = (sessionId: string) => {
    if (activeSession?.id === sessionId) {
      voicePlayer.stop();
    }
    setChatSessions((prev) => {
      const result = deleteChatSession(prev, sessionId, SEED_WELCOME_MESSAGES);
      if (activeSession?.id === sessionId) {
        setActiveSessionId(result.nextActiveId);
      }
      return result.sessions;
    });
  };

  const handleTogglePinSession = (sessionId: string) => {
    setChatSessions((prev) => toggleSessionPin(prev, sessionId));
  };

  const handleRenameSession = (sessionId: string, nextTitle: string) => {
    setChatSessions((prev) => renameChatSession(prev, sessionId, nextTitle));
  };

  const handleChangeTopicFocus = (sessionId: string, topicFocus: ChatTopicFocus) => {
    setChatSessions((prev) => setSessionTopicFocus(prev, sessionId, topicFocus));
  };

  const handleClearActiveChat = () => {
    if (!activeSession) return;
    voicePlayer.stop();
    setChatSessions((prev) =>
      prev.map((session) =>
        session.id === activeSession.id
          ? {
              ...session,
              title: 'New Conversation',
              messages: SEED_WELCOME_MESSAGES,
              updatedAt: new Date().toISOString(),
            }
          : session
      )
    );
  };

  const handleAddOrSaveBossGuide = (guide: BossGuide) => {
    setRemovedBossIds((prev) => prev.filter((id) => id !== guide.id));
    setBossGuides((prev) => {
      if (prev.some((g) => g.id === guide.id)) return prev;
      return [guide, ...prev];
    });
  };

  const handleUpdateBossGuide = (updated: BossGuide) => {
    setBossGuides((prev) =>
      prev.map((g) => (g.id === updated.id ? updated : g))
    );
  };

  const handleRemoveBossGuide = (bossId: string) => {
    setBossGuides((prev) => removeBossGuide(prev, bossId));
    if (SEED_BOSS_GUIDES.some((s) => s.id === bossId)) {
      setRemovedBossIds((prev) => (prev.includes(bossId) ? prev : [...prev, bossId]));
    }
    if (selectedBossId === bossId) {
      setSelectedBossId(null);
    }
  };

  const handleOpenBossGuideFromChat = (bossId: string) => {
    setSelectedBossId(bossId);
    setActiveTab('boss-hub');
  };

  const handleToggleItem = (gameId: string, itemId: string) => {
    setTrackedGames((prev) => toggleGameItem(prev, gameId, itemId));
  };

  const handleAdjustHours = (gameId: string, delta: number) => {
    setTrackedGames((prev) => addGameHours(prev, gameId, delta));
  };

  const handleReplaceGameItems = (
    gameId: string,
    items: MilestoneItem[],
    psnProfilesUrl?: string
  ) => {
    setTrackedGames((prev) =>
      prev.map((g) => {
        if (g.id !== gameId) return g;
        const completedTitleSet = new Set(
          g.items.filter((it) => it.completed).map((it) => it.title.toLowerCase())
        );
        const mergedItems = items.map((it) => ({
          ...it,
          completed: completedTitleSet.has(it.title.toLowerCase()) ? true : it.completed,
        }));
        return {
          ...g,
          psnProfilesUrl: psnProfilesUrl ?? g.psnProfilesUrl,
          items: mergedItems,
          lastUpdated: new Date().toISOString(),
        };
      })
    );
  };

  const handleAddGame = (game: TrackedGame) => {
    setTrackedGames((prev) => [game, ...prev]);
  };

  const handleRemoveGame = (gameId: string) => {
    setTrackedGames((prev) => removeTrackedGame(prev, gameId));
  };

  const handleApplyVisualRoadmap = useCallback(
    (scan: ProgressVisionScan) => {
      const res = mergeVisualRoadmapIntoTrackedGames(trackedGamesRef.current, scan);
      trackedGamesRef.current = res.nextGames;
      setTrackedGames(res.nextGames);
      return { addedCount: res.addedCount, completedCount: res.completedCount };
    },
    []
  );

  const handleAddGuide = (guide: GameGuide) => {
    setRemovedGuideIds((prev) => prev.filter((id) => id !== guide.id));
    setGameGuides((prev) => [guide, ...prev.filter((g) => g.id !== guide.id)]);
  };

  const handleToggleGuideStep = (guideId: string, stepId: string) => {
    setGameGuides((prev) => toggleGuideStep(prev, guideId, stepId));
  };

  const handleToggleGuideBookmark = (guideId: string) => {
    setGameGuides((prev) => toggleGuideBookmark(prev, guideId));
  };

  const handleRemoveGuide = (guideId: string) => {
    setGameGuides((prev) => removeGameGuide(prev, guideId));
    if (SEED_GAME_GUIDES.some((s) => s.id === guideId)) {
      setRemovedGuideIds((prev) => (prev.includes(guideId) ? prev : [...prev, guideId]));
    }
  };

  const sectionTitle =
    activeTab === 'chat'
      ? t.navChat
      : activeTab === 'boss-hub'
      ? t.navBossHub
      : activeTab === 'guides'
      ? t.navGuides
      : activeTab === 'news'
      ? t.navNews
      : t.navProgress;

  return (
    <div className="min-h-dvh bg-[#090B10] text-slate-100">
      <TopAppBar activeSectionTitle={sectionTitle} />

      <main className="w-full">
        {activeTab === 'chat' && activeSession && (
          <ChatAssistantView
            sessions={chatSessions}
            activeSession={activeSession}
            onSelectSession={handleSelectSession}
            onNewConversation={handleNewConversation}
            onDeleteSession={handleDeleteSession}
            onTogglePinSession={handleTogglePinSession}
            onRenameSession={handleRenameSession}
            onChangeTopicFocus={handleChangeTopicFocus}
            onSendMessage={handleSendMessage}
            onRetryMessage={handleRetryChatMessage}
            onAppendDiagnosticMessage={handleAppendDiagnosticMessage}
            onClearChat={handleClearActiveChat}
            onSaveBossGuide={handleAddOrSaveBossGuide}
            savedBossIds={savedBossIds}
            bossGuides={bossGuides}
            onOpenBossGuide={handleOpenBossGuideFromChat}
            isLoading={isChatLoading}
            autoReadVoice={autoReadVoice}
            onToggleAutoReadVoice={() => setAutoReadVoice((prev) => !prev)}
            voicePreset={voicePreset}
            onChangeVoicePreset={setVoicePreset}
            playingVoiceId={voicePlayer.playingId}
            loadingVoiceId={voicePlayer.loadingId}
            voiceError={voicePlayer.voiceError}
            onSpeakText={(id, text) => voicePlayer.playText(id, text, voicePreset)}
            onClearVoiceError={voicePlayer.clearError}
          />
        )}

        {activeTab === 'boss-hub' && (
          <BossBuildHubView
            guides={bossGuides}
            onAddBossGuide={handleAddOrSaveBossGuide}
            onUpdateBossGuide={handleUpdateBossGuide}
            onRemoveBossGuide={handleRemoveBossGuide}
            coachState={bossCoachState}
            onUpdateCoachState={setBossCoachState}
            selectedBossId={selectedBossId}
            onClearSelectedBossId={() => setSelectedBossId(null)}
            playingVoiceId={voicePlayer.playingId}
            loadingVoiceId={voicePlayer.loadingId}
            voiceError={voicePlayer.voiceError}
            onSpeakText={(id, text) => voicePlayer.playText(id, text, voicePreset)}
            onClearVoiceError={voicePlayer.clearError}
          />
        )}

        {activeTab === 'guides' && (
          <GuidesView
            guides={gameGuides}
            onAddGuide={handleAddGuide}
            onToggleStep={handleToggleGuideStep}
            onToggleBookmark={handleToggleGuideBookmark}
            onRemoveGuide={handleRemoveGuide}
            agentState={guideAgentState}
            onUpdateAgentState={setGuideAgentState}
            playingVoiceId={voicePlayer.playingId}
            loadingVoiceId={voicePlayer.loadingId}
            voiceError={voicePlayer.voiceError}
            onSpeakText={(id, text) => voicePlayer.playText(id, text, voicePreset)}
            onClearVoiceError={voicePlayer.clearError}
          />
        )}

        {activeTab === 'progress' && (
          <ProgressTrackerView
            games={trackedGames}
            linkedPsnId={linkedPsnId}
            onSavePsnId={setLinkedPsnId}
            onClearPsnId={() => setLinkedPsnId('')}
            onToggleItem={handleToggleItem}
            onAdjustHours={handleAdjustHours}
            onReplaceGameItems={handleReplaceGameItems}
            onAddGame={handleAddGame}
            onRemoveGame={handleRemoveGame}
            onApplyVisualRoadmap={handleApplyVisualRoadmap}
            agentState={progressAgentState}
            onUpdateAgentState={setProgressAgentState}
            playingVoiceId={voicePlayer.playingId}
            loadingVoiceId={voicePlayer.loadingId}
            onSpeakText={(id, text) => voicePlayer.playText(id, text, voicePreset)}
          />
        )}

        {activeTab === 'news' && (
          <GamingNewsView
            cachedPulse={newsPulse}
            onSavePulse={setNewsPulse}
            autoRefreshEnabled={newsAutoRefresh}
            onToggleAutoRefresh={handleToggleNewsAutoRefresh}
            isLoadingPulse={isNewsLoading}
            pulseError={newsError}
            onFetchPulse={fetchNewsPulse}
            agentState={newsAgentState}
            onUpdateAgentState={setNewsAgentState}
            playingVoiceId={voicePlayer.playingId}
            loadingVoiceId={voicePlayer.loadingId}
            onSpeakText={(id, text) => voicePlayer.playText(id, text, voicePreset)}
          />
        )}
      </main>

      <OfflineIndicator />

      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        bossCount={bossGuides.length}
        guidesCount={gameGuides.length}
        gamesCount={trackedGames.length}
      />
    </div>
  );
}
