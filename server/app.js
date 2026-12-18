import 'dotenv/config';
import express from 'express';
import { requireAdmin, requireAuth } from './authMiddleware.js';
import { GeminiServiceError, fetchFiiDiiActivity, fetchVerifiedNews, generateGroundedResearchAssistant, } from './geminiService.js';
import { AngelServiceError, disconnectAngelSession, getAngelStatus, getAngelStatusAsync, loginAngelWithTotp, refreshAngelScripMaster, renewAngelSession, } from './angelOne.js';
import { clearAllServerCaches, getAdminDiagnostics, getEffectiveScoringModels, getScoringModelForHorizon, isAllowedAdminOrigin, resetCustomScoringModels, saveCustomScoringModel, } from './adminService.js';
import { fetchChartCandles, fetchFullStockBundle, fetchLiveQuoteSnapshot, fetchMarketOverview, fetchMultiTimeframeChart, } from './marketData.js';
import { ensureUniverseLoaded, getHorizonScanCandidates, getScreenerCandidates, resolveSymbolInput, searchAllIndianEquities, } from './universeRegistry.js';
import { runWalkForwardBacktest } from '../src/quant/backtester.js';
import { calculateRiskAndPositionSize } from '../src/quant/risk.js';
import { buildHorizonScanRow, filterHorizonScanRows, scoreStockHorizon, } from '../src/quant/scoring.js';
import { isValidSymbolFormat } from '../src/shared/universe.js';
import { analyzeSingleBtstStock, fetchBtstMarketSentiment, generateBtstAiExplanation, runBtstUniverseScan, } from './btstService.js';
import { analyzeSingleIntradayStock, fetchIntradayMarketOverview, generateIntradayAiExplanation, runIntradayUniverseScan, } from './intradayService.js';
import { evaluateBtstExitSignals } from '../src/quant/btstEngine.js';
import { calculateBtstGapStressSizing } from '../src/quant/btstRisk.js';
import { runBtstHistoricalBacktest } from '../src/quant/btstBacktester.js';
import { evaluateIntradayExitSignals } from '../src/quant/intradayRisk.js';
import { calculateIntradayCapitalRisk } from '../src/quant/intradayRisk.js';
import { runIntradayBacktest } from '../src/quant/intradayBacktester.js';
import { analyzeSingleSwingStock, fetchSwingBacktestCandles, fetchSwingMarketContext, generateSwingAiExplanation, runSwingUniverseScan, } from './swingService.js';
import { calculateSwingPositionRisk, evaluateSwingExitSignals, runSwingHistoricalBacktest, } from '../src/quant/swingRiskAndBacktest.js';
const app = express();
app.use(express.json({ limit: '1mb' }));
// Explicit origin allowlist for standalone admin.html deployments (no wildcard CORS)
app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedAdminOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    next();
});
// --- Public Health & API Docs ---
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});
app.get('/api/docs', (_req, res) => {
    res.json({
        platform: 'ERIK Stock Intelligence API',
        version: '1.0.0',
        authScheme: 'Firebase ID Token (Authorization: Bearer <token>)',
        endpoints: [
            { method: 'GET', path: '/api/market/overview', auth: 'Public', description: 'Live NSE/BSE indices, sectoral rotation metrics, and indexed equity counts' },
            { method: 'GET', path: '/api/stocks/search?q=&exchange=', auth: 'Public', description: 'Search all NSE & BSE listed equities by ticker, BSE code, company name, or ISIN' },
            { method: 'GET', path: '/api/stocks/:symbol/live', auth: 'Public', description: 'Real-time 3s equity LTP, OHLCV tick, and 5-level Angel One SmartAPI market depth' },
            { method: 'GET', path: '/api/stocks/:symbol/chart?interval=&range=', auth: 'Public', description: 'Multi-timeframe OHLCV candles (1m, 5m, 15m, 30m, 1h, 1d, 1wk) with live Angel One LTP merge' },
            { method: 'GET', path: '/api/stocks/:symbol/bundle', auth: 'Public', description: 'Live quote, adjusted OHLCV, technicals, and fundamentals' },
            { method: 'POST', path: '/api/analysis/horizon', auth: 'Public', description: 'Versioned horizon scoring & compliance gate evaluation' },
            { method: 'POST', path: '/api/horizons/scan', auth: 'Public', description: 'Full-universe NSE/BSE Horizon Engine scanner with entry, exit, stop-loss & R:R filtering' },
            { method: 'POST', path: '/api/screener/run', auth: 'Public', description: 'Multi-factor real-time NSE/BSE equity screener' },
            { method: 'POST', path: '/api/backtest/run', auth: 'Public', description: 'Walk-forward backtester with Indian statutory costs & slippage' },
            { method: 'POST', path: '/api/risk/calculate', auth: 'Public', description: 'ATR stop, Half-Kelly cap, and portfolio heat sizing' },
            { method: 'GET', path: '/api/news?q=', auth: 'Public', description: 'Gemini Search-grounded verified financial news with URL citations' },
            { method: 'GET', path: '/api/fii-dii', auth: 'Public', description: 'Grounded FII/DII institutional flow summary' },
            { method: 'GET', path: '/api/angel/status', auth: 'Public', description: 'Safe Angel One SmartAPI readiness and hybrid session status' },
            { method: 'POST', path: '/api/angel/login', auth: 'Admin Bearer Token', description: 'TOTP + server-secret PIN login to Angel One SmartAPI' },
            { method: 'POST', path: '/api/angel/logout', auth: 'Admin Bearer Token', description: 'Disconnect active Angel One SmartAPI session' },
            { method: 'POST', path: '/api/angel/scrip-refresh', auth: 'Admin Bearer Token', description: 'Reload NSE/BSE equity instrument map from Angel One Scrip Master' },
            { method: 'POST', path: '/api/ai/research', auth: 'Bearer Token', description: 'Authenticated AI stock research assistant constrained by deterministic metrics' },
            { method: 'GET', path: '/api/btst/sentiment', auth: 'Public', description: 'BTST India VIX, global cues, sector rotation, FII/DII & IST schedule' },
            { method: 'POST', path: '/api/btst/analyze', auth: 'Public', description: 'Single-stock 6-timeframe BTST analysis, 17 chart patterns & 9-category scoring' },
            { method: 'POST', path: '/api/btst/scan', auth: 'Public', description: 'Full-universe Nifty 500 & F&O BTST screener with custom thresholds' },
            { method: 'POST', path: '/api/btst/risk', auth: 'Public', description: 'BTST overnight gap-down stress sizing, DP charges & allocation caps' },
            { method: 'POST', path: '/api/btst/backtest', auth: 'Public', description: 'Historical close-to-next-session BTST overnight backtest (2y–5y)' },
            { method: 'POST', path: '/api/btst/exit-monitor', auth: 'Public', description: 'T+1 morning BTST exit signal monitor & duplicate-safe alerts' },
            { method: 'POST', path: '/api/btst/ai-explain', auth: 'Bearer Token', description: 'Grounded Gemini BTST 8-point explainability report' },
            { method: 'GET', path: '/api/intraday/sentiment', auth: 'Public', description: 'Intraday market regime classifier, sector strength ranking & 11-slot IST schedule' },
            { method: 'POST', path: '/api/intraday/analyze', auth: 'Public', description: '7-timeframe intraday analysis, 10 strategies, 26 patterns, volume profile & dual scoring' },
            { method: 'POST', path: '/api/intraday/scan', auth: 'Public', description: 'Full-universe intraday BUY/SELL/WAIT scanner & Top 5 bullish/bearish rankings' },
            { method: 'POST', path: '/api/intraday/risk', auth: 'Public', description: 'Intraday capital manager, daily loss kill switch, cooldown & margin position sizer' },
            { method: 'POST', path: '/api/intraday/backtest', auth: 'Public', description: 'Event-driven intraday backtester with SL-first execution & strategy/time breakdowns' },
            { method: 'POST', path: '/api/intraday/exit-monitor', auth: 'Public', description: 'Active intraday trailing stop & MIS square-off deadline monitor' },
            { method: 'POST', path: '/api/intraday/ai-explain', auth: 'Bearer Token', description: 'Grounded Gemini intraday report & conflicting-indicator synthesis' },
            { method: 'GET', path: '/api/swing/context', auth: 'Public', description: '10-class swing market regime, 5d/10d/20d/60d sector rotation, India VIX & 9-slot IST schedule' },
            { method: 'POST', path: '/api/swing/analyze', auth: 'Public', description: '7-timeframe swing analysis, 14 strategies, 23 chart patterns, sector fundamentals & 10-category scoring' },
            { method: 'POST', path: '/api/swing/scan', auth: 'Public', description: 'Full-universe swing scanner (2-5d, 5-15d, 15-30d) with strict delivery/liquidity/score gates' },
            { method: 'POST', path: '/api/swing/risk', auth: 'Public', description: 'Overnight gap-stress swing position sizer, sector cap, portfolio heat & drawdown guard' },
            { method: 'POST', path: '/api/swing/backtest', auth: 'Public', description: 'Event-driven walk-forward swing backtester (2y/5y/10y) with Indian delivery statutory charges' },
            { method: 'POST', path: '/api/swing/exit-monitor', auth: 'Public', description: '10-method swing trailing stop & partial-booking exit alert monitor' },
            { method: 'POST', path: '/api/swing/ai-explain', auth: 'Bearer Token', description: 'Grounded Gemini swing explainability report with bullish catalysts vs conflicting risks' },
        ],
    });
});
// --- Angel One SmartAPI Live Feed Status & Admin Session Controls ---
app.get('/api/angel/status', async (_req, res) => {
    try {
        const status = await getAngelStatusAsync();
        res.json(status);
    }
    catch (err) {
        res.json(getAngelStatus());
    }
});
app.post('/api/angel/login', requireAuth, requireAdmin, async (req, res) => {
    try {
        const totp = typeof req.body?.totp === 'string' ? req.body.totp.trim() : undefined;
        const status = await loginAngelWithTotp(totp);
        res.json(status);
    }
    catch (err) {
        const status = err instanceof AngelServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'Angel One SmartAPI login failed.';
        console.error(`Angel One login notice (${status}):`, message);
        res.status(status).json({ error: message });
    }
});
app.post('/api/angel/renew', requireAuth, requireAdmin, async (_req, res) => {
    try {
        const status = await renewAngelSession();
        res.json(status);
    }
    catch (err) {
        const status = err instanceof AngelServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'Unable to renew Angel One SmartAPI session.';
        res.status(status).json({ error: message });
    }
});
app.post('/api/angel/logout', requireAuth, requireAdmin, async (_req, res) => {
    const status = await disconnectAngelSession();
    res.json(status);
});
app.post('/api/angel/scrip-refresh', requireAuth, requireAdmin, async (_req, res) => {
    try {
        const count = await refreshAngelScripMaster();
        res.json({ scripMasterCount: count, status: await getAngelStatusAsync() });
    }
    catch (err) {
        const status = err instanceof AngelServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'Unable to refresh Angel One Scrip Master.';
        res.status(status).json({ error: message });
    }
});
// --- Standalone Admin Operations Panel Endpoints ---
app.get('/api/admin/diagnostics', requireAuth, requireAdmin, async (_req, res) => {
    try {
        const diagnostics = await getAdminDiagnostics();
        res.json(diagnostics);
    }
    catch (err) {
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to collect admin diagnostics.',
        });
    }
});
app.post('/api/admin/cache-clear', requireAuth, requireAdmin, (_req, res) => {
    res.json(clearAllServerCaches());
});
app.get('/api/admin/scoring-models', async (_req, res) => {
    try {
        const models = await getEffectiveScoringModels();
        res.json({ models });
    }
    catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load scoring models.' });
    }
});
app.post('/api/admin/scoring-models', requireAuth, requireAdmin, async (req, res) => {
    try {
        const horizon = String(req.body?.horizon ?? '');
        const weights = req.body?.weights;
        const updatedBy = req.user?.email || req.user?.uid || 'admin';
        const models = await saveCustomScoringModel({
            horizon,
            maxStalenessSec: req.body?.maxStalenessSec,
            minCandles: req.body?.minCandles,
            weights,
            updatedBy,
        });
        res.json({ models });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid scoring model payload.' });
    }
});
app.post('/api/admin/scoring-models/reset', requireAuth, requireAdmin, async (_req, res) => {
    const models = await resetCustomScoringModels();
    res.json({ models });
});
// --- Market Overview & Universal NSE/BSE Search ---
app.get('/api/market/overview', async (_req, res) => {
    try {
        await ensureUniverseLoaded();
        const data = await fetchMarketOverview();
        res.json(data);
    }
    catch (err) {
        console.error('Market overview error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Unable to reach NSE/BSE market data feed.',
        });
    }
});
app.get('/api/stocks/search', async (req, res) => {
    try {
        const q = String(req.query.q ?? '').trim();
        const exRaw = String(req.query.exchange ?? 'ALL').trim().toUpperCase();
        const exchange = exRaw === 'NSE' || exRaw === 'BSE' ? exRaw : 'ALL';
        const result = await searchAllIndianEquities(q, exchange, 30);
        res.json(result);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Stock search failed.' });
    }
});
// --- Fast Real-Time Equity & Order Depth Tick ---
app.get('/api/stocks/:symbol/live', async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(req.params.symbol);
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol format.' });
            return;
        }
        const live = await fetchLiveQuoteSnapshot(symbol);
        res.json(live);
    }
    catch (err) {
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to fetch live equity tick.',
        });
    }
});
// --- Multi-Timeframe Live Chart Candles ---
app.get('/api/stocks/:symbol/chart', async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(req.params.symbol);
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol format.' });
            return;
        }
        const validIntervals = ['1m', '5m', '15m', '30m', '1h', '1d', '1wk'];
        const rawInterval = String(req.query.interval ?? '1d');
        const interval = validIntervals.includes(rawInterval) ? rawInterval : '1d';
        const validRanges = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y'];
        const rawRange = String(req.query.range ?? '');
        const range = validRanges.includes(rawRange) ? rawRange : undefined;
        const chart = await fetchMultiTimeframeChart(symbol, interval, range);
        res.json(chart);
    }
    catch (err) {
        console.error('Chart fetch error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to fetch multi-timeframe OHLCV chart.',
        });
    }
});
// --- Full Stock Data Bundle ---
app.get('/api/stocks/:symbol/bundle', async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(req.params.symbol);
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol format.' });
            return;
        }
        const bundle = await fetchFullStockBundle(symbol);
        res.json(bundle);
    }
    catch (err) {
        console.error('Stock bundle fetch error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to fetch live equity data.',
        });
    }
});
// --- Deterministic Multi-Horizon Scoring & Gate ---
app.post('/api/analysis/horizon', async (req, res) => {
    try {
        const rawSymbol = String(req.body?.symbol ?? 'RELIANCE.NS');
        const horizon = String(req.body?.horizon ?? 'swing');
        const simulateStaleReject = Boolean(req.body?.simulateStaleReject);
        const modelOverride = req.body?.modelOverride;
        const validHorizons = [
            'intraday',
            'btst',
            'swing',
            'short_term',
            'long_term',
            'multibagger',
        ];
        if (!validHorizons.includes(horizon)) {
            res.status(400).json({ error: 'Unsupported investment horizon.' });
            return;
        }
        const symbol = await resolveSymbolInput(rawSymbol);
        const bundle = await fetchFullStockBundle(symbol);
        const candlesForHorizon = horizon === 'intraday' && bundle.intradayCandles.length >= 20
            ? bundle.intradayCandles
            : bundle.candles;
        const effectiveOverride = await getScoringModelForHorizon(horizon, modelOverride);
        const report = scoreStockHorizon({
            horizon,
            quote: bundle.quote,
            candles: candlesForHorizon,
            technicals: bundle.technicals,
            fundamentals: bundle.fundamentals,
            modelOverride: effectiveOverride,
            gateOverride: { simulateStaleReject },
        });
        res.json({
            report,
            quote: bundle.quote,
            technicals: bundle.technicals,
            fundamentals: bundle.fundamentals,
            marketDepth: bundle.marketDepth,
        });
    }
    catch (err) {
        console.error('Horizon analysis error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Horizon analysis failed.',
        });
    }
});
// --- Full-Universe Horizon Trade Setup Scanner ---
app.post('/api/horizons/scan', async (req, res) => {
    try {
        const horizon = String(req.body?.horizon ?? 'swing');
        const validHorizons = [
            'intraday',
            'btst',
            'swing',
            'short_term',
            'long_term',
            'multibagger',
        ];
        if (!validHorizons.includes(horizon)) {
            res.status(400).json({ error: 'Unsupported investment horizon.' });
            return;
        }
        const query = String(req.body?.query ?? '').trim();
        const exchange = String(req.body?.exchange ?? 'ALL').toUpperCase();
        const sector = String(req.body?.sector ?? 'ALL').trim();
        const minScore = req.body?.minScore !== undefined && req.body?.minScore !== '' ? Number(req.body.minScore) : 58;
        const minRewardToRisk = req.body?.minRewardToRisk !== undefined && req.body?.minRewardToRisk !== ''
            ? Number(req.body.minRewardToRisk)
            : 1.5;
        const approvedOnly = req.body?.approvedOnly !== false;
        const offset = Math.max(0, Number(req.body?.offset ?? 0));
        const limit = Math.min(25, Math.max(5, Number(req.body?.limit ?? 20)));
        const { candidates, matchedUniverseCount, totalIndexed, nextOffset } = await getHorizonScanCandidates({
            exchange,
            sector,
            query,
            offset,
            limit,
        });
        const effectiveModel = await getScoringModelForHorizon(horizon);
        // Evaluate with bounded concurrency (6 at a time) for reliable real-time performance
        const evaluatedRows = [];
        const concurrency = 6;
        for (let i = 0; i < candidates.length; i += concurrency) {
            const chunk = candidates.slice(i, i + concurrency);
            const settled = await Promise.allSettled(chunk.map(async (item) => {
                const bundle = await fetchFullStockBundle(item.symbol, { includeBrokerDepth: false });
                const candlesForHorizon = horizon === 'intraday' && bundle.intradayCandles.length >= 20
                    ? bundle.intradayCandles
                    : bundle.candles;
                const report = scoreStockHorizon({
                    horizon,
                    quote: bundle.quote,
                    candles: candlesForHorizon,
                    technicals: bundle.technicals,
                    fundamentals: bundle.fundamentals,
                    modelOverride: effectiveModel,
                });
                return buildHorizonScanRow(report, bundle.quote.sector || item.sector);
            }));
            for (const r of settled) {
                if (r.status === 'fulfilled')
                    evaluatedRows.push(r.value);
            }
        }
        const qualifiedItems = filterHorizonScanRows(evaluatedRows, {
            minScore,
            minRewardToRisk,
            approvedOnly,
        });
        const response = {
            horizon,
            totalIndexed,
            matchedUniverseCount,
            scannedCount: evaluatedRows.length,
            qualifiedCount: qualifiedItems.length,
            offset,
            nextOffset,
            items: qualifiedItems,
            evaluatedAt: new Date().toISOString(),
        };
        res.json(response);
    }
    catch (err) {
        console.error('Horizon scan error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Horizon universe scan failed.',
        });
    }
});
// --- Multi-Factor Real-Time Stock Screener ---
app.post('/api/screener/run', async (req, res) => {
    try {
        const sectorFilter = String(req.body?.sector ?? 'ALL');
        const exchangeFilter = String(req.body?.exchange ?? 'ALL');
        const queryFilter = String(req.body?.query ?? '');
        const minRsi = req.body?.minRsi !== undefined && req.body?.minRsi !== '' ? Number(req.body.minRsi) : null;
        const maxRsi = req.body?.maxRsi !== undefined && req.body?.maxRsi !== '' ? Number(req.body.maxRsi) : null;
        const maxPe = req.body?.maxPe !== undefined && req.body?.maxPe !== '' ? Number(req.body.maxPe) : null;
        const minRoe = req.body?.minRoe !== undefined && req.body?.minRoe !== '' ? Number(req.body.minRoe) : null;
        const maxDe = req.body?.maxDebtToEquity !== undefined && req.body?.maxDebtToEquity !== '' ? Number(req.body.maxDebtToEquity) : null;
        const minSwingScore = Number(req.body?.minSwingScore ?? 0);
        const minLongTermScore = Number(req.body?.minLongTermScore ?? 0);
        const { candidates, totalIndexed } = await getScreenerCandidates({
            exchange: exchangeFilter,
            sector: sectorFilter,
            query: queryFilter,
            limitCount: 20,
        });
        const settled = await Promise.allSettled(candidates.map(async (c) => {
            const bundle = await fetchFullStockBundle(c.symbol);
            const swing = scoreStockHorizon({
                horizon: 'swing',
                quote: bundle.quote,
                candles: bundle.candles,
                technicals: bundle.technicals,
                fundamentals: bundle.fundamentals,
            });
            const lt = scoreStockHorizon({
                horizon: 'long_term',
                quote: bundle.quote,
                candles: bundle.candles,
                technicals: bundle.technicals,
                fundamentals: bundle.fundamentals,
            });
            const row = {
                symbol: bundle.quote.symbol,
                ticker: bundle.quote.ticker,
                exchange: bundle.quote.exchange,
                companyName: bundle.quote.companyName,
                sector: bundle.quote.sector,
                price: bundle.quote.price,
                changePct: bundle.quote.changePct,
                rsi14: bundle.technicals.rsi14,
                pe: bundle.fundamentals.trailingPE,
                roePct: bundle.fundamentals.roePct,
                debtToEquity: bundle.fundamentals.debtToEquity,
                swingScore: swing.researchScore,
                longTermScore: lt.researchScore,
                gateStatus: swing.gateStatus,
                dataTimestamp: bundle.quote.dataTimestamp,
            };
            return row;
        }));
        const allRows = settled
            .filter((r) => r.status === 'fulfilled')
            .map((r) => r.value);
        const filtered = allRows.filter((row) => {
            if (minRsi !== null && (row.rsi14 === null || row.rsi14 < minRsi))
                return false;
            if (maxRsi !== null && (row.rsi14 === null || row.rsi14 > maxRsi))
                return false;
            if (maxPe !== null && (row.pe === null || row.pe > maxPe))
                return false;
            if (minRoe !== null && (row.roePct === null || row.roePct < minRoe))
                return false;
            if (maxDe !== null && (row.debtToEquity === null || row.debtToEquity > maxDe))
                return false;
            if (row.swingScore < minSwingScore)
                return false;
            if (row.longTermScore < minLongTermScore)
                return false;
            return true;
        });
        res.json({
            totalIndexed,
            scannedCount: allRows.length,
            matchedCount: filtered.length,
            items: filtered,
            models: await getEffectiveScoringModels(),
            evaluatedAt: new Date().toISOString(),
        });
    }
    catch (err) {
        console.error('Screener error:', err);
        res.status(502).json({
            error: err instanceof Error ? err.message : 'Stock screener failed.',
        });
    }
});
// --- Walk-Forward Strategy Backtester ---
app.post('/api/backtest/run', async (req, res) => {
    try {
        const body = req.body;
        const symbol = await resolveSymbolInput(String(body.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol.' });
            return;
        }
        const range = body.range ?? '2y';
        const { candles } = await fetchChartCandles(symbol, range, '1d');
        const result = runWalkForwardBacktest(candles, {
            symbol,
            strategy: body.strategy ?? 'EMA_CROSSOVER',
            initialCapital: Math.max(10_000, Number(body.initialCapital ?? 500_000)),
            inSamplePct: Math.min(85, Math.max(50, Number(body.inSamplePct ?? 70))),
            mode: body.mode === 'INTRADAY' ? 'INTRADAY' : 'DELIVERY',
            slippageBps: Math.min(100, Math.max(0, Number(body.slippageBps ?? 10))),
            stopLossPct: Math.min(30, Math.max(1, Number(body.stopLossPct ?? 5))),
            takeProfitPct: Math.min(100, Math.max(2, Number(body.takeProfitPct ?? 12))),
            range,
        });
        res.json(result);
    }
    catch (err) {
        console.error('Backtest error:', err);
        res.status(400).json({
            error: err instanceof Error ? err.message : 'Backtest execution failed.',
        });
    }
});
// --- Risk & Position Sizing ---
app.post('/api/risk/calculate', (req, res) => {
    try {
        const input = req.body;
        const result = calculateRiskAndPositionSize({
            accountCapitalInr: Number(input.accountCapitalInr ?? 500000),
            riskPerTradePct: Number(input.riskPerTradePct ?? 1),
            entryPrice: Number(input.entryPrice ?? 0),
            stopLossPrice: Number(input.stopLossPrice ?? 0),
            targetPrice: Number(input.targetPrice ?? 0),
            atr14: input.atr14 !== null && input.atr14 !== undefined ? Number(input.atr14) : null,
            existingPortfolioRiskInr: Number(input.existingPortfolioRiskInr ?? 0),
            maxPortfolioHeatPct: Number(input.maxPortfolioHeatPct ?? 6),
            winRateAssumptionPct: input.winRateAssumptionPct !== undefined ? Number(input.winRateAssumptionPct) : undefined,
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid risk inputs.' });
    }
});
// --- Grounded News & FII/DII ---
app.get('/api/news', async (req, res) => {
    try {
        const topic = String(req.query.q ?? 'NSE BSE Indian stock market RBI SEBI').trim().slice(0, 140);
        const data = await fetchVerifiedNews(topic);
        res.json(data);
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'Failed to fetch verified news.';
        console.error(`Grounded news notice (${status}):`, message);
        res.status(status).json({ error: message });
    }
});
app.get('/api/fii-dii', async (_req, res) => {
    try {
        const data = await fetchFiiDiiActivity();
        res.json(data);
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'Failed to fetch institutional flow disclosures.';
        console.error(`FII/DII notice (${status}):`, message);
        res.status(status).json({ error: message });
    }
});
// --- Authenticated AI Stock Research Assistant ---
app.post('/api/ai/research', requireAuth, async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        const horizon = String(req.body?.horizon ?? 'swing');
        const question = String(req.body?.question ?? 'Provide a full balanced research synthesis.').slice(0, 800);
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol.' });
            return;
        }
        const bundle = await fetchFullStockBundle(symbol);
        const candlesForHorizon = horizon === 'intraday' && bundle.intradayCandles.length >= 20
            ? bundle.intradayCandles
            : bundle.candles;
        const horizonReport = scoreStockHorizon({
            horizon,
            quote: bundle.quote,
            candles: candlesForHorizon,
            technicals: bundle.technicals,
            fundamentals: bundle.fundamentals,
        });
        const aiSynthesis = await generateGroundedResearchAssistant({
            question,
            quote: bundle.quote,
            technicals: bundle.technicals,
            fundamentals: bundle.fundamentals,
            horizonReport,
        });
        res.json({
            uid: req.user?.uid,
            horizonReport,
            aiSynthesis,
        });
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        const message = err instanceof Error ? err.message : 'AI research synthesis failed.';
        console.error(`AI research notice (${status}):`, message);
        res.status(status).json({ error: message });
    }
});
// --- BTST Engine Routes ---
app.get('/api/btst/sentiment', async (_req, res) => {
    try {
        const data = await fetchBtstMarketSentiment();
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load BTST market sentiment.' });
    }
});
app.post('/api/btst/analyze', async (req, res) => {
    try {
        const rawSymbol = String(req.body?.symbol ?? 'RELIANCE.NS').trim();
        const symbol = await resolveSymbolInput(rawSymbol);
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const result = await analyzeSingleBtstStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            simulateStale: Boolean(req.body?.simulateStale),
            includeAllTimeframes: req.body?.includeAllTimeframes !== false,
        });
        res.json(result);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'BTST single-stock analysis failed.' });
    }
});
app.post('/api/btst/scan', async (req, res) => {
    try {
        const data = await runBtstUniverseScan({
            config: req.body?.config,
            weights: req.body?.weights,
            limit: Math.min(25, Math.max(8, Number(req.body?.limit ?? 20))),
            offset: Math.max(0, Number(req.body?.offset ?? 0)),
        });
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'BTST universe scan failed.' });
    }
});
app.post('/api/btst/risk', (req, res) => {
    try {
        const input = req.body;
        const result = calculateBtstGapStressSizing({
            accountCapitalInr: Number(input.accountCapitalInr ?? 500_000),
            riskPerTradePct: Number(input.riskPerTradePct ?? 1.0),
            entryPrice: Number(input.entryPrice ?? 0),
            stopLossPrice: Number(input.stopLossPrice ?? 0),
            targetPrice: Number(input.targetPrice ?? 0),
            overnightGapStressPct: Number(input.overnightGapStressPct ?? 3.0),
            maxSingleStockPct: Number(input.maxSingleStockPct ?? 15),
            maxBtstPortfolioPct: Number(input.maxBtstPortfolioPct ?? input.maxTotalBtstAllocationPct ?? 40),
            existingBtstExposureInr: Number(input.existingBtstExposureInr ?? input.existingBtstAllocationInr ?? 0),
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid BTST risk inputs.' });
    }
});
app.post('/api/btst/backtest', async (req, res) => {
    try {
        const body = req.body;
        const symbol = await resolveSymbolInput(String(body.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const range = body.range === '5y' || body.range === '3y' ? body.range : '2y';
        const chartRange = range === '2y' ? '2y' : '5y';
        const { candles } = await fetchChartCandles(symbol, chartRange, '1d');
        const result = runBtstHistoricalBacktest(candles, {
            symbol,
            range,
            initialCapital: Math.max(10_000, Number(body.initialCapital ?? 500_000)),
            minClpPct: Math.min(95, Math.max(40, Number(body.minClpPct ?? 75))),
            minRvol: Math.min(5, Math.max(0.5, Number(body.minRvol ?? 1.3))),
            stopLossPct: Math.min(10, Math.max(0.5, Number(body.stopLossPct ?? 2.0))),
            targetPct: Math.min(20, Math.max(1.0, Number(body.targetPct ?? 4.0))),
            maxGapFilterPct: Math.min(15, Math.max(1, Number(body.maxGapFilterPct ?? 5.0))),
            slippageBps: Math.min(100, Math.max(0, Number(body.slippageBps ?? 10))),
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'BTST backtest failed.' });
    }
});
app.post('/api/btst/exit-monitor', (req, res) => {
    try {
        const rawPositions = Array.isArray(req.body?.positions)
            ? req.body.positions
            : [];
        const positions = rawPositions.map((p) => ({
            symbol: String(p.symbol ?? ''),
            ticker: String(p.ticker ?? p.symbol ?? ''),
            entryPrice: Number(p.entryPrice ?? 0),
            target1: Number(p.target1 ?? 0),
            target2: Number(p.target2 ?? 0),
            stopLoss: Number(p.stopLoss ?? 0),
            cmp: Number(p.cmp ?? p.currentPrice ?? 0),
            vwap: typeof p.vwap === 'number' ? p.vwap : null,
        }));
        res.json({ items: evaluateBtstExitSignals(positions, Date.now()) });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'BTST exit monitor failed.' });
    }
});
app.post('/api/btst/ai-explain', requireAuth, async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE symbol.' });
            return;
        }
        const setup = await analyzeSingleBtstStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            includeAllTimeframes: true,
        });
        const explanation = await generateBtstAiExplanation(setup);
        res.json({ uid: req.user?.uid, symbol, explanation });
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        res.status(status).json({ error: err instanceof Error ? err.message : 'BTST AI explanation failed.' });
    }
});
// --- Intraday Engine Routes ---
app.get('/api/intraday/sentiment', async (_req, res) => {
    try {
        const data = await fetchIntradayMarketOverview();
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load intraday market regime.' });
    }
});
app.post('/api/intraday/analyze', async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const result = await analyzeSingleIntradayStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            simulateStale: Boolean(req.body?.simulateStale),
            includeAllTimeframes: req.body?.includeAllTimeframes !== false,
            accountCapitalInr: req.body?.accountCapitalInr !== undefined ? Number(req.body.accountCapitalInr) : undefined,
            riskPerTradePct: req.body?.riskPerTradePct !== undefined ? Number(req.body.riskPerTradePct) : undefined,
        });
        res.json(result);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Intraday analysis failed.' });
    }
});
app.post('/api/intraday/scan', async (req, res) => {
    try {
        const data = await runIntradayUniverseScan({
            config: req.body?.config,
            weights: req.body?.weights,
            limit: Math.min(25, Math.max(8, Number(req.body?.limit ?? 20))),
            offset: Math.max(0, Number(req.body?.offset ?? 0)),
            accountCapitalInr: req.body?.accountCapitalInr !== undefined ? Number(req.body.accountCapitalInr) : undefined,
            riskPerTradePct: req.body?.riskPerTradePct !== undefined ? Number(req.body.riskPerTradePct) : undefined,
        });
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Intraday universe scan failed.' });
    }
});
app.post('/api/intraday/risk', (req, res) => {
    try {
        const input = req.body;
        const result = calculateIntradayCapitalRisk({
            accountCapitalInr: Number(input.accountCapitalInr ?? 500_000),
            availableMarginInr: Number(input.availableMarginInr ?? input.accountCapitalInr ?? 500_000),
            riskPerTradePct: Number(input.riskPerTradePct ?? 1.0),
            direction: input.direction === 'SELL' ? 'SELL' : 'BUY',
            entryPrice: Number(input.entryPrice ?? 0),
            stopLossPrice: Number(input.stopLossPrice ?? 0),
            targetPrice: Number(input.targetPrice ?? 0),
            atr14: input.atr14 ?? null,
            maxDailyLossPct: Number(input.maxDailyLossPct ?? 3.0),
            realizedDailyPnlInr: Number(input.realizedDailyPnlInr ?? 0),
            consecutiveLosses: Number(input.consecutiveLosses ?? 0),
            maxConsecutiveLosses: Number(input.maxConsecutiveLosses ?? 3),
            tradesTakenToday: Number(input.tradesTakenToday ?? 0),
            maxDailyTrades: Number(input.maxDailyTrades ?? 6),
            openPositionsCount: Number(input.openPositionsCount ?? 0),
            maxSimultaneousPositions: Number(input.maxSimultaneousPositions ?? 4),
            sameSectorExposurePct: Number(input.sameSectorExposurePct ?? 0),
            maxCorrelatedSectorPct: Number(input.maxCorrelatedSectorPct ?? 30),
            maxLeverageMultiple: Number(input.maxLeverageMultiple ?? 1),
            slippagePct: Number(input.slippagePct ?? 0.05),
            killSwitchEngaged: Boolean(input.killSwitchEngaged),
            recentSignalSymbols: Array.isArray(input.recentSignalSymbols) ? input.recentSignalSymbols : [],
            symbol: typeof input.symbol === 'string' ? input.symbol : undefined,
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid intraday risk inputs.' });
    }
});
app.post('/api/intraday/backtest', async (req, res) => {
    try {
        const body = req.body;
        const symbol = await resolveSymbolInput(String(body.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const interval = (['1d', '1h', '30m', '15m', '5m'].includes(String(body.interval))
            ? body.interval
            : '15m');
        // Yahoo limits <1h ranges to 1mo–60d; use safe range compatible with interval
        let range = body.range === '5y' || body.range === '2y' || body.range === '1y' || body.range === '6mo' || body.range === '3mo' || body.range === '1mo'
            ? body.range
            : interval === '1d'
                ? '2y'
                : interval === '1h'
                    ? '1y'
                    : '1mo';
        if ((interval === '5m' || interval === '15m' || interval === '30m') && ['1y', '2y', '5y', '6mo', '3mo'].includes(range)) {
            range = '1mo';
        }
        const chartRange = range === '5y' || range === '2y' || range === '1y' || range === '6mo' || range === '3mo' || range === '1mo'
            ? range
            : '1mo';
        const { candles } = await fetchChartCandles(symbol, chartRange, interval);
        const result = runIntradayBacktest(candles, {
            symbol,
            strategy: body.strategy ?? 'ALL',
            interval,
            range,
            initialCapital: Math.max(10_000, Number(body.initialCapital ?? 500_000)),
            riskPerTradePct: Math.min(5, Math.max(0.25, Number(body.riskPerTradePct ?? 1.0))),
            slippageBps: Math.min(100, Math.max(0, Number(body.slippageBps ?? 5))),
            minScoreThreshold: Number(body.minScoreThreshold ?? 75),
            trailingMethod: body.trailingMethod ?? 'VWAP_TRAIL',
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Intraday backtest failed.' });
    }
});
app.post('/api/intraday/exit-monitor', (req, res) => {
    try {
        const positions = Array.isArray(req.body?.positions)
            ? req.body.positions
            : [];
        const squareOffDeadlineActive = Boolean(req.body?.squareOffDeadlineActive);
        const trailingParam = Number(req.body?.trailingParam ?? 1.0);
        res.json({ items: evaluateIntradayExitSignals(positions, squareOffDeadlineActive, trailingParam) });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Intraday exit monitor failed.' });
    }
});
app.post('/api/intraday/ai-explain', requireAuth, async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const setup = await analyzeSingleIntradayStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            includeAllTimeframes: true,
        });
        const explanation = await generateIntradayAiExplanation(setup);
        res.json({ uid: req.user?.uid, symbol, explanation });
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Intraday AI explanation failed.' });
    }
});
// --- Swing Trading Engine Routes ---
app.get('/api/swing/context', async (_req, res) => {
    try {
        const data = await fetchSwingMarketContext();
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load swing market regime.' });
    }
});
app.post('/api/swing/analyze', async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const result = await analyzeSingleSwingStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            simulateStale: Boolean(req.body?.simulateStale),
            includeAllTimeframes: req.body?.includeAllTimeframes !== false,
        });
        res.json(result);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Swing analysis failed.' });
    }
});
app.post('/api/swing/scan', async (req, res) => {
    try {
        const data = await runSwingUniverseScan({
            config: req.body?.config,
            weights: req.body?.weights,
            limit: Math.min(24, Math.max(8, Number(req.body?.limit ?? 18))),
            offset: Math.max(0, Number(req.body?.offset ?? 0)),
        });
        res.json(data);
    }
    catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Swing universe scan failed.' });
    }
});
app.post('/api/swing/risk', (req, res) => {
    try {
        const input = req.body;
        const result = calculateSwingPositionRisk({
            accountCapitalInr: Math.max(10_000, Number(input.accountCapitalInr ?? 500_000)),
            availableCashInr: Math.max(0, Number(input.availableCashInr ?? input.accountCapitalInr ?? 500_000)),
            riskPerTradePct: Math.min(5, Math.max(0.25, Number(input.riskPerTradePct ?? 1.0))),
            entryPrice: Number(input.entryPrice ?? 0),
            stopLossPrice: Number(input.stopLossPrice ?? 0),
            targetPrice: Number(input.targetPrice ?? 0),
            overnightGapStressPct: Math.min(20, Math.max(0, Number(input.overnightGapStressPct ?? 3.5))),
            slippagePct: Math.min(2, Math.max(0, Number(input.slippagePct ?? 0.1))),
            maxSingleStockPct: Math.min(50, Math.max(2, Number(input.maxSingleStockPct ?? 15))),
            maxSectorExposurePct: Math.min(60, Math.max(5, Number(input.maxSectorExposurePct ?? 30))),
            maxPortfolioHeatPct: Math.min(25, Math.max(1, Number(input.maxPortfolioHeatPct ?? 6))),
            maxDrawdownGuardPct: Math.min(40, Math.max(2, Number(input.maxDrawdownGuardPct ?? 12))),
            currentDrawdownPct: Math.max(0, Number(input.currentDrawdownPct ?? 0)),
            existingSectorExposureInr: Math.max(0, Number(input.existingSectorExposureInr ?? 0)),
            existingPortfolioRiskInr: Math.max(0, Number(input.existingPortfolioRiskInr ?? 0)),
            correlatedHoldingsCount: Math.max(0, Math.floor(Number(input.correlatedHoldingsCount ?? 0))),
            sector: typeof input.sector === 'string' ? input.sector : undefined,
        });
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid swing risk calculation inputs.' });
    }
});
app.post('/api/swing/backtest', async (req, res) => {
    try {
        const body = req.body;
        const symbol = await resolveSymbolInput(String(body.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const range = body.range === '2y' || body.range === '5y' || body.range === '10y' ? body.range : '5y';
        const { stockCandles, niftyCandles } = await fetchSwingBacktestCandles(symbol, range);
        const result = runSwingHistoricalBacktest(stockCandles, {
            symbol,
            strategy: body.strategy ?? 'COMBINED_SCORE',
            range,
            initialCapital: Math.max(25_000, Number(body.initialCapital ?? 500_000)),
            riskPerTradePct: Math.min(5, Math.max(0.25, Number(body.riskPerTradePct ?? 1.0))),
            slippageBps: Math.min(100, Math.max(0, Number(body.slippageBps ?? 10))),
            stopLossAtrMult: Math.min(4, Math.max(0.8, Number(body.stopLossAtrMult ?? 1.65))),
            targetRMultiple: Math.min(6, Math.max(1.2, Number(body.targetRMultiple ?? 2.5))),
            maxHoldingDays: Math.min(45, Math.max(3, Math.floor(Number(body.maxHoldingDays ?? 20)))),
            trailingMethod: body.trailingMethod ?? 'EMA20_TRAIL',
            inSamplePct: Math.min(85, Math.max(50, Number(body.inSamplePct ?? 70))),
        }, niftyCandles);
        res.json(result);
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Swing historical backtest failed.' });
    }
});
app.post('/api/swing/exit-monitor', (req, res) => {
    try {
        const positions = Array.isArray(req.body?.positions)
            ? req.body.positions
            : [];
        res.json({ items: evaluateSwingExitSignals(positions) });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Swing exit monitor failed.' });
    }
});
app.post('/api/swing/ai-explain', requireAuth, async (req, res) => {
    try {
        const symbol = await resolveSymbolInput(String(req.body?.symbol ?? 'RELIANCE.NS'));
        if (!isValidSymbolFormat(symbol)) {
            res.status(400).json({ error: 'Invalid NSE/BSE equity symbol.' });
            return;
        }
        const setup = await analyzeSingleSwingStock({
            rawSymbol: symbol,
            config: req.body?.config,
            weights: req.body?.weights,
            includeAllTimeframes: true,
        });
        const explanation = await generateSwingAiExplanation(setup);
        res.json({ uid: req.user?.uid, symbol, explanation });
    }
    catch (err) {
        const status = err instanceof GeminiServiceError ? err.status : 502;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Swing AI explanation failed.' });
    }
});
// --- Guarantee JSON error/404 responses on /api/* ---
app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
});
app.use((err, req, res, next) => {
    if (req.path.startsWith('/api')) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
        return;
    }
    next(err);
});
export { app };
export default app;
