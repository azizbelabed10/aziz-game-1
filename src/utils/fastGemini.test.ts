import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GEMINI_TIMEOUT_MS,
  ModelHealthTracker,
  PRIMARY_FAST_MODEL,
  SECONDARY_FAST_MODEL,
  TimedResponseCache,
  buildDefaultFastCandidates,
  buildGroundedAttemptPlan,
  isDailyQuotaExhaustedError,
  isLikelyBossChatQuery,
  isRetryableFastModelError,
  parseGroundedTagBlock,
} from './fastGemini';

test('buildDefaultFastCandidates prioritizes gemini-4-hydrogen with low thinking tier', () => {
  const candidates = buildDefaultFastCandidates();
  assert.equal(PRIMARY_FAST_MODEL, 'gemini-4-hydrogen');
  assert.equal(SECONDARY_FAST_MODEL, 'gemini-3.1-flash-lite');
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates[0], { model: 'gemini-4-hydrogen', thinkingTier: 'low' });
  assert.deepEqual(candidates[1], { model: 'gemini-3.1-flash-lite', thinkingTier: 'minimal' });
  assert.ok(DEFAULT_GEMINI_TIMEOUT_MS <= 10_000);
});

test('ModelHealthTracker places daily quota exhausted models into extended cooldown', () => {
  const tracker = new ModelHealthTracker(45_000, 20_000, 1_800_000);
  const candidates = buildDefaultFastCandidates();

  // Initially preserves default order
  assert.equal(tracker.orderCandidates(candidates, 1_000)[0].model, 'gemini-4-hydrogen');

  // Daily quota error triggers extended 30m cooldown
  const dailyErr = new Error(
    '{"error":{"code":429,"message":"Generate content requests per day limit exceeded on Free Tier.","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"55444s"}]}}'
  );
  assert.equal(isDailyQuotaExhaustedError(dailyErr), true);
  tracker.markUnhealthy('gemini-4-hydrogen', dailyErr, 1_000);

  // Even 10 minutes later, gemini-4-hydrogen stays cooled down so fallback leads cleanly
  assert.equal(tracker.isInCooldown('gemini-4-hydrogen', 600_000), true);
  assert.equal(tracker.orderCandidates(candidates, 600_000)[0].model, 'gemini-3.1-flash-lite');

  // Short RPM burst recovers in 20s
  tracker.markUnhealthy('gemini-3.1-flash-lite', { status: 429, message: 'Rate limit' }, 1_000);
  assert.equal(tracker.isInCooldown('gemini-3.1-flash-lite', 15_000), true);
  assert.equal(tracker.isInCooldown('gemini-3.1-flash-lite', 22_000), false);
});

test('buildGroundedAttemptPlan tries search grounding first across healthy models before ungrounded fallback', () => {
  const plan = buildGroundedAttemptPlan({
    orderedCandidates: buildDefaultFastCandidates(),
    allowSearch: true,
    searchCooldownUntil: 0,
    nowMs: 10_000,
  });
  assert.equal(plan.length, 4);
  assert.equal(plan[0].useSearch, true);
  assert.equal(plan[0].model, 'gemini-4-hydrogen');
  assert.equal(plan[1].useSearch, true);
  assert.equal(plan[1].model, 'gemini-3.1-flash-lite');
  assert.equal(plan[2].useSearch, false);

  const coolingSearch = buildGroundedAttemptPlan({
    orderedCandidates: buildDefaultFastCandidates(),
    allowSearch: true,
    searchCooldownUntil: 50_000,
    nowMs: 10_000,
  });
  assert.equal(coolingSearch.length, 2);
  assert.equal(coolingSearch.every((a) => !a.useSearch), true);

  const healthyOnly = buildGroundedAttemptPlan({
    orderedCandidates: buildDefaultFastCandidates(),
    allowSearch: true,
    searchCooldownUntil: 0,
    coolingModels: new Set(['gemini-4-hydrogen']),
    nowMs: 10_000,
  });
  assert.deepEqual(
    healthyOnly.map((a) => [a.model, a.useSearch]),
    [
      ['gemini-3.1-flash-lite', true],
      ['gemini-3.1-flash-lite', false],
    ]
  );
});

test('parseGroundedTagBlock strips metadata tags and preserves clean markdown', () => {
  const raw = 'Explore **Stormveil Castle** north gate.\n[MILESTONE: Margit Defeated]\n[NEXT: Talk to Nepheli Loux]';
  const parsed = parseGroundedTagBlock(raw);
  assert.equal(parsed.cleanText, 'Explore **Stormveil Castle** north gate.');
  assert.equal(parsed.tags.MILESTONE, 'Margit Defeated');
  assert.equal(parsed.tags.NEXT, 'Talk to Nepheli Loux');
});

test('isRetryableFastModelError identifies timeouts, 503, 429, and 404 while ignoring 400 validation errors', () => {
  assert.equal(isRetryableFastModelError({ status: 503 }), true);
  assert.equal(isRetryableFastModelError({ status: 429 }), true);
  assert.equal(isRetryableFastModelError({ status: 404 }), true);
  assert.equal(isRetryableFastModelError(new Error('Gemini timeout after 8500ms')), true);
  assert.equal(isRetryableFastModelError({ status: 400, message: 'Invalid argument' }), false);
});

test('isLikelyBossChatQuery distinguishes boss fight queries from general build/hardware chat', () => {
  assert.equal(isLikelyBossChatQuery('Malenia boss strategy & bleed build'), true);
  assert.equal(isLikelyBossChatQuery('How to dodge Waterfowl Dance'), true);
  assert.equal(isLikelyBossChatQuery('1440p 144Hz GPU & display settings'), false);
  assert.equal(isLikelyBossChatQuery('Best talisman for bleed build in Elden Ring?'), false);
});

test('TimedResponseCache enforces TTL expiration and max capacity eviction', () => {
  const cache = new TimedResponseCache<string>(2);
  cache.set('k1', 'v1', 5_000, 1_000);
  cache.set('k2', 'v2', 10_000, 1_000);
  assert.equal(cache.get('k1', 4_000), 'v1');
  assert.equal(cache.get('k1', 6_500), undefined);

  cache.set('k3', 'v3', 10_000, 7_000);
  cache.set('k4', 'v4', 10_000, 7_000);
  // k2 should have been evicted when k4 pushed size over 2
  assert.equal(cache.has('k2', 7_000), false);
  assert.equal(cache.get('k3', 7_000), 'v3');
  assert.equal(cache.get('k4', 7_000), 'v4');
});
