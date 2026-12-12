import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampScrapeIntervalMinutes,
  classifyScrapedArticleCategory,
  compileNewsletterEdition,
  diffFreshArticles,
  formatNewsletterTelegramHtml,
  toScrapedStreamArticles,
  validateEmailRecipientList,
  validatePublicWebhookUrl,
} from './newsAutomation';
import type { RawFeedArticle } from './gamingNews';

test('clampScrapeIntervalMinutes bounds intervals between 5 and 720', () => {
  assert.equal(clampScrapeIntervalMinutes(1), 5);
  assert.equal(clampScrapeIntervalMinutes(15), 15);
  assert.equal(clampScrapeIntervalMinutes(1200), 720);
  assert.equal(clampScrapeIntervalMinutes('not-a-number'), 15);
});

test('classifyScrapedArticleCategory separates freebies, patches, and breaking news', () => {
  assert.equal(
    classifyScrapedArticleCategory({
      title: 'Epic Games Store Free Giveaway Live Until Thursday',
      summary: 'Claim two games free.',
    }),
    'freebie'
  );
  assert.equal(
    classifyScrapedArticleCategory({
      title: 'Helldivers 2 Patch v1.04 Notes: Major Buffs and Bug Fixes',
      summary: 'Balance updates and server stability.',
    }),
    'patch'
  );
  assert.equal(
    classifyScrapedArticleCategory({
      title: 'Monster Hunter Wilds Announces Worldwide Launch Date',
      summary: 'Confirmed release window and trailer.',
    }),
    'breaking'
  );
});

test('diffFreshArticles deduplicates against previously seen URLs', () => {
  const raw: RawFeedArticle[] = [
    {
      title: 'New Patch Notes',
      summary: 'Hotfix released.',
      url: 'https://example.com/patch-1',
      sourceName: 'PC Gamer',
      platformHint: 'PC',
      publishedMs: 2000,
    },
    {
      title: 'Old Story',
      summary: 'Already seen.',
      url: 'https://example.com/old-1',
      sourceName: 'Eurogamer',
      platformHint: 'Multiplatform',
      publishedMs: 1000,
    },
  ];
  const stream = toScrapedStreamArticles(raw);
  const diff = diffFreshArticles(stream, ['https://example.com/old-1']);
  assert.equal(diff.fresh.length, 1);
  assert.equal(diff.fresh[0].url, 'https://example.com/patch-1');
  assert.equal(diff.nextSeenUrls.length, 2);
});

test('validatePublicWebhookUrl rejects localhost and private IP SSRF targets', () => {
  assert.equal(validatePublicWebhookUrl('').valid, true);
  assert.equal(validatePublicWebhookUrl('https://discord.com/api/webhooks/123/abc').valid, true);
  assert.equal(validatePublicWebhookUrl('http://localhost:3000/hook').valid, false);
  assert.equal(validatePublicWebhookUrl('http://127.0.0.1:8080/hook').valid, false);
  assert.equal(validatePublicWebhookUrl('http://192.168.1.10/hook').valid, false);
  assert.equal(validatePublicWebhookUrl('http://169.254.169.254/latest').valid, false);
  assert.equal(validatePublicWebhookUrl('ftp://example.com/hook').valid, false);
});

test('validateEmailRecipientList cleans, lowercases, and deduplicates email addresses', () => {
  const cleaned = validateEmailRecipientList('Alice@Test.com, invalid-email; bob@example.org alice@test.com');
  assert.deepEqual(cleaned, ['alice@test.com', 'bob@example.org']);
});

test('compileNewsletterEdition generates structured sections and HTML/Markdown/Text bodies', () => {
  const articles = toScrapedStreamArticles([
    {
      title: 'GTA 6 Trailer 2 Confirmed',
      summary: 'Official release schedule updated.',
      url: 'https://example.com/news-1',
      sourceName: 'GameSpot',
      platformHint: 'PlayStation',
      publishedMs: 5000,
    },
    {
      title: 'Elden Ring Patch 1.15 Balance Notes',
      summary: 'Weapon stamina buffs and crash fix.',
      url: 'https://example.com/patch-2',
      sourceName: 'Eurogamer',
      platformHint: 'PC',
      publishedMs: 4000,
    },
    {
      title: 'Claim Free Twitch Drops This Weekend',
      summary: 'Expiring cosmetics reward.',
      url: 'https://example.com/free-3',
      sourceName: 'PC Gamer',
      platformHint: 'PC',
      publishedMs: 3000,
    },
  ]);

  const edition = compileNewsletterEdition({
    articles,
    editionNumber: 4,
    platformFocus: 'PC',
    aiIntroBrief: 'Major Elden Ring weapon buffs headline today alongside weekend Twitch Drops.',
    nowIso: '2026-11-22T12:00:00.000Z',
  });

  assert.equal(edition.editionNumber, 4);
  assert.match(edition.subject, /RADAHN Pulse #4/);
  assert.equal(edition.breakingAndReleases.length, 1);
  assert.equal(edition.patchNotes.length, 1);
  assert.equal(edition.freebiesAndDrops.length, 1);
  assert.match(edition.markdownBody, /## Patches, Hotfixes & Server Status/);
  assert.match(edition.htmlBody, /CHLOE · AUTONOMOUS GAMING NEWSLETTER/);
  assert.match(edition.textBody, /FREEBIES, DROPS & DEALS/);
});

test('formatNewsletterTelegramHtml escapes HTML special characters and obeys Telegram length cap', () => {
  const articles = toScrapedStreamArticles([
    {
      title: 'Mario & Luigi <RPG> Patch & Buffs',
      summary: 'Balance details',
      url: 'https://example.com/news?a=1&b=2',
      sourceName: 'Game & Watch',
      platformHint: 'Nintendo',
      publishedMs: 5000,
    },
  ]);

  const edition = compileNewsletterEdition({
    articles,
    editionNumber: 7,
    platformFocus: 'All Platforms',
    aiIntroBrief: 'Updates <all> & more.',
    nowIso: '2026-11-28T12:00:00.000Z',
  });

  const html = formatNewsletterTelegramHtml(edition, 500);
  assert.ok(html.length <= 500);
  assert.ok(html.includes('&amp;'));
  assert.ok(html.includes('&lt;RPG&gt;'));
  assert.ok(!html.includes('<RPG>'));
});
