export const PRIMARY_FAST_MODEL = 'gemini-4-hydrogen';
export const SECONDARY_FAST_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_GEMINI_TIMEOUT_MS = 10_000;
export const GROUNDED_SEARCH_TIMEOUT_MS = 14_000;
export const MODEL_UNHEALTHY_COOLDOWN_MS = 45_000;
export const MODEL_QUOTA_COOLDOWN_MS = 20_000;
export const MODEL_DAILY_QUOTA_COOLDOWN_MS = 30 * 60 * 1000;

export type ThinkingTier = 'minimal' | 'low';

export interface FastModelCandidate {
  model: string;
  thinkingTier: ThinkingTier;
}

export interface GroundedAttemptSpec {
  model: string;
  thinkingTier: ThinkingTier;
  useSearch: boolean;
  timeoutMs: number;
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string };
  const msg = String(errObj?.message ?? err ?? '');
  return (
    errObj?.status === 429 ||
    msg.includes('"code":429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota')
  );
}

export function isDailyQuotaExhaustedError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string };
  const msg = String(errObj?.message ?? err ?? '');
  const lower = msg.toLowerCase();
  if (!isQuotaOrRateLimitError(err)) return false;
  if (
    lower.includes('per day') ||
    lower.includes('perday') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('limit: 20')
  ) {
    return true;
  }
  const retryMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (retryMatch && Number(retryMatch[1]) >= 120) {
    return true;
  }
  return false;
}

export function isUnavailableOrTimeoutError(err: unknown): boolean {
  const errObj = err as { status?: number; name?: string; message?: string };
  const msg = String(errObj?.message ?? err ?? '').toLowerCase();
  return (
    errObj?.status === 503 ||
    errObj?.name === 'AbortError' ||
    errObj?.name === 'TimeoutError' ||
    msg.includes('"code":503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export function isRetryableFastModelError(err: unknown): boolean {
  const errObj = err as { status?: number };
  return (
    errObj?.status === 404 ||
    isQuotaOrRateLimitError(err) ||
    isUnavailableOrTimeoutError(err)
  );
}

export class ModelHealthTracker {
  private readonly cooldownUntilByModel = new Map<string, number>();
  private readonly cooldownMs: number;
  private readonly quotaCooldownMs: number;
  private readonly dailyQuotaCooldownMs: number;

  constructor(
    cooldownMs = MODEL_UNHEALTHY_COOLDOWN_MS,
    quotaCooldownMs = MODEL_QUOTA_COOLDOWN_MS,
    dailyQuotaCooldownMs = MODEL_DAILY_QUOTA_COOLDOWN_MS
  ) {
    this.cooldownMs = cooldownMs;
    this.quotaCooldownMs = quotaCooldownMs;
    this.dailyQuotaCooldownMs = dailyQuotaCooldownMs;
  }

  markUnhealthy(model: string, err: unknown, nowMs = Date.now()): void {
    if (!model) return;
    if (!isRetryableFastModelError(err)) return;
    let duration = this.cooldownMs;
    if (isDailyQuotaExhaustedError(err)) {
      duration = this.dailyQuotaCooldownMs;
    } else if (isQuotaOrRateLimitError(err)) {
      duration = this.quotaCooldownMs;
    }
    this.cooldownUntilByModel.set(model, nowMs + duration);
  }

  markHealthy(model: string): void {
    if (!model) return;
    this.cooldownUntilByModel.delete(model);
  }

  isInCooldown(model: string, nowMs = Date.now()): boolean {
    const until = this.cooldownUntilByModel.get(model);
    if (until === undefined) return false;
    if (nowMs >= until) {
      this.cooldownUntilByModel.delete(model);
      return false;
    }
    return true;
  }

  getCooldownUntil(model: string, nowMs = Date.now()): number {
    if (!this.isInCooldown(model, nowMs)) return 0;
    return this.cooldownUntilByModel.get(model) ?? 0;
  }

  orderCandidates<T extends { model: string }>(candidates: readonly T[], nowMs = Date.now()): T[] {
    const healthy: T[] = [];
    const cooling: T[] = [];

    for (const candidate of candidates) {
      if (this.isInCooldown(candidate.model, nowMs)) {
        cooling.push(candidate);
      } else {
        healthy.push(candidate);
      }
    }

    cooling.sort(
      (a, b) => this.getCooldownUntil(a.model, nowMs) - this.getCooldownUntil(b.model, nowMs)
    );

    return [...healthy, ...cooling];
  }
}

export function buildDefaultFastCandidates(): FastModelCandidate[] {
  return [
    { model: PRIMARY_FAST_MODEL, thinkingTier: 'low' },
    { model: SECONDARY_FAST_MODEL, thinkingTier: 'minimal' },
  ];
}

export function buildGroundedAttemptPlan(params: {
  orderedCandidates: readonly FastModelCandidate[];
  allowSearch: boolean;
  searchCooldownUntil: number;
  coolingModels?: ReadonlySet<string>;
  nowMs?: number;
  searchTimeoutMs?: number;
  fallbackTimeoutMs?: number;
}): GroundedAttemptSpec[] {
  const now = params.nowMs ?? Date.now();
  const searchTimeout = params.searchTimeoutMs ?? GROUNDED_SEARCH_TIMEOUT_MS;
  const fallbackTimeout = params.fallbackTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const canTrySearch = params.allowSearch && now >= params.searchCooldownUntil;

  const healthy = params.coolingModels
    ? params.orderedCandidates.filter((c) => !params.coolingModels!.has(c.model))
    : [...params.orderedCandidates];
  const cooling = params.coolingModels
    ? params.orderedCandidates.filter((c) => params.coolingModels!.has(c.model))
    : [];

  const primaryPool = healthy.length > 0 ? healthy : cooling;
  const plan: GroundedAttemptSpec[] = [];

  if (canTrySearch) {
    for (const c of primaryPool) {
      plan.push({
        model: c.model,
        thinkingTier: c.thinkingTier,
        useSearch: true,
        timeoutMs: searchTimeout,
      });
    }
  }

  for (const c of primaryPool) {
    plan.push({
      model: c.model,
      thinkingTier: c.thinkingTier,
      useSearch: false,
      timeoutMs: fallbackTimeout,
    });
  }

  return plan;
}

export function parseGroundedTagBlock(rawText: string): {
  cleanText: string;
  tags: Record<string, string>;
} {
  const tags: Record<string, string> = {};
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];

  for (const line of lines) {
    const m = line.match(/^\s*\[([A-Z_]+)\s*:\s*([^\]]+)\]\s*$/);
    if (m) {
      tags[m[1].toUpperCase()] = m[2].trim();
    } else {
      kept.push(line);
    }
  }

  return {
    cleanText: kept.join('\n').trim(),
    tags,
  };
}

const BOSS_QUERY_PATTERN =
  /\b(boss|phase|phases|fight|defeat|beat|cheese|dodge|parry|malenia|radahn|margit|isshin|grimm|radagon|maliketh|messmer|consort|valkyrie|sigrun|elden beast|nameless king|orphan of kos|sisters? friede|gael|midir|genichiro|lady butterfly|guardian ape|owl father|demon of hatred|hornet|radiance|hollow knight|godrick|mohg|morgott|rennala|rykard|fire giant|placidusax|commander|phase\s*[123])\b/i;

export function isLikelyBossChatQuery(message: string): boolean {
  return BOSS_QUERY_PATTERN.test(message);
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TimedResponseCache<T = unknown> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 150) {
    this.maxEntries = maxEntries;
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (nowMs >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  has(key: string, nowMs = Date.now()): boolean {
    return this.get(key, nowMs) !== undefined;
  }

  set(key: string, value: T, ttlMs = 30 * 60 * 1000, nowMs = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: nowMs + Math.max(1, ttlMs),
    });
  }

  clear(): void {
    this.store.clear();
  }
}
