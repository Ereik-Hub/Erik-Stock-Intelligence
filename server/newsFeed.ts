import type { CitationItem, VerifiedNewsItem } from '../src/shared/types.ts';

const RSS_FEEDS = [
  {
    sourceName: 'Economic Times Markets',
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
  },
  {
    sourceName: 'Mint Markets',
    url: 'https://www.livemint.com/rss/markets',
  },
  {
    sourceName: 'Business Standard Markets',
    url: 'https://www.business-standard.com/rss/markets-106.rss',
  },
];

function stripCdataAndHtml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? stripCdataAndHtml(m[1]) : '';
}

function classifyHeadlineSentiment(text: string): 'Positive' | 'Neutral' | 'Negative' {
  const lower = text.toLowerCase();
  const posWords = ['surge', 'rally', 'gain', 'profit', 'beat', 'upgrade', 'bullish', 'growth', 'high', 'jump', 'win', 'expand'];
  const negWords = ['fall', 'drop', 'slump', 'loss', 'miss', 'downgrade', 'bearish', 'decline', 'crash', 'warning', 'penalty', 'cut'];
  let score = 0;
  for (const w of posWords) if (lower.includes(w)) score++;
  for (const w of negWords) if (lower.includes(w)) score--;
  if (score > 0) return 'Positive';
  if (score < 0) return 'Negative';
  return 'Neutral';
}

export async function fetchRssIndianMarketNews(queryTopic: string): Promise<{
  items: VerifiedNewsItem[];
  citations: CitationItem[];
}> {
  const settled = await Promise.allSettled(
    RSS_FEEDS.map(async (feed) => {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'Mozilla/5.0 ERIK-Stock-Intelligence/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return [] as VerifiedNewsItem[];
      const xml = await res.text();
      const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
      return itemBlocks.slice(0, 12).map((blk) => {
        const headline = extractTag(blk, 'title');
        const summary = extractTag(blk, 'description') || headline;
        const url = extractTag(blk, 'link');
        const pubDate = extractTag(blk, 'pubDate') || new Date().toUTCString();
        return {
          headline,
          summary: summary.slice(0, 280),
          sentiment: classifyHeadlineSentiment(`${headline} ${summary}`),
          impactHorizon: 'Short-to-Medium Term',
          sourceName: feed.sourceName,
          url,
          publishedDate: pubDate,
        } satisfies VerifiedNewsItem;
      });
    }),
  );

  const allItems = settled
    .filter((r): r is PromiseFulfilledResult<VerifiedNewsItem[]> => r.status === 'fulfilled')
    .flatMap((r) => r.value)
    .filter((item) => item.headline && item.url);

  const tokens = queryTopic
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 2 && !['nse', 'bse', 'announcements', 'indian', 'equities', 'stock', 'market'].includes(t));

  const matched =
    tokens.length > 0
      ? allItems.filter((item) => {
          const hay = `${item.headline} ${item.summary}`.toLowerCase();
          return tokens.some((t) => hay.includes(t));
        })
      : allItems;

  const finalItems = (matched.length > 0 ? matched : allItems).slice(0, 10);
  const citations: CitationItem[] = finalItems.map((i) => ({
    title: i.headline,
    url: i.url,
    source: i.sourceName,
    publishedAt: i.publishedDate,
  }));

  return { items: finalItems, citations };
}
