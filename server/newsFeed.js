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
function decodeHtmlEntities(raw) {
    return raw
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&#x27;|&apos;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/&rsquo;|&lsquo;/gi, "'")
        .replace(/&ldquo;|&rdquo;/gi, '"')
        .replace(/&ndash;/gi, '–')
        .replace(/&mdash;/gi, '—');
}
function stripCdataAndHtml(raw) {
    const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    const decoded = decodeHtmlEntities(decodeHtmlEntities(unwrapped));
    return decoded
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function extractTag(block, tag) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    return m ? stripCdataAndHtml(m[1]) : '';
}
export function classifyHeadlineSentiment(text) {
    const lower = text.toLowerCase();
    const posWords = [
        'surge',
        'rally',
        'gain',
        'profit',
        'beat',
        'upgrade',
        'bullish',
        'growth',
        'high',
        'jump',
        'win',
        'expand',
        'dividend',
        'order',
        'outperform',
        'buy',
        'approve',
    ];
    const negWords = [
        'fall',
        'drop',
        'slump',
        'loss',
        'miss',
        'downgrade',
        'bearish',
        'decline',
        'crash',
        'warning',
        'penalty',
        'cut',
        'probe',
        'fine',
        'plunge',
        'sell',
    ];
    let score = 0;
    for (const w of posWords)
        if (lower.includes(w))
            score++;
    for (const w of negWords)
        if (lower.includes(w))
            score--;
    if (score > 0)
        return 'Positive';
    if (score < 0)
        return 'Negative';
    return 'Neutral';
}
export function parseRssXmlToItems(xml, fallbackSource, maxItems = 15) {
    const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
    const parsed = [];
    for (const blk of itemBlocks.slice(0, maxItems)) {
        const rawSource = extractTag(blk, 'source');
        const sourceName = rawSource || fallbackSource;
        let headline = extractTag(blk, 'title');
        if (rawSource && headline.endsWith(` - ${rawSource}`)) {
            headline = headline.slice(0, -(` - ${rawSource}`).length).trim();
        }
        const url = extractTag(blk, 'link');
        const pubDate = extractTag(blk, 'pubDate') || new Date().toUTCString();
        let summary = extractTag(blk, 'description');
        const normTitle = headline.toLowerCase().replace(/[^a-z0-9]/g, '');
        const normSummary = summary.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!summary || (normTitle && normSummary.startsWith(normTitle))) {
            const ts = Date.parse(pubDate);
            const formattedDate = Number.isFinite(ts)
                ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                : pubDate;
            summary = `Reported by ${sourceName} (${formattedDate}). Open source link for complete filing and market details.`;
        }
        if (headline && url) {
            parsed.push({
                headline,
                summary: summary.slice(0, 320),
                sentiment: classifyHeadlineSentiment(`${headline} ${summary}`),
                impactHorizon: 'Short-to-Medium Term',
                sourceName,
                url,
                publishedDate: pubDate,
            });
        }
    }
    return parsed;
}
export async function fetchRssIndianMarketNews(queryTopic) {
    const cleanTopic = queryTopic.trim() || 'NSE BSE SEBI RBI Indian stock market';
    const googleNewsUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${cleanTopic} India`)}&hl=en-IN&gl=IN&ceid=IN:en`;
    const feedRequests = [
        { sourceName: 'Google News India', url: googleNewsUrl, limit: 18 },
        ...RSS_FEEDS.map((f) => ({ ...f, limit: 12 })),
    ];
    const settled = await Promise.allSettled(feedRequests.map(async (feed) => {
        const res = await fetch(feed.url, {
            headers: { 'User-Agent': 'Mozilla/5.0 ERIK-Stock-Intelligence/1.0' },
            signal: AbortSignal.timeout(6500),
        });
        if (!res.ok)
            return [];
        const xml = await res.text();
        return parseRssXmlToItems(xml, feed.sourceName, feed.limit);
    }));
    const allItems = settled
        .filter((r) => r.status === 'fulfilled')
        .flatMap((r) => r.value);
    const tokens = cleanTopic
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ''))
        .filter((t) => t.length >= 2 &&
        !['nse', 'bse', 'announcements', 'indian', 'equities', 'stock', 'market', 'news', 'latest'].includes(t));
    // Deduplicate similar headlines while preserving earliest/richest match
    const seenHeadlines = new Set();
    const deduped = [];
    for (const item of allItems) {
        const key = item.headline.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
        if (!key || seenHeadlines.has(key))
            continue;
        seenHeadlines.add(key);
        deduped.push(item);
    }
    const scored = deduped.map((item) => {
        const hay = `${item.headline} ${item.summary} ${item.sourceName}`.toLowerCase();
        let tokenHits = 0;
        for (const t of tokens) {
            if (hay.includes(t))
                tokenHits++;
        }
        const ts = Date.parse(item.publishedDate);
        return {
            item,
            tokenHits,
            ts: Number.isFinite(ts) ? ts : 0,
        };
    });
    const matchingOnly = tokens.length > 0 ? scored.filter((s) => s.tokenHits > 0) : scored;
    const pool = matchingOnly.length > 0 ? matchingOnly : scored;
    pool.sort((a, b) => {
        if (b.tokenHits !== a.tokenHits)
            return b.tokenHits - a.tokenHits;
        return b.ts - a.ts;
    });
    const finalItems = pool.slice(0, 10).map((p) => p.item);
    const citations = finalItems.slice(0, 8).map((i) => ({
        title: `${i.sourceName}: ${i.headline.slice(0, 72)}`,
        url: i.url,
        source: i.sourceName,
        publishedAt: i.publishedDate,
    }));
    return { items: finalItems, citations };
}
export async function fetchOfficialNseFiiDii() {
    try {
        const res = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Accept: 'application/json',
                Referer: 'https://www.nseindia.com/reports/fii-dii',
            },
            signal: AbortSignal.timeout(5500),
        });
        if (!res.ok)
            return null;
        const rows = (await res.json());
        if (!Array.isArray(rows) || rows.length === 0)
            return null;
        let fii = null;
        let dii = null;
        let date = '';
        for (const r of rows) {
            const cat = (r.category ?? '').toUpperCase();
            if (!date && r.date)
                date = r.date;
            const buyCr = Number(String(r.buyValue ?? '').replace(/,/g, ''));
            const sellCr = Number(String(r.sellValue ?? '').replace(/,/g, ''));
            const netCr = Number(String(r.netValue ?? '').replace(/,/g, ''));
            if (!Number.isFinite(netCr))
                continue;
            const entry = {
                buyCr: Number.isFinite(buyCr) ? buyCr : 0,
                sellCr: Number.isFinite(sellCr) ? sellCr : 0,
                netCr,
            };
            if (cat.includes('FII') || cat.includes('FPI'))
                fii = entry;
            else if (cat.includes('DII'))
                dii = entry;
        }
        if (!fii && !dii)
            return null;
        return { date: date || 'Latest NSE Session', fii, dii };
    }
    catch {
        return null;
    }
}
