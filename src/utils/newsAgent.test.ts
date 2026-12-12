import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NEWS_AGENT_MODEL_TIMEOUT_MS,
  NEWS_AGENT_SEARCH_TIMEOUT_MS,
  appendNewsAgentTurn,
  buildNewsAgentAttemptPlan,
  createDefaultNewsAgentState,
  detectOutOfLaneRequest,
  formatNewsAgentLines,
  formatNewsFocusLabel,
  isQuotaExhaustedError,
  isRetryableNewsAttemptError,
  normalizeNewsAgentFocus,
  parseNewsAgentInlineSegments,
  sanitizeNewsAgentReply,
  userExplicitlyAskedForRumors,
} from './newsAgent';

test('normalizeNewsAgentFocus and formatNewsFocusLabel handle valid and fallback modes', () => {
  assert.equal(normalizeNewsAgentFocus('patches'), 'patches');
  assert.equal(normalizeNewsAgentFocus('freebies'), 'freebies');
  assert.equal(normalizeNewsAgentFocus('unknown'), 'all');
  assert.equal(formatNewsFocusLabel('releases'), 'Releases & Servers');
  assert.equal(formatNewsFocusLabel('meta'), 'Meta & Issues');
});

test('userExplicitlyAskedForRumors only allows rumors when explicitly requested', () => {
  assert.equal(userExplicitlyAskedForRumors('Any Helldivers 2 patch notes today?'), false);
  assert.equal(userExplicitlyAskedForRumors('Any PS Plus free games expiring this week?'), false);
  assert.equal(userExplicitlyAskedForRumors('Any leaked GTA 6 release date rumors?'), true);
  assert.equal(userExplicitlyAskedForRumors('Check recent datamine findings for Elden Ring'), true);
});

test('detectOutOfLaneRequest redirects deep walkthroughs and build math while keeping patch/meta queries in-lane', () => {
  // In-lane patch/meta queries must NOT be blocked
  assert.equal(detectOutOfLaneRequest('Summarize Elden Ring patch 1.14 nerfs and buffs').outOfLane, false);
  assert.equal(detectOutOfLaneRequest('Are PSN servers down right now?').outOfLane, false);

  // Out-of-lane walkthroughs / boss phases / hardware / trophy roadmaps defer cleanly
  const bossCheck = detectOutOfLaneRequest('Give me a build calculator and boss strategy for Malenia');
  assert.equal(bossCheck.outOfLane, true);
  assert.equal(bossCheck.redirectTarget, 'Boss & Build Hub');

  const guideCheck = detectOutOfLaneRequest('Give me a full walkthrough for Act 2');
  assert.equal(guideCheck.outOfLane, true);
  assert.equal(guideCheck.redirectTarget, 'Game Guides');

  const trophyCheck = detectOutOfLaneRequest('Give me a platinum roadmap and missable achievement list');
  assert.equal(trophyCheck.outOfLane, true);
  assert.equal(trophyCheck.redirectTarget, 'Progress Tracker');
});

test('sanitizeNewsAgentReply strips filler intros and extracts Action / Deadline callout', () => {
  const raw = `Here is the latest gaming news:
**Headline / TL;DR:** Epic Games Store made Control free until Thursday.
**Key Updates:**
- **Free Store Game:** Control Standard Edition is $0 for PC players (Updated 2 hours ago).
- **Twitch Drops:** Earn two weapon skins by watching 2 hours of verified streams.
**Action / Deadline:** Claim Control before Nov 26 at 4:00 PM UTC.`;

  const sanitized = sanitizeNewsAgentReply(raw);
  assert.ok(sanitized.content.startsWith('**Headline / TL;DR:**'));
  assert.equal(sanitized.actionDeadline, 'Claim Control before Nov 26 at 4:00 PM UTC.');
});

test('formatNewsAgentLines and parseNewsAgentInlineSegments split sections and bold tokens cleanly', () => {
  const formatted = formatNewsAgentLines(
    '**Headline / TL;DR:** Patch 2.1 live. **Key Updates:** - **Weapon Buff:** Shotguns +15%.'
  );
  assert.equal(formatted.length, 3);
  assert.ok(formatted[1].startsWith('**Key Updates:**'));

  const segs = parseNewsAgentInlineSegments('- **Weapon Buff:** Shotguns +15%.');
  assert.equal(segs[1].bold, true);
  assert.equal(segs[1].text, 'Weapon Buff:');
});

test('appendNewsAgentTurn preserves session state immutably', () => {
  const initial = createDefaultNewsAgentState();
  const next = appendNewsAgentTurn(
    initial,
    { id: 'u1', role: 'user', content: 'Any freebies today?', timestamp: '2026-11-19T12:00:00Z' },
    { id: 'a1', role: 'agent', content: '**Headline / TL;DR:** Claim free game now.', timestamp: '2026-11-19T12:00:02Z' },
    { focusMode: 'freebies' }
  );

  assert.equal(initial.messages.length, 1);
  assert.equal(next.messages.length, 3);
  assert.equal(next.focusMode, 'freebies');
});

test('buildNewsAgentAttemptPlan skips Google Search when live feed context exists unless preferSearch is true or cooldown is active', () => {
  const withLiveFeeds = buildNewsAgentAttemptPlan({
    fastModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.1-flash-lite',
    hasLiveFeedContext: true,
    searchCooldownUntil: 0,
    nowMs: 10_000,
  });
  assert.equal(withLiveFeeds.length, 2);
  assert.equal(withLiveFeeds[0].useSearch, false);
  assert.equal(withLiveFeeds[0].model, 'gemini-4-hydrogen');
  assert.equal(withLiveFeeds[0].thinkingTier, 'low');
  assert.equal(withLiveFeeds[0].timeoutMs, NEWS_AGENT_MODEL_TIMEOUT_MS);

  const userQueryPreferSearch = buildNewsAgentAttemptPlan({
    fastModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.1-flash-lite',
    hasLiveFeedContext: true,
    preferSearch: true,
    searchCooldownUntil: 0,
    nowMs: 10_000,
  });
  assert.equal(userQueryPreferSearch.length, 4);
  assert.equal(userQueryPreferSearch[0].useSearch, true);
  assert.equal(userQueryPreferSearch[1].useSearch, true);
  assert.equal(userQueryPreferSearch[2].useSearch, false);

  const duringCooldown = buildNewsAgentAttemptPlan({
    fastModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.1-flash-lite',
    hasLiveFeedContext: false,
    searchCooldownUntil: 50_000,
    nowMs: 10_000,
  });
  assert.equal(duringCooldown.length, 2);
  assert.equal(duringCooldown.some((a) => a.useSearch), false);

  const withoutFeedsOrCooldown = buildNewsAgentAttemptPlan({
    fastModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.1-flash-lite',
    hasLiveFeedContext: false,
    searchCooldownUntil: 5_000,
    nowMs: 10_000,
  });
  assert.equal(withoutFeedsOrCooldown.length, 4);
  assert.equal(withoutFeedsOrCooldown[0].useSearch, true);
  assert.equal(withoutFeedsOrCooldown[0].timeoutMs, NEWS_AGENT_SEARCH_TIMEOUT_MS);
  assert.equal(withoutFeedsOrCooldown[2].useSearch, false);
  assert.equal(withoutFeedsOrCooldown[3].model, 'gemini-3.1-flash-lite');
});

test('isQuotaExhaustedError and isRetryableNewsAttemptError classify 429, 503, and timeout errors', () => {
  const err429 = new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}');
  assert.equal(isQuotaExhaustedError(err429), true);
  assert.equal(isRetryableNewsAttemptError(err429, true), true);

  const err503 = new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}');
  assert.equal(isRetryableNewsAttemptError(err503, false), true);

  assert.equal(isRetryableNewsAttemptError(new Error('News agent timeout after 16000ms'), false), true);
  assert.equal(isRetryableNewsAttemptError({ status: 400, message: 'Bad schema' }, false), false);
});

