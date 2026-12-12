export type AppLanguage = 'en' | 'ar';

export const LANGUAGE_STORAGE_KEY = 'radahn_language_v1';

export function normalizeLanguage(raw: unknown): AppLanguage {
  return String(raw ?? '').trim().toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export function getStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved) return normalizeLanguage(saved);
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

export function saveStoredLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota errors
  }
}

export function getActiveLanguage(): AppLanguage {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('lang');
    if (attr === 'ar' || attr === 'en') return attr;
  }
  return getStoredLanguage();
}

export function applyDocumentLanguage(lang: AppLanguage): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

export interface TranslationDictionary {
  // Brand & Nav
  switchToArabic: string;
  switchToEnglish: string;
  languageLabel: string;
  navChat: string;
  navChatShort: string;
  navBossHub: string;
  navBossHubShort: string;
  navGuides: string;
  navGuidesShort: string;
  navProgress: string;
  navProgressShort: string;
  navNews: string;
  navNewsShort: string;
  offlineBanner: string;
  installApp: string;
  addToHomeScreen: string;
  done: string;
  verifiedSources: string;

  // Common actions
  listen: string;
  stopAudio: string;
  generatingAudio: string;
  copy: string;
  copied: string;
  send: string;
  cancel: string;
  save: string;
  reset: string;
  clear: string;
  remove: string;
  confirmRemove: string;
  close: string;
  all: string;

  // Vision Feed Dock
  screenFeed: string;
  cameraFeed: string;
  scanFrame: string;
  cadence: string;
  every4s: string;
  every8s: string;
  every15s: string;
  scanNow: string;
  scanning: string;
  pause: string;
  resume: string;
  stopFeed: string;
  hidePreview: string;
  showPreview: string;
  standby: string;
  scanningFrame: string;
  frameAnalyzed: string;
  autonomousActiveScreen: string;
  autonomousActiveCamera: string;
  pausedScreen: string;
  pausedCamera: string;
  lastAnalyzedFrame: string;
  analyzingCapturedFrame: string;
  scansUnit: string;
  lastPrefix: string;
  notScannedYet: string;

  // Chat Assistant
  newConversation: string;
  newShort: string;
  searchHistoryPlaceholder: string;
  historyLabel: string;
  pinnedLabel: string;
  recentLabel: string;
  readyForIntel: string;
  questionSingular: string;
  questionPlural: string;
  emptyLabel: string;
  justNow: string;
  autoReadOn: string;
  autoReadOff: string;
  chatVisionTitle: string;
  chatVisionSubtitle: string;
  chatWelcomeMessage: string;
  quickPromptsTitle: string;
  quickPromptsSubtitle: string;
  askRadahnPlaceholder: string;
  chatErrorRetry: string;
  chatNoContextNote: string;
  monitoringGameplay: string;
  retryBtn: string;
  topicFocusLabel: string;
  openHistoryAria: string;
  instantMatchesAria: string;
  autonomousScreenLabel: string;
  autonomousCameraLabel: string;
  autonomousFrameLabel: string;
  autonomousPrefix: string;
  visionDiagnosticError: string;
  visionDiagnosticTimeout: string;

  // Boss Hub & Mimir
  bossHubTitle: string;
  bossHubSubtitle: string;
  bossCodexTab: string;
  mimirTab: string;
  generateBossBuild: string;
  searchBossPlaceholder: string;
  allGames: string;
  bossCountSingular: string;
  bossCountPlural: string;
  mimirTitle: string;
  mimirWelcome: string;
  mimirVisionTitle: string;
  mimirVisionSubtitle: string;
  fightLockGear: string;
  targetBoss: string;
  gameTitle: string;
  spoilerShield: string;
  phase1: string;
  phase2: string;
  fullFight: string;
  currentGearBuild: string;
  deathCallsLogged: string;
  mimirInputPlaceholder: string;
  coachMe: string;
  automatedBossCounterTitle: string;
  weaknessesLabel: string;
  resistancesLabel: string;
  immediateCounterplanLabel: string;
  moveCountersLabel: string;
  triggerPrefix: string;
  counterPrefix: string;

  // Game Guides & Melina
  guidesTitle: string;
  guidesWalkthroughs: string;
  bookmarkedCountLabel: string;
  walkthroughsTab: string;
  melinaTab: string;
  generateGuide: string;
  allGuides: string;
  askMelina: string;
  bookmarked: string;
  bookmark: string;
  searchGuidesPlaceholder: string;
  bookmarkedOnly: string;
  melinaTitle: string;
  melinaSubtitle: string;
  melinaVisionTitle: string;
  melinaVisionSubtitle: string;
  melinaWelcome: string;
  spoilerShieldProgress: string;
  currentChapterArea: string;
  hintPreference: string;
  autoMode: string;
  hintMode: string;
  walkthroughMode: string;
  loggedMilestones: string;
  spatialMapTitle: string;
  headingLabel: string;
  nearbyPoisLabel: string;
  walkthroughDirectivesLabel: string;
  melinaInputPlaceholder: string;

  // Progress Tracker & Sonic
  progressTitle: string;
  progressSubtitle: string;
  checklistTab: string;
  sonicTab: string;
  loadGameAchievements: string;
  sonicTitle: string;
  sonicVisionTitle: string;
  sonicVisionSubtitle: string;
  sonicWelcome: string;
  liveCampaignState: string;
  completionGoal: string;
  casualStory: string;
  platinum100: string;
  hiddenTrophiesMasked: string;
  completionEstimate: string;
  checkedMilestones: string;
  visualRoadmapSyncTitle: string;
  nextMilestoneLabel: string;
  sonicInputPlaceholder: string;
  trackBtn: string;

  // Gaming News & Chloe
  newsTitle: string;
  newsSubtitle: string;
  autoRefresh12hOn: string;
  autoRefresh12hOff: string;
  listenBriefing: string;
  stopBriefing: string;
  refreshLiveNews: string;
  scanningLiveNews: string;
  top5PulseTab: string;
  chloeLiveOpsTab: string;
  chloeNewsletterTab: string;
  chloeTitle: string;
  chloeSubtitle: string;
  chloeWelcome: string;
  chloeInputPlaceholder: string;
  askChloe: string;

  // Autonomous Newsletter
  scraperEngineTitle: string;
  streamsScanned: string;
  editionsCompiled: string;
  issuesUnit: string;
  articlesUnit: string;
  lastSweep: string;
  nextSweep: string;
  pendingSweep: string;
  enableBgScraper: string;
  intervalMin: string;
  platformFocus: string;
  autoDistributeEditions: string;
  telegramChannelOptional: string;
  webhookUrlOptional: string;
  emailSubscribersLabel: string;
  saveAutomationSettings: string;
  savingSettings: string;
  scrapeCompileNow: string;
  compileDistribute: string;
  compiling: string;
  compiledEditionsTitle: string;
  compiledEditionsSubtitle: string;
  copyMarkdown: string;
  exportHtml: string;
  breakingNewsReleases: string;
  patchNotesMeta: string;
  freebiesDrops: string;
  noEditionsTitle: string;
  noEditionsSubtitle: string;
  deliveryLogTitle: string;
  monitoredStreamsTitle: string;
  sourceLink: string;
}

const EN_STRINGS: TranslationDictionary = {
  switchToArabic: 'العربية',
  switchToEnglish: 'EN',
  languageLabel: 'Interface & AI Language',
  navChat: 'Chat Assistant',
  navChatShort: 'Chat',
  navBossHub: 'Boss & Build Hub',
  navBossHubShort: 'Boss Hub',
  navGuides: 'Game Guides',
  navGuidesShort: 'Guides',
  navProgress: 'Progress Tracker',
  navProgressShort: 'Progress',
  navNews: 'Gaming News',
  navNewsShort: 'News',
  offlineBanner: 'Offline Mode — Cached Boss Hub & Progress data remains available.',
  installApp: 'Install App',
  addToHomeScreen: 'Add to Home Screen',
  done: 'Done',
  verifiedSources: 'Verified Sources',

  listen: 'Listen',
  stopAudio: 'Stop Audio',
  generatingAudio: 'Generating Audio...',
  copy: 'Copy',
  copied: 'Copied',
  send: 'Send',
  cancel: 'Cancel',
  save: 'Save',
  reset: 'Reset',
  clear: 'Clear',
  remove: 'Remove',
  confirmRemove: 'Confirm',
  close: 'Close',
  all: 'All',

  screenFeed: 'Screen Feed',
  cameraFeed: 'Camera Feed',
  scanFrame: 'Scan Frame',
  cadence: 'Cadence',
  every4s: 'Every 4s',
  every8s: 'Every 8s',
  every15s: 'Every 15s',
  scanNow: 'Scan Now',
  scanning: 'Scanning...',
  pause: 'Pause',
  resume: 'Resume',
  stopFeed: 'Stop Feed',
  hidePreview: 'Hide Preview',
  showPreview: 'Show Preview',
  standby: 'Standby',
  scanningFrame: 'Scanning frame...',
  frameAnalyzed: 'Frame Analyzed',
  autonomousActiveScreen: 'Autonomous Screen Active',
  autonomousActiveCamera: 'Autonomous Camera Active',
  pausedScreen: 'Paused · Screen',
  pausedCamera: 'Paused · Camera',
  lastAnalyzedFrame: 'Last analyzed frame',
  analyzingCapturedFrame: 'Analyzing captured frame...',
  scansUnit: 'scans',
  lastPrefix: 'Last',
  notScannedYet: 'Not scanned yet',

  newConversation: 'New Conversation',
  newShort: 'New',
  searchHistoryPlaceholder: 'Search history...',
  historyLabel: 'History',
  pinnedLabel: 'Pinned',
  recentLabel: 'Recent',
  readyForIntel: 'Ready for gaming intel',
  questionSingular: 'question',
  questionPlural: 'questions',
  emptyLabel: 'Empty',
  justNow: 'Just now',
  autoReadOn: 'Auto-Read On',
  autoReadOff: 'Auto-Read Off',
  chatVisionTitle: 'Autonomous Live-Vision Diagnostics',
  chatVisionSubtitle:
    'Continuously monitors camera or screen feeds for real-time tactical feedback without prompts',
  chatWelcomeMessage:
    'RADAHN ready. Ask about any video game mechanic, boss fight strategy, optimized loadout build, gaming hardware setup, or achievement unlock. Non-gaming topics are strictly declined.',
  quickPromptsTitle: 'Quick Tactical Prompts',
  quickPromptsSubtitle: 'Start a focused thread in one tap',
  askRadahnPlaceholder: 'Ask about bosses, builds, games...',
  chatErrorRetry: 'Request timed out — please retry your search.',
  chatNoContextNote: 'Frame scanned — no active game HUD or setup issue detected yet.',
  monitoringGameplay: 'Monitoring gameplay · no new change detected.',
  retryBtn: 'Retry',
  topicFocusLabel: 'Thread focus',
  openHistoryAria: 'Open chat history',
  instantMatchesAria: 'Instant local boss matches',
  autonomousScreenLabel: 'Screen Feed',
  autonomousCameraLabel: 'Camera Feed',
  autonomousFrameLabel: 'Frame Scan',
  autonomousPrefix: 'Autonomous',
  visionDiagnosticError: 'Unable to run visual diagnostic.',
  visionDiagnosticTimeout: 'Visual diagnostic timed out — feed paused or retrying next cycle.',

  bossHubTitle: 'Boss & Build Hub',
  bossHubSubtitle:
    'Instant tactical lookup, phase breakdowns, dodge cues, and custom loadouts',
  bossCodexTab: 'Boss Codex',
  mimirTab: 'Mimir · Boss Coach',
  generateBossBuild: 'Generate Boss Build',
  searchBossPlaceholder: 'Search boss, game, weapon, or weakness...',
  allGames: 'All Games',
  bossCountSingular: 'boss',
  bossCountPlural: 'bosses',
  mimirTitle: 'Mimir · AI Boss Fight Coach',
  mimirWelcome:
    'Mimir (AI Boss Fight Coach) ready with Phase-Locked Spoiler Shield active. Name any boss for quick prep & Phase 1 counters—or paste what attack killed you and your current gear for instant mid-attempt adaptation.',
  mimirVisionTitle: 'Mimir Automated Fight Analysis',
  mimirVisionSubtitle:
    'Detects boss encounters automatically and generates tactical weaknesses & move counters',
  fightLockGear: 'Fight Lock & Gear',
  targetBoss: 'Target Boss',
  gameTitle: 'Game Title',
  spoilerShield: 'Phase-Locked Spoiler Shield',
  phase1: 'Phase 1',
  phase2: 'Phase 2',
  fullFight: 'Full Fight',
  currentGearBuild: 'Your Current Gear / Build',
  deathCallsLogged: 'Death-diagnosis calls',
  mimirInputPlaceholder: 'Name a boss or report what attack killed you to Mimir...',
  coachMe: 'Coach Me',
  automatedBossCounterTitle: 'Automated Boss Counter Strategy',
  weaknessesLabel: 'Weaknesses',
  resistancesLabel: 'Resistances',
  immediateCounterplanLabel: 'Immediate Counterplan',
  moveCountersLabel: 'Detected Attack Telegraphs & Counters',
  triggerPrefix: 'Trigger',
  counterPrefix: 'Counter',

  guidesTitle: 'Game Guides',
  guidesWalkthroughs: 'walkthroughs & roadmaps',
  bookmarkedCountLabel: 'bookmarked',
  walkthroughsTab: 'Walkthroughs',
  melinaTab: 'Melina · Guide Agent',
  generateGuide: 'Generate Guide',
  allGuides: 'All Guides',
  askMelina: 'Ask Melina',
  bookmarked: 'Bookmarked',
  bookmark: 'Bookmark',
  searchGuidesPlaceholder: 'Search guides, secrets, regions, or collectibles...',
  bookmarkedOnly: 'Bookmarked',
  melinaTitle: 'Melina · AI Game Guide Agent',
  melinaSubtitle: 'Patch-accurate, spoiler-safe guidance & screenshot analysis',
  melinaVisionTitle: 'Melina Location & Map Awareness',
  melinaVisionSubtitle:
    'Analyzes on-screen maps, minimaps, and landmarks for structural navigation & walkthrough steps',
  melinaWelcome:
    'Melina (AI Guide Agent) online with Spoiler Shield active. Tell me:\n1. Game Title you are playing\n2. Your current progress / chapter (so I never spoil what is ahead)\n3. Whether you want subtle hints or full walkthroughs\n\nYou can also attach or paste a screenshot of your map, boss, puzzle, or loadout.',
  spoilerShieldProgress: 'Spoiler Shield & Progress',
  currentChapterArea: 'Current Chapter / Boss / Area',
  hintPreference: 'Hint Preference',
  autoMode: 'Auto',
  hintMode: 'Hint',
  walkthroughMode: 'Walkthrough',
  loggedMilestones: 'Logged Milestones',
  spatialMapTitle: 'Spatial Map & Navigation Directives',
  headingLabel: 'Heading',
  nearbyPoisLabel: 'Nearby Map Points',
  walkthroughDirectivesLabel: 'Walkthrough Directives',
  melinaInputPlaceholder: 'Ask Melina for a hint, boss counter, collectible path, or paste a screenshot...',

  progressTitle: 'Progress & Achievement Tracker',
  progressSubtitle:
    'Load a game from its PSNProfiles link or title, then validate unlocked trophies & milestones',
  checklistTab: 'Checklist Tracker',
  sonicTab: 'Sonic · Progress Agent',
  loadGameAchievements: 'Load Game Achievements',
  sonicTitle: 'Sonic · AI Game Progress & Achievement Tracker',
  sonicVisionTitle: 'Sonic Visual Milestone Recognition',
  sonicVisionSubtitle:
    'Continuously scans game summary & trophy screens to populate achievable achievement roadmaps',
  sonicWelcome:
    'Sonic (AI Progress & Achievement Tracker) ready with Missable Radar and Spoiler Shield active. Tell me: (1) your Game Title, (2) your current chapter or location, and (3) whether you want a casual story run or 100% Platinum/completion.',
  liveCampaignState: 'Live Campaign State',
  completionGoal: 'Completion Goal',
  casualStory: 'Casual Story',
  platinum100: '100% Platinum',
  hiddenTrophiesMasked: 'Spoiler Shield: Hidden Trophies Masked',
  completionEstimate: 'Completion Estimate',
  checkedMilestones: 'Checked Milestones',
  visualRoadmapSyncTitle: 'Visual Achievement Roadmap Sync',
  nextMilestoneLabel: 'Next Milestone',
  sonicInputPlaceholder: 'Report chapter clear, ask Sonic about a trophy, or scan missables...',
  trackBtn: 'Track',

  newsTitle: 'The Gaming Pulse',
  newsSubtitle:
    'Auto-refreshes every 12h · Top 5 hot news sent immediately or daily on Telegram',
  autoRefresh12hOn: '12h Auto-Refresh: ON',
  autoRefresh12hOff: '12h Auto-Refresh: OFF',
  listenBriefing: 'Listen Briefing',
  stopBriefing: 'Stop Briefing',
  refreshLiveNews: 'Refresh Live News',
  scanningLiveNews: 'Scanning Live News...',
  top5PulseTab: 'Top 5 Pulse',
  chloeLiveOpsTab: 'Chloe · Live Ops',
  chloeNewsletterTab: 'Chloe · Newsletter',
  chloeTitle: 'Chloe · Gaming News & Live Ops Agent',
  chloeSubtitle: 'Fast, verified, actionable gaming updates — zero clickbait',
  chloeWelcome:
    'Chloe (Gaming News & Live Ops Agent) online. Ask about latest patch notes, server status, expiring Twitch Drops/freebies, or meta shifts.',
  chloeInputPlaceholder: 'Ask Chloe for patch impacts, freebies, or server status...',
  askChloe: 'Ask Chloe',

  scraperEngineTitle: 'Autonomous Scraper Engine',
  streamsScanned: 'Streams Scanned',
  editionsCompiled: 'Editions Compiled',
  issuesUnit: 'issues',
  articlesUnit: 'articles',
  lastSweep: 'Last Sweep',
  nextSweep: 'Next Sweep',
  pendingSweep: 'Pending initial sweep',
  enableBgScraper: 'Enable Background Scraper',
  intervalMin: 'Interval (min)',
  platformFocus: 'Platform Focus',
  autoDistributeEditions: 'Auto-Distribute Fresh Editions',
  telegramChannelOptional: 'Telegram Channel / Target (optional)',
  webhookUrlOptional: 'Discord / Slack Webhook URL (optional)',
  emailSubscribersLabel: 'Email Subscribers (comma-separated)',
  saveAutomationSettings: 'Save Automation Settings',
  savingSettings: 'Saving Settings...',
  scrapeCompileNow: 'Scrape & Compile Now',
  compileDistribute: 'Compile & Distribute to Channels',
  compiling: 'Compiling...',
  compiledEditionsTitle: 'Chloe · Compiled Newsletter Editions',
  compiledEditionsSubtitle: 'Autonomously scraped from official & verified RSS gaming feeds',
  copyMarkdown: 'Copy Markdown',
  exportHtml: 'Export HTML',
  breakingNewsReleases: 'Breaking News & Releases',
  patchNotesMeta: 'Patch Notes & Meta',
  freebiesDrops: 'Freebies & Drops',
  noEditionsTitle: 'No Compiled Newsletter Editions Yet',
  noEditionsSubtitle:
    'Click Scrape & Compile Now to trigger Chloe’s live RSS scraper and generate your first curated gaming briefing.',
  deliveryLogTitle: 'Autonomous Delivery Log',
  monitoredStreamsTitle: 'Live Monitored Data Streams',
  sourceLink: 'Source',
};

const AR_STRINGS: TranslationDictionary = {
  switchToArabic: 'العربية',
  switchToEnglish: 'EN',
  languageLabel: 'لغة الواجهة والذكاء الاصطناعي',
  navChat: 'المساعد الذكي',
  navChatShort: 'المحادثة',
  navBossHub: 'الزعماء والعتاد',
  navBossHubShort: 'الزعماء',
  navGuides: 'أدلة الألعاب',
  navGuidesShort: 'الأدلة',
  navProgress: 'تتبع التقدم',
  navProgressShort: 'التقدم',
  navNews: 'أخبار الألعاب',
  navNewsShort: 'الأخبار',
  offlineBanner: 'وضع عدم الاتصال — تبقى بيانات الزعماء والتقدم المحفوظة متاحة.',
  installApp: 'تثبيت التطبيق',
  addToHomeScreen: 'إضافة إلى الشاشة الرئيسية',
  done: 'تم',
  verifiedSources: 'مصادر موثوقة',

  listen: 'استماع',
  stopAudio: 'إيقاف الصوت',
  generatingAudio: 'جارٍ توليد الصوت...',
  copy: 'نسخ',
  copied: 'تم النسخ',
  send: 'إرسال',
  cancel: 'إلغاء',
  save: 'حفظ',
  reset: 'إعادة ضبط',
  clear: 'مسح',
  remove: 'حذف',
  confirmRemove: 'تأكيد',
  close: 'إغلاق',
  all: 'الكل',

  screenFeed: 'بث الشاشة',
  cameraFeed: 'بث الكاميرا',
  scanFrame: 'فحص لقطة',
  cadence: 'التكرار',
  every4s: 'كل 4 ثوانٍ',
  every8s: 'كل 8 ثوانٍ',
  every15s: 'كل 15 ثانية',
  scanNow: 'افحص الآن',
  scanning: 'جارٍ الفحص...',
  pause: 'إيقاف مؤقت',
  resume: 'استئناف',
  stopFeed: 'إيقاف البث',
  hidePreview: 'إخفاء المعاينة',
  showPreview: 'إظهار المعاينة',
  standby: 'وضع الاستعداد',
  scanningFrame: 'جارٍ تحليل الإطار...',
  frameAnalyzed: 'تم تحليل اللقطة',
  autonomousActiveScreen: 'مراقبة الشاشة التلقائية نشطة',
  autonomousActiveCamera: 'مراقبة الكاميرا التلقائية نشطة',
  pausedScreen: 'متوقف مؤقتاً · الشاشة',
  pausedCamera: 'متوقف مؤقتاً · الكاميرا',
  lastAnalyzedFrame: 'آخر لقطة محللة',
  analyzingCapturedFrame: 'جارٍ تحليل اللقطة الملتقطة...',
  scansUnit: 'فحوصات',
  lastPrefix: 'آخر فحص',
  notScannedYet: 'لم يتم الفحص بعد',

  newConversation: 'محادثة جديدة',
  newShort: 'جديد',
  searchHistoryPlaceholder: 'ابحث في السجل...',
  historyLabel: 'السجل',
  pinnedLabel: 'المثبتة',
  recentLabel: 'الأخيرة',
  readyForIntel: 'جاهز لمعلومات الألعاب',
  questionSingular: 'سؤال',
  questionPlural: 'أسئلة',
  emptyLabel: 'فارغ',
  justNow: 'الآن',
  autoReadOn: 'القراءة التلقائية: مفعلة',
  autoReadOff: 'القراءة التلقائية: معطلة',
  chatVisionTitle: 'التشخيص البصري التلقائي المباشر',
  chatVisionSubtitle:
    'يراقب بث الكاميرا أو الشاشة باستمرار لتقديم ملاحظات تكتيكية فورية دون أوامر يدوية',
  chatWelcomeMessage:
    'RADAHN جاهز. اسأل عن أي ميكانيكية في الألعاب، استراتيجية قتال زعيم، بناء عتاد مثالي، إعدادات الهاردوير، أو فتح الإنجازات. المواضيع غير المتعلقة بالألعاب يتم رفضها تلقائياً.',
  quickPromptsTitle: 'استفسارات تكتيكية سريعة',
  quickPromptsSubtitle: 'ابدأ نقاشاً مركزاً بنقرة واحدة',
  askRadahnPlaceholder: 'اسأل عن الزعماء، العتاد، الألعاب...',
  chatErrorRetry: 'انتهت مهلة الطلب — يرجى إعادة المحاولة.',
  chatNoContextNote: 'تم فحص اللقطة — لم يتم رصد واجهة لعب أو مشكلة إعداد واضحة بعد.',
  monitoringGameplay: 'جارٍ مراقبة اللعب · لا توجد تغييرات جديدة.',
  retryBtn: 'إعادة المحاولة',
  topicFocusLabel: 'تركيز المحادثة',
  openHistoryAria: 'فتح سجل المحادثات',
  instantMatchesAria: 'نتائج سريعة من موسوعة الزعماء',
  autonomousScreenLabel: 'بث الشاشة',
  autonomousCameraLabel: 'بث الكاميرا',
  autonomousFrameLabel: 'فحص لقطة',
  autonomousPrefix: 'التشخيص التلقائي',
  visionDiagnosticError: 'تعذر تشغيل التشخيص البصري.',
  visionDiagnosticTimeout: 'انتهت مهلة التشخيص البصري — سيتم المحاولة في الدورة التالية.',

  bossHubTitle: 'مركز الزعماء والعتاد',
  bossHubSubtitle:
    'بحث تكتيكي فوري، تحليل مراحل القتال، توقيت المراوغة، وأفضل التجهيزات',
  bossCodexTab: 'موسوعة الزعماء',
  mimirTab: 'ميمير · مدرب الزعماء',
  generateBossBuild: 'توليد استراتيجية زعيم',
  searchBossPlaceholder: 'ابحث عن زعيم، لعبة، سلاح، أو نقطة ضعف...',
  allGames: 'كل الألعاب',
  bossCountSingular: 'زعيم',
  bossCountPlural: 'زعماء',
  mimirTitle: 'ميمير · مدرب قتال الزعماء الذكي',
  mimirWelcome:
    'ميمير (مدرب الزعماء الذكي) جاهز مع درع منع الحرق حسب المرحلة. اذكر اسم أي زعيم للتحضير السريع ومضادات المرحلة الأولى — أو صف الهجمة التي قتلتك وعتادك الحالي لتعديل الخطة فوراً.',
  mimirVisionTitle: 'تحليل ميمير التلقائي للقتال',
  mimirVisionSubtitle:
    'يكتشف مواجهات الزعماء تلقائياً ويولد نقاط الضعف ومضادات الحركات فوراً',
  fightLockGear: 'تحديد المواجهة والعتاد',
  targetBoss: 'الزعيم المستهدف',
  gameTitle: 'اسم اللعبة',
  spoilerShield: 'درع منع الحرق حسب المرحلة',
  phase1: 'المرحلة 1',
  phase2: 'المرحلة 2',
  fullFight: 'القتال كامل',
  currentGearBuild: 'عتادك / بناؤك الحالي',
  deathCallsLogged: 'تحليلات سبب الخسارة',
  mimirInputPlaceholder: 'اذكر اسم الزعيم أو الهجمة التي قتلتك لميمير...',
  coachMe: 'وجّهني',
  automatedBossCounterTitle: 'خطة الرد التلقائية على الزعيم',
  weaknessesLabel: 'نقاط الضعف',
  resistancesLabel: 'المقاومات',
  immediateCounterplanLabel: 'الخطة الفورية المضادة',
  moveCountersLabel: 'إشارات الهجمات والردود المكتشفة',
  triggerPrefix: 'الإشارة',
  counterPrefix: 'الرد',

  guidesTitle: 'أدلة الألعاب',
  guidesWalkthroughs: 'أدلة ومخططات تختيم',
  bookmarkedCountLabel: 'في المفضلة',
  walkthroughsTab: 'الأدلة الكاملة',
  melinaTab: 'ميلينا · مرشدة اللعب',
  generateGuide: 'توليد دليل لعب',
  allGuides: 'كل الأدلة',
  askMelina: 'اسأل ميلينا',
  bookmarked: 'محفوظ',
  bookmark: 'حفظ',
  searchGuidesPlaceholder: 'ابحث عن أدلة، أسرار، مناطق، أو مقتنيات...',
  bookmarkedOnly: 'المحفوظة',
  melinaTitle: 'ميلينا · مرشدة الألعاب الذكية',
  melinaSubtitle: 'توجيه دقيق متوافق مع آخر التحديثات، بدون حرق مع تحليل الصور',
  melinaVisionTitle: 'إدراك ميلينا للموقع والخرائط',
  melinaVisionSubtitle:
    'يحلل الخرائط الظاهرة على الشاشة والمعالم لتقديم توجيهات مسار وخطوات التختيم',
  melinaWelcome:
    'ميلينا (مرشدة الألعاب الذكية) متصلة مع درع منع الحرق. أخبرني بـ:\n1. اسم اللعبة التي تلعبها\n2. تقدمك / فصلك الحالي (حتى لا أحرق عليك القادم)\n3. هل تريد تلميحات خفيفة أم شرحاً كاملاً\n\nيمكنك أيضاً إرفاق أو لصق لقطة شاشة للخريطة أو الزعيم أو اللغز أو العتاد.',
  spoilerShieldProgress: 'درع الحرق والتقدم',
  currentChapterArea: 'الفصل / الزعيم / المنطقة الحالية',
  hintPreference: 'أسلوب التوجيه',
  autoMode: 'تلقائي',
  hintMode: 'تلميح',
  walkthroughMode: 'شرح كامل',
  loggedMilestones: 'الإنجازات المسجلة',
  spatialMapTitle: 'توجيهات الخريطة والملاحة المكانية',
  headingLabel: 'الاتجاه',
  nearbyPoisLabel: 'النقاط القريبة على الخريطة',
  walkthroughDirectivesLabel: 'خطوات المسار والتختيم',
  melinaInputPlaceholder: 'اسأل ميلينا عن تلميح، مسار مقتنيات، أو ألصق لقطة شاشة...',

  progressTitle: 'متتبع التقدم والإنجازات',
  progressSubtitle:
    'حمّل أي لعبة عبر رابط PSNProfiles أو اسمها، وتابع التروفيز والمراحل المفتوحة',
  checklistTab: 'قائمة المهام',
  sonicTab: 'سونيك · وكيل التقدم',
  loadGameAchievements: 'تحميل إنجازات اللعبة',
  sonicTitle: 'سونيك · وكيل التقدم والإنجازات الذكي',
  sonicVisionTitle: 'التعرف البصري على الإنجازات (سونيك)',
  sonicVisionSubtitle:
    'يمسح شاشات الملخص والتروفيز باستمرار لإنشاء وتحديث خارطة الإنجازات تلقائياً',
  sonicWelcome:
    'سونيك (وكيل التقدم والإنجازات) جاهز مع رادار المهام القابلة للفوات ودرع منع الحرق. أخبرني بـ: (1) اسم اللعبة، (2) فصلك أو موقعك الحالي، و(3) هل تلعب للقصة فقط أم للتختيم 100% / البلاتينيوم.',
  liveCampaignState: 'حالة الحملة المباشرة',
  completionGoal: 'هدف الإنجاز',
  casualStory: 'إنهاء القصة',
  platinum100: 'بلاتينيوم 100%',
  hiddenTrophiesMasked: 'درع الحرق: التروفيز السرية مخفية',
  completionEstimate: 'نسبة الإنجاز المقدرة',
  checkedMilestones: 'المعالم المكتملة',
  visualRoadmapSyncTitle: 'مزامنة خارطة الإنجازات البصرية',
  nextMilestoneLabel: 'الهدف التالي',
  sonicInputPlaceholder: 'سجّل إنهاء فصل، اسأل سونيك عن تروفي، أو افحص القابل للفوات...',
  trackBtn: 'تتبع',

  newsTitle: 'نبض الألعاب',
  newsSubtitle:
    'تحديث تلقائي كل 12 ساعة · أهم 5 أخبار عاجلة تُرسل فوراً أو يومياً على تيليجرام',
  autoRefresh12hOn: 'تحديث كل 12س: مفعل',
  autoRefresh12hOff: 'تحديث كل 12س: معطل',
  listenBriefing: 'استماع للموجز',
  stopBriefing: 'إيقاف الموجز',
  refreshLiveNews: 'تحديث الأخبار الآن',
  scanningLiveNews: 'جارٍ فحص الأخبار...',
  top5PulseTab: 'أهم 5 أخبار',
  chloeLiveOpsTab: 'كلوي · البث الحي',
  chloeNewsletterTab: 'كلوي · النشرة',
  chloeTitle: 'كلوي · وكيلة أخبار الألعاب والتحديثات الحية',
  chloeSubtitle: 'أخبار سريعة وموثوقة وقابلة للتنفيذ — بدون عناوين مضللة',
  chloeWelcome:
    'كلوي (وكيلة أخبار الألعاب والتحديثات الحية) متصلة. اسألني عن آخر ملاحظات التحديثات، حالة الخوادم، هدايا تويتش والألعاب المجانية، أو تغيرات الميتا.',
  chloeInputPlaceholder: 'اسأل كلوي عن تأثيرات الباتش، المجانيات، أو حالة السيرفرات...',
  askChloe: 'اسأل كلوي',

  scraperEngineTitle: 'محرك الجمع التلقائي للأخبار',
  streamsScanned: 'المقالات المفحوصة',
  editionsCompiled: 'النشرات المجمعة',
  issuesUnit: 'أعداد',
  articlesUnit: 'مقالاً',
  lastSweep: 'آخر مسح',
  nextSweep: 'المسح القادم',
  pendingSweep: 'بانتظار المسح الأول',
  enableBgScraper: 'تفعيل الجمع التلقائي بالخلفية',
  intervalMin: 'الفاصل الزمني (دقيقة)',
  platformFocus: 'تركيز المنصة',
  autoDistributeEditions: 'توزيع النشرات الجديدة تلقائياً',
  telegramChannelOptional: 'قناة / معرف تيليجرام (اختياري)',
  webhookUrlOptional: 'رابط Discord / Slack Webhook (اختياري)',
  emailSubscribersLabel: 'مشتركو البريد (مفصولة بفاصلة)',
  saveAutomationSettings: 'حفظ إعدادات الأتمتة',
  savingSettings: 'جارٍ الحفظ...',
  scrapeCompileNow: 'اجمع وأصدر النشرة الآن',
  compileDistribute: 'إصدار وتوزيع للقنوات',
  compiling: 'جارٍ التجميع...',
  compiledEditionsTitle: 'كلوي · أعداد النشرة المجمعة تلقائياً',
  compiledEditionsSubtitle: 'تُجمع تلقائياً من خلاصات RSS الرسمية والموثوقة للألعاب',
  copyMarkdown: 'نسخ Markdown',
  exportHtml: 'تصدير HTML',
  breakingNewsReleases: 'أخبار عاجلة وإصدارات',
  patchNotesMeta: 'التحديثات والميتا',
  freebiesDrops: 'مجانيات وهدايا محدودة',
  noEditionsTitle: 'لا توجد نشرات مجمعة بعد',
  noEditionsSubtitle:
    'اضغط على "اجمع وأصدر النشرة الآن" لتشغيل جامع كلوي المباشر وإصدار أول نشرة ألعاب.',
  deliveryLogTitle: 'سجل التوزيع التلقائي',
  monitoredStreamsTitle: 'تدفقات البيانات المراقبة مباشرة',
  sourceLink: 'المصدر',
};

export const UI_STRINGS: Record<AppLanguage, TranslationDictionary> = {
  en: EN_STRINGS,
  ar: AR_STRINGS,
};

export function getTranslations(lang: AppLanguage): TranslationDictionary {
  return UI_STRINGS[lang] ?? EN_STRINGS;
}

export function translateDifficulty(difficulty: string, lang: AppLanguage): string {
  if (lang !== 'ar') return difficulty;
  const map: Record<string, string> = {
    All: 'الكل',
    Standard: 'عادي',
    Hard: 'صعب',
    Extreme: 'صعب جداً',
    Nightmare: 'كابوسي',
    Beginner: 'مبتدئ',
    Intermediate: 'متوسط',
    Advanced: 'متقدم',
  };
  return map[difficulty] ?? difficulty;
}

export function translatePlatformLabel(platform: string, lang: AppLanguage): string {
  if (lang !== 'ar') return platform;
  const map: Record<string, string> = {
    'All Platforms': 'كل المنصات',
    PC: 'حاسوب (PC)',
    PlayStation: 'بلايستيشن',
    Xbox: 'إكس بوكس',
    Nintendo: 'نينتندو',
    Mobile: 'الجوال',
    Multiplatform: 'متعدد المنصات',
  };
  return map[platform] ?? platform;
}

export function translateGuideCategory(category: string, lang: AppLanguage): string {
  if (lang !== 'ar') return category;
  const map: Record<string, string> = {
    All: 'الكل',
    'Story Walkthrough': 'تختيم القصة',
    'Secrets & Collectibles': 'أسرار ومقتنيات',
    'Trophy Roadmap': 'خارطة التروفيز',
    'Mechanics & Combat': 'ميكانيكيات القتال',
    'Beginner Essentials': 'أساسيات البداية',
  };
  return map[category] ?? category;
}
