import { GoogleGenAI } from '@google/genai';
import { fetchOfficialNseFiiDii, fetchRssIndianMarketNews } from './newsFeed.js';
export class GeminiServiceError extends Error {
    status;
    constructor(message, status = 502) {
        super(message);
        this.status = status;
    }
}
// Track brief cooldown when Google Search grounding returns 429/timeout so subsequent calls stay snappy
let searchGroundingCooldownUntil = 0;
function formatGeminiError(err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const obj = err;
    const statusCode = obj?.status ?? obj?.statusCode ?? obj?.code;
    if (statusCode === 429 || rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
        return new GeminiServiceError('Gemini API quota limit reached (429). Upgrade to a billing-enabled API key in Settings > Secrets or retry after the quota resets.', 429);
    }
    if (statusCode === 403 || rawMsg.includes('PERMISSION_DENIED')) {
        return new GeminiServiceError('Gemini API permission denied (403). Please verify your API key in Settings > Secrets.', 403);
    }
    if (statusCode === 400 || rawMsg.includes('API_KEY_INVALID')) {
        return new GeminiServiceError('Invalid Gemini API request or key (400). Please check your API key in Settings > Secrets.', 400);
    }
    return new GeminiServiceError(rawMsg.slice(0, 260), 502);
}
function getGeminiClient() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new GeminiServiceError('GEMINI_API_KEY is not configured in Settings > Secrets.', 400);
    }
    return new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 9000 },
    });
}
async function withTimeout(promise, ms) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    reject(new GeminiServiceError('Gemini Search grounding timed out or hit rate limit.', 429));
                }, ms);
            }),
        ]);
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
}
async function runWithRetry(fn) {
    try {
        return await fn();
    }
    catch (err) {
        const formatted = formatGeminiError(err);
        if (formatted.status >= 500) {
            await new Promise((r) => setTimeout(r, 700));
            try {
                return await fn();
            }
            catch (retryErr) {
                throw formatGeminiError(retryErr);
            }
        }
        throw formatted;
    }
}
function isSearchGroundingCoolingDown() {
    return Date.now() < searchGroundingCooldownUntil;
}
function markSearchGroundingCooldown(err) {
    const formatted = err instanceof GeminiServiceError ? err : formatGeminiError(err);
    if (formatted.status === 429 || formatted.status >= 500) {
        searchGroundingCooldownUntil = Date.now() + 3 * 60_000;
    }
}
function extractUrlCitations(interaction) {
    const byUrl = new Map();
    for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
                if (block.type === 'text') {
                    for (const ann of block.annotations ?? []) {
                        if (ann.type === 'url_citation' && ann.url && !byUrl.has(ann.url)) {
                            let source = 'Verified Web Source';
                            try {
                                source = new URL(ann.url).hostname.replace(/^www\./, '');
                            }
                            catch {
                                // fallback
                            }
                            byUrl.set(ann.url, {
                                title: ann.title || source,
                                url: ann.url,
                                source,
                            });
                        }
                    }
                }
            }
        }
    }
    return Array.from(byUrl.values());
}
async function synthesizeNewsSentimentWithLite(queryTopic, rssItems) {
    if (rssItems.length === 0 || !process.env.GEMINI_API_KEY) {
        return { items: rssItems, aiEnhanced: false };
    }
    try {
        const ai = getGeminiClient();
        const compactInput = rssItems.map((it, idx) => ({
            index: idx,
            headline: it.headline,
            sourceName: it.sourceName,
            publishedDate: it.publishedDate,
        }));
        const interaction = await withTimeout(ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: `Query topic: "${queryTopic}"\nArticles:\n${JSON.stringify(compactInput)}\n\nFor each article index, classify market sentiment for Indian equities ("Positive", "Neutral", or "Negative"), impactHorizon ("Intraday", "Short-Term", "Medium-Term", or "Long-Term"), and write a factual 1-sentence investor takeaway strictly from the headline and source without inventing any numbers.`,
            store: false,
            response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                    type: 'object',
                    properties: {
                        analyses: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    index: { type: 'integer' },
                                    sentiment: { type: 'string', enum: ['Positive', 'Neutral', 'Negative'] },
                                    impactHorizon: { type: 'string' },
                                    summary: { type: 'string' },
                                },
                                required: ['index', 'sentiment', 'impactHorizon', 'summary'],
                            },
                        },
                    },
                    required: ['analyses'],
                },
            },
        }), 7500);
        const parsed = JSON.parse(interaction.output_text?.trim() || '{"analyses":[]}');
        const byIndex = new Map((parsed.analyses ?? []).map((a) => [a.index, a]));
        const enriched = rssItems.map((item, idx) => {
            const a = byIndex.get(idx);
            if (!a)
                return item;
            return {
                ...item,
                sentiment: a.sentiment || item.sentiment,
                impactHorizon: a.impactHorizon || item.impactHorizon,
                summary: a.summary?.trim() || item.summary,
            };
        });
        return { items: enriched, aiEnhanced: (parsed.analyses?.length ?? 0) > 0 };
    }
    catch {
        return { items: rssItems, aiEnhanced: false };
    }
}
export async function fetchVerifiedNews(queryTopic) {
    let groundingNotice = null;
    if (!isSearchGroundingCoolingDown() && process.env.GEMINI_API_KEY) {
        try {
            const ai = getGeminiClient();
            const prompt = `Search for the latest verified Indian stock market news, NSE/BSE corporate announcements, RBI or SEBI updates related to: "${queryTopic}".
Prioritize primary or credible financial outlets (nseindia.com, bseindia.com, sebi.gov.in, rbi.org.in, livemint.com, economictimes.indiatimes.com, business-standard.com, moneycontrol.com).
Return ONLY verified news items found in search results. Never fabricate dates, prices, or headlines.`;
            const interaction = await withTimeout(runWithRetry(() => ai.interactions.create({
                model: 'gemini-4-hydrogen',
                input: prompt,
                tools: [{ type: 'google_search' }],
                store: false,
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                        type: 'object',
                        properties: {
                            items: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        headline: { type: 'string' },
                                        summary: { type: 'string' },
                                        sentiment: { type: 'string', enum: ['Positive', 'Neutral', 'Negative'] },
                                        impactHorizon: { type: 'string' },
                                        sourceName: { type: 'string' },
                                        url: { type: 'string' },
                                        publishedDate: { type: 'string' },
                                    },
                                    required: [
                                        'headline',
                                        'summary',
                                        'sentiment',
                                        'impactHorizon',
                                        'sourceName',
                                        'url',
                                        'publishedDate',
                                    ],
                                },
                            },
                        },
                        required: ['items'],
                    },
                },
            })), 7500);
            const citations = extractUrlCitations(interaction);
            const raw = interaction.output_text?.trim() || '{"items":[]}';
            const parsed = JSON.parse(raw);
            if ((parsed.items?.length ?? 0) > 0) {
                return {
                    items: (parsed.items ?? []).slice(0, 8),
                    citations,
                    fetchedAt: new Date().toISOString(),
                };
            }
        }
        catch (err) {
            markSearchGroundingCooldown(err);
            groundingNotice = err instanceof GeminiServiceError ? err : formatGeminiError(err);
        }
    }
    // Verified live Indian financial publications + Google News India RSS + Gemini 3.5 Flash Lite sentiment synthesis
    const rss = await fetchRssIndianMarketNews(queryTopic);
    if (rss.items.length > 0) {
        const { items, aiEnhanced } = await synthesizeNewsSentimentWithLite(queryTopic, rss.items);
        const note = aiEnhanced
            ? 'Live Indian financial & Google News India headlines with Gemini 3.5 Flash Lite sentiment synthesis (Search grounding quota 429 — upgrade key in Settings > Secrets for direct Google Search synthesis).'
            : `Live Indian financial & Google News India headlines.${groundingNotice ? ` Search grounding notice: ${groundingNotice.message}` : ''}`;
        return {
            items,
            citations: rss.citations,
            fetchedAt: new Date().toISOString(),
            groundingNote: note,
        };
    }
    if (groundingNotice)
        throw groundingNotice;
    return {
        items: [],
        citations: [],
        fetchedAt: new Date().toISOString(),
        groundingNote: 'No live news headlines matched this query.',
    };
}
function formatCrFlow(flow) {
    if (!flow)
        return 'Verify on NSE provisional report';
    const sign = flow.netCr >= 0 ? '+' : '-';
    const absNet = Math.abs(flow.netCr).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const buy = flow.buyCr.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const sell = flow.sellCr.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    return `${sign}₹${absNet} Cr (Buy ₹${buy} Cr / Sell ₹${sell} Cr)`;
}
export async function fetchFiiDiiActivity() {
    if (!isSearchGroundingCoolingDown() && process.env.GEMINI_API_KEY) {
        try {
            const ai = getGeminiClient();
            const prompt = `Find the most recent NSE/NSDL FII (Foreign Institutional Investors) and DII (Domestic Institutional Investors) cash market provisional net buy/sell figures in INR Crore for Indian equities, along with key institutional sector flow drivers from credible sources (NSE, NSDL, SEBI, Moneycontrol, Business Standard, Economic Times). Never invent numbers—if exact latest crore figures are unavailable in search results, state "Verify on NSE provisional report".`;
            const interaction = await withTimeout(runWithRetry(() => ai.interactions.create({
                model: 'gemini-4-hydrogen',
                input: prompt,
                tools: [{ type: 'google_search' }],
                store: false,
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                        type: 'object',
                        properties: {
                            asOfDate: { type: 'string' },
                            fiiNetCashCr: { type: 'string' },
                            diiNetCashCr: { type: 'string' },
                            summary: { type: 'string' },
                            drivers: { type: 'array', items: { type: 'string' } },
                        },
                        required: ['asOfDate', 'fiiNetCashCr', 'diiNetCashCr', 'summary', 'drivers'],
                    },
                },
            })), 7500);
            const citations = extractUrlCitations(interaction);
            const raw = interaction.output_text?.trim() || '{}';
            const parsed = JSON.parse(raw);
            return {
                asOfDate: parsed.asOfDate || 'Latest NSE Session',
                fiiNetCashCr: parsed.fiiNetCashCr || 'Check cited NSE provisional report',
                diiNetCashCr: parsed.diiNetCashCr || 'Check cited NSE provisional report',
                summary: parsed.summary || 'Institutional flow synthesis grounded via web disclosures.',
                drivers: parsed.drivers ?? [],
                citations,
                fetchedAt: new Date().toISOString(),
            };
        }
        catch (err) {
            markSearchGroundingCooldown(err);
        }
    }
    // Fallback to official NSE provisional FII/DII JSON + live financial RSS + Gemini 3.5 Flash Lite synthesis
    const [nseData, news] = await Promise.all([
        fetchOfficialNseFiiDii(),
        fetchRssIndianMarketNews('FII DII NSE FPI cash market institutional flows India'),
    ]);
    if (!nseData && news.items.length === 0) {
        throw new GeminiServiceError('Unable to fetch NSE FII/DII disclosures while Gemini Search grounding quota is exhausted (429).', 429);
    }
    const asOfDate = nseData?.date ?? 'Latest NSE Session';
    const fiiNetCashCr = formatCrFlow(nseData?.fii ?? null);
    const diiNetCashCr = formatCrFlow(nseData?.dii ?? null);
    const citations = [
        {
            title: 'NSE India Official FII / DII Cash Market Report',
            url: 'https://www.nseindia.com/reports/fii-dii',
            source: 'nseindia.com',
            publishedAt: asOfDate,
        },
        ...news.citations.slice(0, 5),
    ];
    let summary = nseData
        ? `Official NSE provisional cash market activity (${asOfDate}): FII/FPI net ${fiiNetCashCr}; DII net ${diiNetCashCr}.`
        : 'Recent Indian institutional FII/DII flow coverage sourced from live financial publications.';
    let drivers = news.items.slice(0, 4).map((i) => `${i.sourceName}: ${i.headline}`);
    if (process.env.GEMINI_API_KEY) {
        try {
            const ai = getGeminiClient();
            const interaction = await withTimeout(ai.interactions.create({
                model: 'gemini-3.5-flash-lite',
                input: `Official NSE Provisional FII/DII Data (${asOfDate}):
FII/FPI: ${fiiNetCashCr}
DII: ${diiNetCashCr}

Recent verified market headlines:
${news.items.slice(0, 6).map((i) => `- ${i.headline} (${i.sourceName})`).join('\n')}

Synthesize a concise 2-sentence institutional flow summary and 3–4 bullet drivers grounded strictly in the exact NSE numbers and headlines above without inventing extra figures.`,
                store: false,
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                        type: 'object',
                        properties: {
                            summary: { type: 'string' },
                            drivers: { type: 'array', items: { type: 'string' } },
                        },
                        required: ['summary', 'drivers'],
                    },
                },
            }), 7500);
            const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
            if (parsed.summary?.trim())
                summary = parsed.summary.trim();
            if (parsed.drivers && parsed.drivers.length > 0)
                drivers = parsed.drivers;
        }
        catch {
            // Keep factual NSE summary & live RSS headline drivers
        }
    }
    return {
        asOfDate,
        fiiNetCashCr,
        diiNetCashCr,
        summary,
        drivers,
        citations,
        fetchedAt: new Date().toISOString(),
    };
}
export async function generateGroundedResearchAssistant(params) {
    const { question, quote, technicals, fundamentals, horizonReport } = params;
    const ai = getGeminiClient();
    const verifiedContext = {
        symbol: quote.symbol,
        companyName: quote.companyName,
        exchange: quote.exchange,
        sector: quote.sector,
        priceInr: quote.price,
        changePct: quote.changePct,
        dataTimestamp: quote.dataTimestamp,
        horizon: horizonReport.horizon,
        modelVersion: horizonReport.modelVersion,
        researchScore: horizonReport.researchScore,
        isCalibratedProbability: false,
        gateStatus: horizonReport.gateStatus,
        entryPrice: horizonReport.entryPrice,
        targetScenarios: horizonReport.targetScenarios,
        stopLoss: horizonReport.stopLoss,
        invalidationLevel: horizonReport.invalidationLevel,
        rewardToRisk: horizonReport.rewardToRisk,
        technicals: {
            rsi14: technicals.rsi14,
            sma20: technicals.sma20,
            sma50: technicals.sma50,
            sma200: technicals.sma200,
            adx14: technicals.adx14,
            vwap: technicals.vwap,
            supertrend: technicals.supertrend,
            atr14: technicals.atr14,
        },
        fundamentals: {
            trailingPE: fundamentals.trailingPE,
            priceToBook: fundamentals.priceToBook,
            roePct: fundamentals.roePct,
            rocePct: fundamentals.rocePct,
            debtToEquity: fundamentals.debtToEquity,
            operatingMarginPct: fundamentals.operatingMarginPct,
            piotroskiScore: `${fundamentals.piotroskiFScore.score}/${fundamentals.piotroskiFScore.maxEvaluated}`,
            grahamNumber: fundamentals.grahamNumber,
            missingFields: fundamentals.missingFields,
        },
    };
    const systemInstruction = `You are ERIK Stock Intelligence's senior Indian equity research analyst.
CRITICAL RULES:
1. NEVER invent stock prices, targets, stop-losses, financial ratios, or news events. Use ONLY the verified quantitative metrics provided in VERIFIED_DATA and facts returned in the verified news/search context.
2. Distinguish clearly between the uncalibrated composite Research Score (${horizonReport.researchScore}/100) and calibrated probabilities. Never promise guaranteed profits.
3. If gateStatus is ${horizonReport.gateStatus} and not APPROVED, emphasize that the signal is REJECTED by compliance gates and no trade should be taken.
4. Highlight both supporting catalysts and contradictory risks objectively.`;
    if (!isSearchGroundingCoolingDown()) {
        try {
            const userPrompt = `VERIFIED_DATA:\n${JSON.stringify(verifiedContext, null, 2)}\n\nANALYST QUESTION:\n${question}\n\nSearch for the latest verified NSE/BSE announcements, quarterly filings, or sector developments for ${quote.companyName} (${quote.ticker}) and respond strictly in JSON.`;
            const interaction = await withTimeout(runWithRetry(() => ai.interactions.create({
                model: 'gemini-4-hydrogen',
                system_instruction: systemInstruction,
                input: userPrompt,
                tools: [{ type: 'google_search' }],
                store: false,
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                        type: 'object',
                        properties: {
                            answer: { type: 'string' },
                            catalysts: { type: 'array', items: { type: 'string' } },
                            keyRisks: { type: 'array', items: { type: 'string' } },
                        },
                        required: ['answer', 'catalysts', 'keyRisks'],
                    },
                },
            })), 7500);
            const citations = extractUrlCitations(interaction);
            const raw = interaction.output_text?.trim() || '{}';
            const parsed = JSON.parse(raw);
            return {
                answer: parsed.answer || 'Research synthesis completed.',
                catalysts: parsed.catalysts ?? [],
                keyRisks: parsed.keyRisks ?? [],
                citations,
                generatedAt: new Date().toISOString(),
            };
        }
        catch (err) {
            markSearchGroundingCooldown(err);
        }
    }
    // Fallback: ground Gemini 3.5 Flash Lite strictly in live RSS news for the company + server-verified quant bundle
    const liveNews = await fetchRssIndianMarketNews(`${quote.ticker} ${quote.companyName} NSE BSE`);
    const fallbackPrompt = `VERIFIED_DATA:\n${JSON.stringify(verifiedContext, null, 2)}\n\nVERIFIED_RECENT_HEADLINES:\n${liveNews.items.slice(0, 6).map((n) => `- [${n.publishedDate}] ${n.headline} (${n.sourceName})`).join('\n') || 'None available.'}\n\nANALYST QUESTION:\n${question}\n\nRespond strictly in JSON based ONLY on VERIFIED_DATA and VERIFIED_RECENT_HEADLINES.`;
    const liteInteraction = await withTimeout(runWithRetry(() => ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: systemInstruction,
        input: fallbackPrompt,
        store: false,
        response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
                type: 'object',
                properties: {
                    answer: { type: 'string' },
                    catalysts: { type: 'array', items: { type: 'string' } },
                    keyRisks: { type: 'array', items: { type: 'string' } },
                },
                required: ['answer', 'catalysts', 'keyRisks'],
            },
        },
    })), 9000);
    const raw = liteInteraction.output_text?.trim() || '{}';
    const parsed = JSON.parse(raw);
    return {
        answer: parsed.answer || 'Research synthesis completed.',
        catalysts: parsed.catalysts ?? [],
        keyRisks: parsed.keyRisks ?? [],
        citations: [
            {
                title: `${quote.ticker} Market Data & Quote`,
                url: quote.sourceUrl,
                source: quote.sourceName,
                publishedAt: quote.dataTimestamp,
            },
            ...liveNews.citations.slice(0, 5),
        ],
        generatedAt: new Date().toISOString(),
    };
}
