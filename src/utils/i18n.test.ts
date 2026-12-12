import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UI_STRINGS,
  getTranslations,
  normalizeLanguage,
  translateDifficulty,
  translateGuideCategory,
  translatePlatformLabel,
} from './i18n.ts';
import { compileNewsletterEdition } from './newsAutomation.ts';
import { buildNewsBriefingScript, formatNewsRefreshCountdown } from './gamingNews.ts';
import { detectOutOfLaneRequest, sanitizeNewsAgentReply } from './newsAgent.ts';
import { extractProgressMetadataFromReply } from './progressAgent.ts';
import { getNextRunLabel } from './newsSchedule.ts';
import { STRICT_REFUSAL_AR, getStrictRefusal, normalizeAgentReply } from './topicGuard.ts';

test('normalizeLanguage maps ar variants to ar and defaults to en', () => {
  assert.equal(normalizeLanguage('ar'), 'ar');
  assert.equal(normalizeLanguage('ar-EG'), 'ar');
  assert.equal(normalizeLanguage('AR'), 'ar');
  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage(''), 'en');
  assert.equal(normalizeLanguage(undefined), 'en');
});

test('EN and AR dictionaries share identical translation keys and non-empty values', () => {
  const enKeys = Object.keys(UI_STRINGS.en).sort();
  const arKeys = Object.keys(UI_STRINGS.ar).sort();
  assert.deepEqual(arKeys, enKeys);

  for (const key of enKeys) {
    const k = key as keyof typeof UI_STRINGS.en;
    assert.ok(UI_STRINGS.en[k].trim().length > 0, `Missing EN text for ${key}`);
    assert.ok(UI_STRINGS.ar[k].trim().length > 0, `Missing AR text for ${key}`);
  }
});

test('localized helper translators map difficulties, platforms, and categories in Arabic', () => {
  assert.equal(translateDifficulty('Nightmare', 'ar'), 'كابوسي');
  assert.equal(translateDifficulty('Nightmare', 'en'), 'Nightmare');
  assert.equal(translatePlatformLabel('All Platforms', 'ar'), 'كل المنصات');
  assert.equal(translatePlatformLabel('Mobile', 'ar'), 'الجوال');
  assert.equal(translateGuideCategory('Trophy Roadmap', 'ar'), 'خارطة التروفيز');
  assert.equal(getTranslations('ar').navChat, 'المساعد الذكي');
  assert.equal(
    getNextRunLabel(
      {
        enabled: false,
        telegramTarget: '',
        platformFilter: 'All Platforms',
        sendTimes: ['09:00'],
        timeZone: 'UTC',
      },
      new Date(),
      'ar'
    ),
    'متوقف مؤقتاً'
  );
});

test('compileNewsletterEdition produces Arabic RTL HTML and Arabic section headings when lang=ar', () => {
  const edition = compileNewsletterEdition({
    articles: [
      {
        title: 'Elden Ring Nightreign Patch 1.04',
        summary: 'Major balance tuning for solo runs.',
        url: 'https://example.com/patch',
        sourceName: 'Eurogamer',
        platformHint: 'PC',
        publishedMs: Date.parse('2026-11-27T10:00:00.000Z'),
        category: 'patch',
      },
      {
        title: 'Free Weekend Steam Drop',
        summary: 'Claim before Sunday night.',
        url: 'https://example.com/free',
        sourceName: 'PC Gamer',
        platformHint: 'PC',
        publishedMs: Date.parse('2026-11-27T09:00:00.000Z'),
        category: 'freebie',
      },
    ],
    editionNumber: 7,
    platformFocus: 'All Platforms',
    nowIso: '2026-11-27T10:00:00.000Z',
    lang: 'ar',
  });

  assert.match(edition.subject, /^نبض RADAHN #7/);
  assert.match(edition.htmlBody, /<html lang="ar" dir="rtl">/);
  assert.match(edition.markdownBody, /التحديثات والإصلاحات وحالة الخوادم/);
  assert.match(edition.markdownBody, /مجانيات وهدايا وعروض/);
});

test('Arabic news briefing script, countdown, out-of-lane redirect, and progress parser work cleanly', () => {
  const script = buildNewsBriefingScript(
    [{ rank: 1, headline: 'تحديث جديد', summary: 'تفاصيل التوازن.' }],
    'ar'
  );
  assert.match(script, /^نبض الألعاب/);
  assert.match(script, /الخبر رقم 1:/);

  assert.equal(formatNewsRefreshCountdown(null, Date.now(), 1000, 'ar'), 'بانتظار الجلب الأول');

  const lane = detectOutOfLaneRequest('how do i beat this boss phases', 'ar');
  assert.equal(lane.outOfLane, true);
  assert.match(lane.redirectMessage ?? '', /مركز الزعماء والعتاد/);

  const sanitized = sanitizeNewsAgentReply(
    '**العنوان / الملخص:** تحديث جديد\n**الإجراء / الموعد النهائي:** ينتهي غداً'
  );
  assert.equal(sanitized.actionDeadline, 'ينتهي غداً');

  const progress = extractProgressMetadataFromReply(
    '**الحالة الحالية:** قلعة ستورمفيل — ~45%\n**المكتمل حديثاً:**\n- هزيمة مارجيت\n**تنبيه قابل للفوات:** تحدث مع التاجر قبل دخول القاعة\n**المسار الأمثل التالي:**\n1. تقدم للشمال'
  );
  assert.equal(progress.updatedChapter, 'قلعة ستورمفيل');
  assert.equal(progress.completionEstimatePct, 45);
  assert.deepEqual(progress.newlyCompleted, ['هزيمة مارجيت']);
  assert.match(progress.missableAlert, /تحدث مع التاجر/);

  assert.equal(getStrictRefusal('ar'), STRICT_REFUSAL_AR);
  assert.equal(normalizeAgentReply(STRICT_REFUSAL_AR, undefined, 'ar').isRefusal, true);
});

