export interface BossPhase {
  phaseNumber: number;
  title: string;
  hpThreshold: string;
  attackPatterns: string[];
  safeWindows: string[];
}

export interface BossLoadout {
  playstyle: string;
  weapon: string;
  charmsOrRelics: string[];
  skillsOrArts: string[];
  defensiveGear: string[];
  consumables: string[];
  rationale: string;
}

export interface BossGuide {
  id: string;
  bossName: string;
  gameTitle: string;
  genre: string;
  difficulty: 'Standard' | 'Hard' | 'Extreme' | 'Nightmare';
  arenaLocation?: string;
  weaknesses?: string[];
  imageUrl?: string;
  summary: string;
  phases: BossPhase[];
  positioningTips: string[];
  dodgingTips: string[];
  loadouts: BossLoadout[];
  isCustom?: boolean;
}

export interface GameCaseDossier {
  gameTitle: string;
  genre: string;
  platforms: string;
  coreCombatLoop: string;
  keyMechanics: string[];
  recommendedEndgameLoadout: string;
  elementalOrStaggerNotes: string;
}

export type ChatReplyKind = 'general_gaming' | 'boss_strategy' | 'refusal' | 'error';

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  kind: ChatReplyKind;
  bossGuide?: BossGuide;
  sources?: GamingNewsSource[];
  retryPrompt?: string;
  timestamp: string;
}

export type ChatTopicFocus =
  | 'All Topics'
  | 'Boss & Combat'
  | 'Builds & Gear'
  | 'Hardware & Settings'
  | 'Achievements';

export interface ChatSession {
  id: string;
  title: string;
  pinned?: boolean;
  topicFocus: ChatTopicFocus;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface MilestoneItem {
  id: string;
  title: string;
  type: 'story' | 'achievement';
  completed: boolean;
  description?: string;
}

export interface TrackedGame {
  id: string;
  title: string;
  platform: string;
  genre: string;
  hoursPlayed: number;
  imageUrl?: string;
  psnProfilesUrl?: string;
  items: MilestoneItem[];
  lastUpdated: string;
}

export interface GamingNewsItem {
  rank: number;
  headline: string;
  summary: string;
}

export interface GamingNewsSource {
  title: string;
  url: string;
}

export interface GamingNewsPulse {
  platformFilter: string;
  fetchedAt: string;
  language?: 'en' | 'ar';
  items: GamingNewsItem[];
  digestMessage: string;
  sources: GamingNewsSource[];
}

export type DailyDispatchStatus =
  | 'idle'
  | 'sent_via_api'
  | 'ready_for_dispatch'
  | 'failed';

export interface DailyDispatchRecord {
  dispatchedAt: string;
  localDate: string;
  scheduledSlot: string;
  telegramTarget: string;
  platformFilter: string;
  status: DailyDispatchStatus;
  detail: string;
  digestMessage: string;
  items: GamingNewsItem[];
}

export interface DailyNewsScheduleConfig {
  enabled: boolean;
  telegramTarget: string;
  platformFilter: string;
  sendTimes: string[];
  timeZone: string;
  language?: 'en' | 'ar';
  lastDispatchedSlotKeys?: string[];
  lastDispatchedAt?: string;
  lastDeliveryStatus?: DailyDispatchStatus;
  lastDeliveryDetail?: string;
  lastDispatch?: DailyDispatchRecord | null;
}

export interface TelegramGatewayInfo {
  configured: boolean;
  provider: 'telegram_bot' | 'none';
  botUsername?: string;
  botName?: string;
  hasDefaultChatId?: boolean;
  defaultChatId?: string;
}

export interface TelegramDiscoveredChat {
  chatId: string;
  title: string;
  username?: string;
  type: 'private' | 'group' | 'supergroup' | 'channel' | string;
}

export type GuideCategory =
  | 'Story Walkthrough'
  | 'Secrets & Collectibles'
  | 'Trophy Roadmap'
  | 'Mechanics & Combat'
  | 'Beginner Essentials';

export type GuideDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';

export interface GameGuideStep {
  id: string;
  stepNumber: number;
  title: string;
  detail: string;
  location?: string;
  completed?: boolean;
}

export interface GameGuide {
  id: string;
  title: string;
  gameTitle: string;
  category: GuideCategory;
  difficulty: GuideDifficulty;
  estimatedMinutes: number;
  summary: string;
  prerequisites: string[];
  missableWarnings: string[];
  steps: GameGuideStep[];
  proTips: string[];
  bookmarked?: boolean;
  isCustom?: boolean;
  updatedAt: string;
}

export type GuideHintPreference = 'auto' | 'hint' | 'walkthrough';

export interface GuideAgentMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  imagePreviewUrl?: string;
  milestoneCompleted?: string;
  suggestedNextStep?: string;
  needsProgressCheck?: boolean;
  sources?: GamingNewsSource[];
  isRefusal?: boolean;
  timestamp: string;
}

export interface GuideAgentSessionState {
  gameTitle: string;
  currentProgress: string;
  hintPreference: GuideHintPreference;
  milestones: string[];
  messages: GuideAgentMessage[];
  updatedAt: string;
}

export type BossPhaseCap = 'phase1' | 'phase2' | 'full';

export interface BossCoachMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  phaseUsed?: BossPhaseCap;
  isDeathDiagnosis?: boolean;
  sources?: GamingNewsSource[];
  isRefusal?: boolean;
  timestamp: string;
}

export interface BossCoachSessionState {
  bossName: string;
  gameTitle: string;
  reachedPhase: BossPhaseCap;
  currentGear: string;
  attemptsLogged: number;
  messages: BossCoachMessage[];
  updatedAt: string;
}

export type ProgressRunGoal = 'casual' | '100%';

export interface ProgressAgentMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  missableAlert?: string;
  completionEstimate?: number;
  newlyCompleted?: string[];
  sources?: GamingNewsSource[];
  isRefusal?: boolean;
  timestamp: string;
}

export interface ProgressAgentSessionState {
  gameTitle: string;
  currentChapter: string;
  runGoal: ProgressRunGoal;
  spoilerShieldEnabled: boolean;
  completionEstimatePct: number;
  completedMilestones: string[];
  activeMissableAlerts: string[];
  messages: ProgressAgentMessage[];
  updatedAt: string;
}

export type NewsAgentFocus = 'all' | 'patches' | 'releases' | 'freebies' | 'meta';

export interface NewsAgentMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  actionDeadline?: string;
  focusUsed?: NewsAgentFocus;
  detectedGame?: string;
  sources?: GamingNewsSource[];
  isOutOfLane?: boolean;
  isRefusal?: boolean;
  timestamp: string;
}

export interface NewsAgentSessionState {
  focusMode: NewsAgentFocus;
  gameOrPlatformFilter: string;
  messages: NewsAgentMessage[];
  updatedAt: string;
}

export type AppTab = 'chat' | 'boss-hub' | 'guides' | 'progress' | 'news';

export type VisionFeedSource = 'camera' | 'screen' | 'image';

export interface ChatVisionDiagnostic {
  isGamingContext: boolean;
  detectedGame: string;
  diagnosticCategory: string;
  hasNewFinding: boolean;
  headline: string;
  feedback: string;
  sourceType: VisionFeedSource;
  scannedAt: string;
}

export interface BossMoveCounter {
  attackName: string;
  telegraph: string;
  counter: string;
}

export interface BossVisionAnalysis {
  bossDetected: boolean;
  bossName: string;
  gameTitle: string;
  detectedPhase: string;
  threatLevel: 'Standard' | 'Hard' | 'Extreme' | 'Nightmare';
  weaknesses: string[];
  resistances: string[];
  immediateCounterStrategy: string;
  keyMoveCounters: BossMoveCounter[];
  recommendedPrep: string;
  scannedAt: string;
}

export interface MapPointOfInterest {
  name: string;
  direction: string;
  category: 'Objective' | 'Secret' | 'Shortcut' | 'Hazard' | 'Rest Point';
}

export interface MapVisionNavigation {
  mapOrLocationDetected: boolean;
  gameTitle: string;
  regionName: string;
  subAreaLandmark: string;
  playerPositionSummary: string;
  structuralNavigation: string[];
  walkthroughDirectives: string[];
  nearbyPointsOfInterest: MapPointOfInterest[];
  scannedAt: string;
}

export interface RoadmapMilestoneCandidate {
  title: string;
  type: 'story' | 'achievement';
  description: string;
  completed: boolean;
  priorityOrder: number;
}

export interface ProgressVisionScan {
  summaryScreenDetected: boolean;
  gameTitle: string;
  platform: string;
  detectedChapterOrArea: string;
  completionPct: number;
  recognizedCompleted: string[];
  achievableRoadmap: RoadmapMilestoneCandidate[];
  missableWarning?: string;
  scannedAt: string;
}

export interface ScrapedStreamArticle {
  title: string;
  summary: string;
  url: string;
  sourceName: string;
  platformHint: string;
  publishedMs: number;
  category: 'breaking' | 'patch' | 'freebie';
}

export interface NewsletterDeliveryEntry {
  channel: 'telegram' | 'webhook' | 'email' | 'archive';
  target: string;
  status: 'sent' | 'ready' | 'failed';
  detail: string;
  sentAt: string;
}

export interface NewsletterEdition {
  id: string;
  editionNumber: number;
  compiledAt: string;
  platformFocus: string;
  subject: string;
  introBrief: string;
  breakingAndReleases: ScrapedStreamArticle[];
  patchNotes: ScrapedStreamArticle[];
  freebiesAndDrops: ScrapedStreamArticle[];
  markdownBody: string;
  htmlBody: string;
  textBody: string;
  deliveryLog: NewsletterDeliveryEntry[];
}

export interface AutonomousNewsScraperConfig {
  enabled: boolean;
  scrapeIntervalMinutes: number;
  autoDistribute: boolean;
  platformFocus: string;
  telegramTarget: string;
  webhookUrl: string;
  emailRecipients: string[];
}

export interface AutonomousNewsStatusPayload {
  config: AutonomousNewsScraperConfig;
  lastScrapedAt: string | null;
  nextScrapeAt: string | null;
  totalArticlesScanned: number;
  newStoriesFoundLastRun: number;
  recentStreamArticles: ScrapedStreamArticle[];
  editions: NewsletterEdition[];
  gateway: {
    telegramConfigured: boolean;
    emailConfigured: boolean;
  };
}

