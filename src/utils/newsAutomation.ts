import type {
  AutonomousNewsScraperConfig,
  NewsletterEdition,
  ScrapedStreamArticle,
} from '../types/gaming';
import type { RawFeedArticle } from './gamingNews';

export const DEFAULT_SCRAPE_INTERVAL_MINUTES = 15;
export const MIN_SCRAPE_INTERVAL_MINUTES = 5;
export const MAX_SCRAPE_INTERVAL_MINUTES = 720;

export const DEFAULT_AUTONOMOUS_NEWS_CONFIG: AutonomousNewsScraperConfig = {
  enabled: true,
  scrapeIntervalMinutes: DEFAULT_SCRAPE_INTERVAL_MINUTES,
  autoDistribute: false,
  platformFocus: 'All Platforms',
  telegramTarget: '',
  webhookUrl: '',
  emailRecipients: [],
};

export function clampScrapeIntervalMinutes(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return DEFAULT_SCRAPE_INTERVAL_MINUTES;
  return Math.max(
    MIN_SCRAPE_INTERVAL_MINUTES,
    Math.min(MAX_SCRAPE_INTERVAL_MINUTES, Math.round(num))
  );
}

export function classifyScrapedArticleCategory(
  article: Pick<RawFeedArticle, 'title' | 'summary'>
): ScrapedStreamArticle['category'] {
  const text = `${article.title} ${article.summary}`.toLowerCase();
  if (
    /\b(free|giveaway|twitch drop|redeem code|ps plus|game pass|epic games store|discount|promo code|claim)\b/i.test(
      text
    )
  ) {
    return 'freebie';
  }
  if (
    /\b(patch|update|hotfix|nerf|buff|bug fix|maintenance|outage|server|balance|changelog|1\.\d|v\d+\.\d+)\b/i.test(
      text
    )
  ) {
    return 'patch';
  }
  return 'breaking';
}

export function toScrapedStreamArticles(articles: readonly RawFeedArticle[]): ScrapedStreamArticle[] {
  const seenUrls = new Set<string>();
  const out: ScrapedStreamArticle[] = [];
  const sorted = [...articles].sort((a, b) => b.publishedMs - a.publishedMs);

  for (const art of sorted) {
    const cleanUrl = art.url.trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);
    out.push({
      title: art.title.trim(),
      summary: art.summary.trim(),
      url: cleanUrl,
      sourceName: art.sourceName.trim(),
      platformHint: art.platformHint.trim(),
      publishedMs: art.publishedMs,
      category: classifyScrapedArticleCategory(art),
    });
  }
  return out;
}

export function diffFreshArticles(
  incoming: readonly ScrapedStreamArticle[],
  seenUrls: readonly string[],
  maxHistory = 250
): { fresh: ScrapedStreamArticle[]; nextSeenUrls: string[] } {
  const seenSet = new Set(seenUrls);
  const fresh: ScrapedStreamArticle[] = [];
  const merged = [...seenUrls];

  for (const item of incoming) {
    if (!seenSet.has(item.url)) {
      fresh.push(item);
      seenSet.add(item.url);
      merged.push(item.url);
    }
  }

  return {
    fresh,
    nextSeenUrls: merged.slice(-maxHistory),
  };
}

export function validatePublicWebhookUrl(rawUrl: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true, normalized: '' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalized: '', error: 'Enter a valid http:// or https:// webhook URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalized: '',
      error: 'Webhook URL must start with https:// or http://.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return {
      valid: false,
      normalized: '',
      error: 'Webhook URL must point to a public external endpoint.',
    };
  }

  return { valid: true, normalized: parsed.toString() };
}

export function validateEmailRecipientList(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,;]+/)
      : [];
  const seen = new Set<string>();
  const valid: string[] = [];
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  for (const item of items) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toLowerCase();
    if (!cleaned || !emailRegex.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    valid.push(cleaned);
    if (valid.length >= 25) break;
  }

  return valid;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function compileNewsletterEdition(params: {
  articles: readonly ScrapedStreamArticle[];
  editionNumber: number;
  platformFocus: string;
  aiIntroBrief?: string;
  nowIso?: string;
  lang?: 'en' | 'ar';
}): NewsletterEdition {
  const isAr = params.lang === 'ar';
  const compiledAt = params.nowIso ?? new Date().toISOString();
  const dateLabel = compiledAt.slice(0, 10);
  const pool =
    params.platformFocus === 'All Platforms'
      ? [...params.articles]
      : [
          ...params.articles.filter(
            (a) => a.platformHint.toLowerCase() === params.platformFocus.toLowerCase()
          ),
          ...params.articles.filter(
            (a) => a.platformHint.toLowerCase() !== params.platformFocus.toLowerCase()
          ),
        ];

  const breakingAndReleases = pool.filter((a) => a.category === 'breaking').slice(0, 4);
  const patchNotes = pool.filter((a) => a.category === 'patch').slice(0, 4);
  const freebiesAndDrops = pool.filter((a) => a.category === 'freebie').slice(0, 3);

  // Ensure breaking section has top items even if everything was categorized elsewhere
  if (breakingAndReleases.length === 0 && pool.length > 0) {
    breakingAndReleases.push(...pool.slice(0, 3));
  }

  const leadHeadline =
    breakingAndReleases[0]?.title ||
    pool[0]?.title ||
    (isAr ? 'موجز الألعاب المباشر' : 'Live Gaming Briefing');
  const subject = isAr
    ? `نبض RADAHN #${params.editionNumber} (${params.platformFocus}): ${leadHeadline.slice(0, 72)}`
    : `RADAHN Pulse #${params.editionNumber} (${params.platformFocus}): ${leadHeadline.slice(
        0,
        72
      )}`;
  const introBrief =
    params.aiIntroBrief?.trim() ||
    (isAr
      ? `مسح تلقائي للتدفقات المباشرة (${dateLabel}) جمع ${pool.length} تحديثاً موثقاً لمنصة ${params.platformFocus}.`
      : `Autonomous live-stream sweep (${dateLabel}) compiled ${pool.length} verified updates across ${params.platformFocus}.`);

  const breakingTitle = isAr ? 'أخبار عاجلة وإصدارات' : 'Breaking News & Releases';
  const patchTitle = isAr
    ? 'التحديثات والإصلاحات وحالة الخوادم'
    : 'Patches, Hotfixes & Server Status';
  const freebiesTitle = isAr ? 'مجانيات وهدايا وعروض' : 'Freebies, Drops & Deals';
  const readSourceLabel = isAr ? 'اقرأ المصدر' : 'Read source';
  const bannerLabel = isAr
    ? 'كلوي · نشرة الألعاب التلقائية'
    : 'CHLOE · AUTONOMOUS GAMING NEWSLETTER';

  const formatMdSection = (heading: string, list: readonly ScrapedStreamArticle[]) => {
    if (!list.length) return '';
    return [
      `## ${heading}`,
      ...list.map(
        (item) =>
          `- **${item.title}** (${item.sourceName} · ${item.platformHint}) — ${item.summary} [${readSourceLabel}](${item.url})`
      ),
    ].join('\n');
  };

  const markdownBody = [
    `# ${subject}`,
    introBrief,
    formatMdSection(breakingTitle, breakingAndReleases),
    formatMdSection(patchTitle, patchNotes),
    formatMdSection(freebiesTitle, freebiesAndDrops),
  ]
    .filter(Boolean)
    .join('\n\n');

  const formatTextSection = (heading: string, list: readonly ScrapedStreamArticle[]) => {
    if (!list.length) return '';
    return [
      `${heading.toUpperCase()}`,
      ...list.map((item) => `* ${item.title} [${item.sourceName}] — ${item.summary} (${item.url})`),
    ].join('\n');
  };

  const textBody = [
    subject,
    introBrief,
    formatTextSection(breakingTitle, breakingAndReleases),
    formatTextSection(patchTitle, patchNotes),
    formatTextSection(freebiesTitle, freebiesAndDrops),
  ]
    .filter(Boolean)
    .join('\n\n');

  const formatHtmlSection = (heading: string, list: readonly ScrapedStreamArticle[]) => {
    if (!list.length) return '';
    const rows = list
      .map(
        (item) => `
      <li style="margin-bottom:14px;padding:12px 14px;background:#11151E;border:1px solid #1E293B;border-radius:10px;">
        <div style="font-size:12px;color:#00D4FF;margin-bottom:4px;">${escapeHtml(
          item.sourceName
        )} · ${escapeHtml(item.platformHint)}</div>
        <a href="${escapeHtml(
          item.url
        )}" style="font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;">${escapeHtml(
          item.title
        )}</a>
        <p style="margin:6px 0 0;font-size:13px;line-height:1.5;color:#CBD5E1;">${escapeHtml(
          item.summary
        )}</p>
      </li>`
      )
      .join('');
    return `<h2 style="font-size:16px;color:#10B981;margin:22px 0 10px;">${escapeHtml(
      heading
    )}</h2><ul style="list-style:none;padding:0;margin:0;">${rows}</ul>`;
  };

  const htmlLang = isAr ? 'ar' : 'en';
  const htmlDir = isAr ? 'rtl' : 'ltr';
  const htmlFont = isAr
    ? "'Cairo',system-ui,-apple-system,sans-serif"
    : 'system-ui,-apple-system,sans-serif';

  const htmlBody = `<!doctype html><html lang="${htmlLang}" dir="${htmlDir}"><body style="margin:0;padding:24px;background:#090B10;color:#E2E8F0;font-family:${htmlFont};">
    <div style="max-width:640px;margin:0 auto;">
      <div style="font-size:12px;color:#00D4FF;font-weight:700;letter-spacing:0.06em;">${escapeHtml(
        bannerLabel
      )}</div>
      <h1 style="margin:8px 0 10px;font-size:22px;color:#FFFFFF;">${escapeHtml(subject)}</h1>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#CBD5E1;">${escapeHtml(
        introBrief
      )}</p>
      ${formatHtmlSection(breakingTitle, breakingAndReleases)}
      ${formatHtmlSection(patchTitle, patchNotes)}
      ${formatHtmlSection(freebiesTitle, freebiesAndDrops)}
    </div>
  </body></html>`;

  return {
    id: `edition-${params.editionNumber}-${Date.now()}`,
    editionNumber: params.editionNumber,
    compiledAt,
    platformFocus: params.platformFocus,
    subject,
    introBrief,
    breakingAndReleases,
    patchNotes,
    freebiesAndDrops,
    markdownBody,
    htmlBody,
    textBody,
    deliveryLog: [],
  };
}

export function formatNewsletterTelegramHtml(
  edition: NewsletterEdition,
  maxLength = 3900
): string {
  const header = `<b>${escapeHtml(edition.subject)}</b>\n\n${escapeHtml(edition.introBrief)}`;
  const items = [
    ...edition.breakingAndReleases.slice(0, 3),
    ...edition.patchNotes.slice(0, 2),
    ...edition.freebiesAndDrops.slice(0, 2),
  ];

  const lines: string[] = [];
  for (const item of items) {
    const line = `• <a href="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a> (${escapeHtml(
      item.sourceName
    )})`;
    const candidate = `${header}\n\n${[...lines, line].join('\n')}`;
    if (candidate.length > maxLength) break;
    lines.push(line);
  }

  const combined = lines.length > 0 ? `${header}\n\n${lines.join('\n')}` : header;
  return combined.length <= maxLength ? combined : `${combined.slice(0, maxLength - 3)}...`;
}
