import { NSE_BSE_UNIVERSE, normalizeIndianSymbol } from '../src/shared/universe.js';
const NSE_EQUITY_CSV_URL = 'https://archives.nseindia.com/content/equities/EQUITY_L.csv';
const BSE_EQUITY_API_URL = 'https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active';
const FEED_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/csv,application/json,text/plain,*/*',
};
const BSE_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json,text/plain,*/*',
    Referer: 'https://www.bseindia.com/',
    Origin: 'https://www.bseindia.com',
};
const curatedBySymbol = new Map(NSE_BSE_UNIVERSE.map((item) => [item.symbol, item]));
let catalogItems = [...NSE_BSE_UNIVERSE];
let bseCodeToSymbol = new Map();
let lastNseSyncMs = 0;
let lastBseSyncMs = 0;
let lastAttemptMs = 0;
let syncPromise = null;
const yahooSearchCache = new Map();
export function splitCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            }
            else {
                inQuotes = !inQuotes;
            }
        }
        else if (ch === ',' && !inQuotes) {
            result.push(current.trim());
            current = '';
        }
        else {
            current += ch;
        }
    }
    result.push(current.trim());
    return result;
}
export function parseNseEquityCsv(csvText) {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2)
        return [];
    const headerCols = splitCsvLine(lines[0]).map((h) => h.trim().toUpperCase());
    const symIdx = headerCols.findIndex((h) => h === 'SYMBOL');
    const nameIdx = headerCols.findIndex((h) => h.includes('NAME OF COMPANY'));
    const seriesIdx = headerCols.findIndex((h) => h === 'SERIES');
    const isinIdx = headerCols.findIndex((h) => h.includes('ISIN'));
    if (symIdx === -1)
        return [];
    const items = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = splitCsvLine(lines[i]);
        const ticker = (cols[symIdx] ?? '').trim().toUpperCase();
        if (!ticker || !/^[A-Z0-9&\-]{1,24}$/.test(ticker))
            continue;
        const symbol = `${ticker}.NS`;
        const curated = curatedBySymbol.get(symbol);
        const series = seriesIdx >= 0 ? (cols[seriesIdx] ?? '').trim().toUpperCase() : 'EQ';
        const companyName = (nameIdx >= 0 ? cols[nameIdx] : '')?.trim() || curated?.companyName || ticker;
        const isin = (isinIdx >= 0 ? cols[isinIdx] : '')?.trim() || curated?.isin || 'NSE Listed';
        items.push({
            symbol,
            ticker,
            exchange: 'NSE',
            isin,
            companyName,
            sector: curated?.sector ?? 'NSE Listed Equity',
            industry: curated?.industry ?? (series ? `Series ${series}` : 'NSE Equity'),
        });
    }
    return items;
}
export function parseBseEquityList(rawJson) {
    if (!Array.isArray(rawJson))
        return [];
    const items = [];
    for (const entry of rawJson) {
        if (!entry || typeof entry !== 'object')
            continue;
        const rec = entry;
        const status = String(rec.Status ?? 'Active').trim().toLowerCase();
        if (status && status !== 'active')
            continue;
        const scripId = String(rec.scrip_id ?? '').trim().toUpperCase();
        const scripCode = String(rec.SCRIP_CD ?? '').trim();
        const companyName = String(rec.Scrip_Name ?? rec.Issuer_Name ?? scripId).trim();
        const isin = String(rec.ISIN_NUMBER ?? 'BSE Listed').trim();
        const group = String(rec.GROUP ?? '').trim();
        const industryRaw = rec.INDUSTRY ? String(rec.INDUSTRY).trim() : '';
        if (!scripId || !/^[A-Z0-9&\-]{1,24}$/.test(scripId))
            continue;
        const symbol = `${scripId}.BO`;
        const curated = curatedBySymbol.get(symbol);
        items.push({
            symbol,
            ticker: scripId,
            exchange: 'BSE',
            isin: isin || curated?.isin || 'BSE Listed',
            companyName: companyName || curated?.companyName || scripId,
            sector: curated?.sector ?? (industryRaw || 'BSE Listed Equity'),
            industry: curated?.industry ?? (group ? `BSE Group ${group}` : 'BSE Equity'),
            scripCode: scripCode || undefined,
        });
    }
    return items;
}
export async function ensureUniverseLoaded() {
    const now = Date.now();
    const twelveHours = 12 * 60 * 60 * 1000;
    const nseFresh = lastNseSyncMs > 0 && now - lastNseSyncMs < twelveHours;
    const bseFresh = lastBseSyncMs > 0 && now - lastBseSyncMs < twelveHours;
    if (nseFresh && bseFresh)
        return;
    if (now - lastAttemptMs < 30_000 && catalogItems.length > NSE_BSE_UNIVERSE.length)
        return;
    if (syncPromise)
        return syncPromise;
    lastAttemptMs = now;
    syncPromise = (async () => {
        try {
            const [nseRes, bseRes] = await Promise.allSettled([
                nseFresh
                    ? Promise.resolve(null)
                    : fetch(NSE_EQUITY_CSV_URL, { headers: FEED_HEADERS, signal: AbortSignal.timeout(20_000) }),
                bseFresh
                    ? Promise.resolve(null)
                    : fetch(BSE_EQUITY_API_URL, { headers: BSE_HEADERS, signal: AbortSignal.timeout(20_000) }),
            ]);
            const merged = new Map();
            // Preserve previously loaded items so incremental exchange retry never drops already-indexed data
            for (const existing of catalogItems) {
                merged.set(existing.symbol, existing);
            }
            for (const c of NSE_BSE_UNIVERSE) {
                if (!merged.has(c.symbol))
                    merged.set(c.symbol, c);
            }
            if (nseRes.status === 'fulfilled' && nseRes.value && nseRes.value.ok) {
                const csv = await nseRes.value.text();
                const parsedNse = parseNseEquityCsv(csv);
                if (parsedNse.length > 500) {
                    for (const item of parsedNse) {
                        merged.set(item.symbol, item);
                    }
                    lastNseSyncMs = Date.now();
                }
            }
            const nextBseCodeMap = new Map(bseCodeToSymbol);
            if (bseRes.status === 'fulfilled' && bseRes.value && bseRes.value.ok) {
                const json = await bseRes.value.json().catch(() => null);
                const parsedBse = parseBseEquityList(json);
                if (parsedBse.length > 500) {
                    for (const item of parsedBse) {
                        if (!merged.has(item.symbol)) {
                            merged.set(item.symbol, item);
                        }
                        else {
                            const existing = merged.get(item.symbol);
                            if (!existing.scripCode && item.scripCode) {
                                merged.set(item.symbol, { ...existing, scripCode: item.scripCode });
                            }
                        }
                        if (item.scripCode) {
                            nextBseCodeMap.set(item.scripCode, item.symbol);
                        }
                    }
                    lastBseSyncMs = Date.now();
                }
            }
            catalogItems = Array.from(merged.values());
            bseCodeToSymbol = nextBseCodeMap;
        }
        catch (err) {
            console.warn('Universe sync notice:', err instanceof Error ? err.message : err);
        }
        finally {
            syncPromise = null;
        }
    })();
    return syncPromise;
}
export function rankUniverseSearch(items, rawQuery, exchangeFilter = 'ALL', limitCount = 30) {
    const q = rawQuery.trim().toUpperCase();
    if (!q) {
        const filtered = exchangeFilter === 'ALL' ? items : items.filter((it) => it.exchange === exchangeFilter);
        return filtered.slice(0, limitCount);
    }
    const scored = [];
    for (const item of items) {
        if (exchangeFilter !== 'ALL' && item.exchange !== exchangeFilter)
            continue;
        const ticker = item.ticker.toUpperCase();
        const symbol = item.symbol.toUpperCase();
        const name = item.companyName.toUpperCase();
        const isin = item.isin.toUpperCase();
        const scripCode = item.scripCode?.toUpperCase() ?? '';
        const sector = item.sector.toUpperCase();
        let rank = 999;
        if (ticker === q || symbol === q || (scripCode && scripCode === q)) {
            rank = item.exchange === 'NSE' ? 0 : 1;
        }
        else if (ticker.startsWith(q) || (scripCode && scripCode.startsWith(q))) {
            rank = item.exchange === 'NSE' ? 2 : 3;
        }
        else if (isin === q || name.startsWith(q)) {
            rank = item.exchange === 'NSE' ? 4 : 5;
        }
        else if (ticker.includes(q) || name.includes(q) || isin.includes(q) || sector.includes(q)) {
            rank = item.exchange === 'NSE' ? 6 : 7;
        }
        if (rank < 999) {
            scored.push({ item, rank });
        }
    }
    scored.sort((a, b) => a.rank - b.rank || a.item.ticker.localeCompare(b.item.ticker));
    return scored.slice(0, limitCount).map((s) => s.item);
}
async function fetchYahooIndiaSearch(query) {
    const clean = query.trim().toUpperCase();
    if (clean.length < 2)
        return [];
    const cached = yahooSearchCache.get(clean);
    if (cached && Date.now() < cached.expiresAt)
        return cached.items;
    try {
        const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query.trim())}&quotesCount=20&newsCount=0&region=IN&lang=en-IN`;
        const res = await fetch(url, { headers: FEED_HEADERS, signal: AbortSignal.timeout(6000) });
        if (!res.ok)
            return [];
        const json = (await res.json());
        const hits = [];
        for (const q of json.quotes ?? []) {
            const sym = (q.symbol ?? '').trim().toUpperCase();
            if (!sym.endsWith('.NS') && !sym.endsWith('.BO'))
                continue;
            const exchange = sym.endsWith('.BO') ? 'BSE' : 'NSE';
            const ticker = sym.replace(/\.(NS|BO)$/i, '');
            hits.push({
                symbol: sym,
                ticker,
                exchange,
                isin: 'Exchange Verified',
                companyName: (q.longname ?? q.shortname ?? ticker).trim(),
                sector: q.sector?.trim() || (exchange === 'NSE' ? 'NSE Listed Equity' : 'BSE Listed Equity'),
                industry: q.industry?.trim() || 'Indian Equity',
            });
        }
        yahooSearchCache.set(clean, { items: hits, expiresAt: Date.now() + 5 * 60 * 1000 });
        return hits;
    }
    catch {
        return [];
    }
}
export async function searchAllIndianEquities(query, exchangeFilter = 'ALL', limitCount = 30) {
    await ensureUniverseLoaded();
    const localMatches = rankUniverseSearch(catalogItems, query, exchangeFilter, limitCount);
    if (query.trim().length >= 2 && localMatches.length < limitCount) {
        const yahooMatches = await fetchYahooIndiaSearch(query);
        const seen = new Set(localMatches.map((m) => m.symbol));
        for (const y of yahooMatches) {
            if (exchangeFilter !== 'ALL' && y.exchange !== exchangeFilter)
                continue;
            if (!seen.has(y.symbol)) {
                localMatches.push(y);
                seen.add(y.symbol);
                if (localMatches.length >= limitCount)
                    break;
            }
        }
    }
    return {
        items: localMatches,
        totalIndexed: catalogItems.length,
    };
}
export async function resolveSymbolInput(rawInput, preferredExchange = 'NSE') {
    await ensureUniverseLoaded();
    const trimmed = rawInput.trim().toUpperCase();
    const plainDigits = trimmed.replace(/^BSE:/, '').replace(/\.BO$/i, '');
    if (/^\d{5,7}$/.test(plainDigits) && bseCodeToSymbol.has(plainDigits)) {
        return bseCodeToSymbol.get(plainDigits);
    }
    return normalizeIndianSymbol(trimmed, preferredExchange);
}
export async function getCatalogItem(symbol) {
    await ensureUniverseLoaded();
    return catalogItems.find((c) => c.symbol === symbol);
}
export async function getScreenerCandidates(params) {
    await ensureUniverseLoaded();
    const ex = params.exchange === 'NSE' || params.exchange === 'BSE' ? params.exchange : 'ALL';
    const sector = (params.sector ?? 'ALL').trim();
    const query = (params.query ?? '').trim();
    const cap = Math.min(25, Math.max(5, params.limitCount ?? 20));
    let pool = catalogItems;
    if (ex !== 'ALL') {
        pool = pool.filter((s) => s.exchange === ex);
    }
    if (sector !== 'ALL') {
        const secUpper = sector.toUpperCase();
        pool = pool.filter((s) => s.sector.toUpperCase().includes(secUpper));
    }
    if (query.length > 0) {
        return {
            candidates: rankUniverseSearch(pool, query, ex, cap),
            totalIndexed: catalogItems.length,
        };
    }
    return {
        candidates: pool.slice(0, cap),
        totalIndexed: catalogItems.length,
    };
}
export async function getHorizonScanCandidates(params) {
    await ensureUniverseLoaded();
    const ex = params.exchange === 'NSE' || params.exchange === 'BSE' ? params.exchange : 'ALL';
    const sector = (params.sector ?? 'ALL').trim();
    const query = (params.query ?? '').trim();
    const offset = Math.max(0, Math.floor(params.offset ?? 0));
    const limit = Math.min(25, Math.max(5, Math.floor(params.limit ?? 20)));
    let pool = catalogItems;
    if (ex !== 'ALL') {
        pool = pool.filter((s) => s.exchange === ex);
    }
    if (sector !== 'ALL') {
        const secUpper = sector.toUpperCase();
        pool = pool.filter((s) => s.sector.toUpperCase().includes(secUpper) || s.industry.toUpperCase().includes(secUpper));
    }
    let ranked;
    if (query.length > 0) {
        ranked = rankUniverseSearch(pool, query, ex, pool.length);
        if (ranked.length < limit && offset === 0) {
            const yahooMatches = await fetchYahooIndiaSearch(query);
            const seen = new Set(ranked.map((r) => r.symbol));
            for (const y of yahooMatches) {
                if (ex !== 'ALL' && y.exchange !== ex)
                    continue;
                if (!seen.has(y.symbol)) {
                    ranked.push(y);
                    seen.add(y.symbol);
                }
            }
        }
    }
    else {
        // Prioritize liquid curated market leaders first, then sweep all remaining NSE/BSE listed equities
        const curatedSymbols = new Set(NSE_BSE_UNIVERSE.map((c) => c.symbol));
        const leaders = [];
        const rest = [];
        for (const item of pool) {
            if (curatedSymbols.has(item.symbol))
                leaders.push(item);
            else
                rest.push(item);
        }
        ranked = [...leaders, ...rest];
    }
    const matchedUniverseCount = ranked.length;
    const candidates = ranked.slice(offset, offset + limit);
    const nextOffset = offset + candidates.length < matchedUniverseCount ? offset + candidates.length : null;
    return {
        candidates,
        matchedUniverseCount,
        totalIndexed: catalogItems.length,
        offset,
        nextOffset,
    };
}
export function getUniverseStats() {
    let nseCount = 0;
    let bseCount = 0;
    for (const it of catalogItems) {
        if (it.exchange === 'NSE')
            nseCount++;
        else
            bseCount++;
    }
    return { totalIndexed: catalogItems.length, nseCount, bseCount };
}
