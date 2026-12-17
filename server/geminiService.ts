import { GoogleGenAI } from '@google/genai';
import type {
  CitationItem,
  FiiDiiSummary,
  FundamentalMetrics,
  HorizonResearchReport,
  QuoteSnapshot,
  TechnicalSummary,
  VerifiedNewsItem,
} from '../src/shared/types.ts';
import { fetchRssIndianMarketNews } from './newsFeed.ts';

export class GeminiServiceError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

function formatGeminiError(err: unknown): GeminiServiceError {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const obj = err as { status?: number; statusCode?: number; code?: number };
  const statusCode = obj?.status ?? obj?.statusCode ?? obj?.code;

  if (statusCode === 429 || rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
    return new GeminiServiceError(
      'Gemini API quota limit reached (429). Upgrade to a billing-enabled API key in Settings > Secrets or retry after the quota resets.',
      429,
    );
  }
  if (statusCode === 403 || rawMsg.includes('PERMISSION_DENIED')) {
    return new GeminiServiceError(
      'Gemini API permission denied (403). Please verify your API key in Settings > Secrets.',
      403,
    );
  }
  if (statusCode === 400 || rawMsg.includes('API_KEY_INVALID')) {
    return new GeminiServiceError(
      'Invalid Gemini API request or key (400). Please check your API key in Settings > Secrets.',
      400,
    );
  }
  return new GeminiServiceError(rawMsg.slice(0, 260), 502);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiServiceError('GEMINI_API_KEY is not configured in Settings > Secrets.', 400);
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function runWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const formatted = formatGeminiError(err);
    if (formatted.status >= 500) {
      await new Promise((r) => setTimeout(r, 900));
      try {
        return await fn();
      } catch (retryErr) {
        throw formatGeminiError(retryErr);
      }
    }
    throw formatted;
  }
}

function extractUrlCitations(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): CitationItem[] {
  const byUrl = new Map<string, CitationItem>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !byUrl.has(ann.url)) {
              let source = 'Verified Web Source';
              try {
                source = new URL(ann.url).hostname.replace(/^www\./, '');
              } catch {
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

export async function fetchVerifiedNews(queryTopic: string): Promise<{
  items: VerifiedNewsItem[];
  citations: CitationItem[];
  fetchedAt: string;
  groundingNote?: string;
}> {
  try {
    const ai = getGeminiClient();
    const prompt = `Search for the latest verified Indian stock market news, NSE/BSE corporate announcements, RBI or SEBI updates related to: "${queryTopic}".
Prioritize primary or credible financial outlets (nseindia.com, bseindia.com, sebi.gov.in, rbi.org.in, livemint.com, economictimes.indiatimes.com, business-standard.com, moneycontrol.com).
Return ONLY verified news items found in search results. Never fabricate dates, prices, or headlines.`;

    const interaction = await runWithRetry(() =>
      ai.interactions.create({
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
                  required: ['headline', 'summary', 'sentiment', 'impactHorizon', 'sourceName', 'url', 'publishedDate'],
                },
              },
            },
            required: ['items'],
          },
        },
      }),
    );

    const citations = extractUrlCitations(interaction as never);
    const raw = interaction.output_text?.trim() || '{"items":[]}';
    const parsed = JSON.parse(raw) as { items?: VerifiedNewsItem[] };

    return {
      items: (parsed.items ?? []).slice(0, 8),
      citations,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    const formatted = err instanceof GeminiServiceError ? err : formatGeminiError(err);
    // Fallback strictly to live verified Indian financial RSS feeds (never fabricated items)
    const rss = await fetchRssIndianMarketNews(queryTopic);
    if (rss.items.length > 0) {
      return {
        items: rss.items,
        citations: rss.citations,
        fetchedAt: new Date().toISOString(),
        groundingNote: `Showing live verified financial RSS headlines. Gemini AI Search grounding notice: ${formatted.message}`,
      };
    }
    throw formatted;
  }
}

export async function fetchFiiDiiActivity(): Promise<FiiDiiSummary> {
  const ai = getGeminiClient();
  const prompt = `Find the most recent NSE/NSDL FII (Foreign Institutional Investors) and DII (Domestic Institutional Investors) cash market provisional net buy/sell figures in INR Crore for Indian equities, along with key institutional sector flow drivers from credible sources (NSE, NSDL, SEBI, Moneycontrol, Business Standard, Economic Times). Never invent numbers—if exact latest crore figures are unavailable in search results, state "Verify on NSE provisional report".`;

  const interaction = await runWithRetry(() =>
    ai.interactions.create({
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
    }),
  );

  const citations = extractUrlCitations(interaction as never);
  const raw = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(raw) as Omit<FiiDiiSummary, 'citations' | 'fetchedAt'>;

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

export async function generateGroundedResearchAssistant(params: {
  question: string;
  quote: QuoteSnapshot;
  technicals: TechnicalSummary;
  fundamentals: FundamentalMetrics;
  horizonReport: HorizonResearchReport;
}): Promise<{
  answer: string;
  keyRisks: string[];
  catalysts: string[];
  citations: CitationItem[];
  generatedAt: string;
}> {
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
1. NEVER invent stock prices, targets, stop-losses, financial ratios, or news events. Use ONLY the verified quantitative metrics provided in VERIFIED_DATA and facts returned by Google Search grounding.
2. Distinguish clearly between the uncalibrated composite Research Score (${horizonReport.researchScore}/100) and calibrated probabilities. Never promise guaranteed profits.
3. If gateStatus is ${horizonReport.gateStatus} and not APPROVED, emphasize that the signal is REJECTED by compliance gates and no trade should be taken.
4. Highlight both supporting catalysts and contradictory risks objectively.`;

  const userPrompt = `VERIFIED_DATA:\n${JSON.stringify(verifiedContext, null, 2)}\n\nANALYST QUESTION:\n${question}\n\nSearch for the latest verified NSE/BSE announcements, quarterly filings, or sector developments for ${quote.companyName} (${quote.ticker}) and respond strictly in JSON.`;

  const interaction = await runWithRetry(() =>
    ai.interactions.create({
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
    }),
  );

  const citations = extractUrlCitations(interaction as never);
  const raw = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(raw) as {
    answer?: string;
    catalysts?: string[];
    keyRisks?: string[];
  };

  return {
    answer: parsed.answer || 'Research synthesis completed.',
    catalysts: parsed.catalysts ?? [],
    keyRisks: parsed.keyRisks ?? [],
    citations,
    generatedAt: new Date().toISOString(),
  };
}
