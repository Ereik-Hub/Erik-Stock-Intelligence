import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldAlert, Unplug } from 'lucide-react';
import React, { useState } from 'react';
import { authFetch } from '../lib/firebase.ts';
import type { AngelOneStatusSummary, MarketDepthSnapshot, UserRole } from '../shared/types.ts';

const ANGEL_SECRET_VARS = [
  {
    name: 'ANGEL_API_KEY',
    hint: 'API Key from SmartAPI Portal (My Profile → Create / Open App)',
    optional: false,
  },
  {
    name: 'ANGEL_CLIENT_CODE',
    hint: 'Your Angel One Client ID / User ID (e.g. A123456)',
    optional: false,
  },
  {
    name: 'ANGEL_PIN',
    hint: '4-digit Angel One trading MPIN configured for your account',
    optional: false,
  },
  {
    name: 'ANGEL_TOTP_SECRET',
    hint: 'Optional Base32 Secret Key from smartapi.angelbroking.com/enable-totp for 1-click auto-TOTP login',
    optional: true,
  },
];

export const AngelOneConnectionPanel: React.FC<{
  status: AngelOneStatusSummary | null;
  loading: boolean;
  userRole: UserRole;
  userEmail?: string | null;
  isSignedIn: boolean;
  onSignIn: () => void;
  onResyncProfile?: () => Promise<void> | void;
  onStatusUpdated: (next: AngelOneStatusSummary) => void;
  onRefreshStatus: () => void;
  onRefreshActiveStock?: () => void;
}> = ({
  status,
  loading,
  userRole,
  userEmail,
  isSignedIn,
  onSignIn,
  onResyncProfile,
  onStatusUpdated,
  onRefreshStatus,
  onRefreshActiveStock,
}) => {
  const [totp, setTotp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const handleTotpConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);

    const cleaned = totp.replace(/\s+/g, '');
    if (cleaned.length > 0 && !/^\d{6}$/.test(cleaned)) {
      setActionError('Enter a valid 6-digit numeric TOTP code, or leave blank if ANGEL_TOTP_SECRET is configured.');
      return;
    }
    if (cleaned.length === 0 && !status?.autoTotpConfigured) {
      setActionError('Enter a 6-digit TOTP code from your authenticator app (or set ANGEL_TOTP_SECRET in Secrets).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authFetch('/api/angel/login', {
        method: 'POST',
        body: JSON.stringify(cleaned ? { totp: cleaned } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Angel One SmartAPI login failed.');
      onStatusUpdated(json as AngelOneStatusSummary);
      setTotp('');
      setActionSuccess(
        'Angel One SmartAPI session activated. Live LTP, OHLCV overlay, and 5-level market depth are now enabled.',
      );
      onRefreshActiveStock?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to connect Angel One SmartAPI session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/angel/logout', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to disconnect session.');
      onStatusUpdated(json as AngelOneStatusSummary);
      setActionSuccess('Angel One SmartAPI session disconnected. Platform reverted cleanly to Yahoo exchange feeds.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to disconnect Angel One SmartAPI.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshScrips = async () => {
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/angel/scrip-refresh', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to refresh Scrip Master.');
      if (json.status) onStatusUpdated(json.status as AngelOneStatusSummary);
      setActionSuccess(`Refreshed ${json.scripMasterCount ?? 0} NSE/BSE equity instruments from Angel One Scrip Master.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Scrip Master refresh failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const requiredConfiguredCount = ANGEL_SECRET_VARS.filter(
    (item) => !item.optional && status?.configuredKeys.includes(item.name),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Angel One SmartAPI Live Data Gateway
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Hybrid real-time NSE/BSE quotes & 5-level market depth · Adjusted historical fallback · Server-isolated credentials
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshStatus}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Check Gateway Status</span>
        </button>
      </div>

      {/* Connection Status Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Feed Mode</div>
          <div
            className={`mt-1.5 text-sm font-semibold ${
              status?.connected
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {status?.connected ? 'Angel One Live Hybrid' : 'Yahoo Exchange Fallback'}
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Server Secrets Status</div>
          <div className="mt-1.5 text-sm font-semibold font-mono-tabular text-slate-900 dark:text-slate-100">
            {status
              ? `${requiredConfiguredCount}/3 Required${status.autoTotpConfigured ? ' + Auto-TOTP' : ''}`
              : 'Checking...'}
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Broker Client / Session</div>
          <div className="mt-1.5 text-sm font-semibold font-mono-tabular text-slate-900 dark:text-slate-100">
            {status?.maskedClientCode ? `${status.maskedClientCode}` : 'Not Linked'}
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Scrip Master Map / Expiry</div>
          <div className="mt-1.5 text-sm font-semibold font-mono-tabular text-slate-900 dark:text-slate-100">
            {status?.connected
              ? `${status.scripMasterCount.toLocaleString('en-IN')} scrips · 05:00 IST`
              : '05:00 IST Daily Reset'}
          </div>
        </div>
      </div>

      {/* Interactive Session Control & Secret Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Daily SmartAPI Session Activation</span>
            </h2>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {status?.connected ? 'Session Active' : 'Session Inactive'}
            </span>
          </div>

          {actionError && (
            <div className="p-3 border border-red-200 dark:border-red-900 rounded-md bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
              {actionError}
            </div>
          )}

          {actionSuccess && (
            <div className="p-3 border border-emerald-200 dark:border-emerald-900 rounded-md bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {status?.lastError && !actionError && (
            <div className="p-3 border border-amber-200 dark:border-amber-900 rounded-md bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
              Last gateway notice: {status.lastError}
            </div>
          )}

          {!isSignedIn ? (
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Sign in with your Platform Admin account to activate or disconnect the server-side Angel One live session.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
              >
                Sign In with Google
              </button>
            </div>
          ) : userRole !== 'admin' ? (
            <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md text-xs text-slate-600 dark:text-slate-300 space-y-3">
              <div className="flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                <span>
                  Signed in as <strong>{userEmail || 'Unknown'}</strong> (role: <strong>{userRole}</strong>). Only the
                  designated Platform Admin can unlock or disconnect the shared Angel One SmartAPI session. Live fallback
                  and research modules remain fully active.
                </span>
              </div>
              {onResyncProfile && (
                <button
                  type="button"
                  onClick={() => onResyncProfile()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-sync Admin Role</span>
                </button>
              )}
            </div>
          ) : status?.connected ? (
            <div className="space-y-4 text-xs">
              <div className="p-3.5 border border-emerald-200 dark:border-emerald-900 rounded-md bg-emerald-50/40 dark:bg-emerald-950/20 space-y-1 font-mono-tabular">
                <div className="text-emerald-800 dark:text-emerald-300 font-sans font-medium">
                  Live Angel One SmartAPI Session Running
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Connected At: {status.connectedAt ? new Date(status.connectedAt).toLocaleString('en-IN') : '—'}
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Expires: {status.sessionExpiresAt ? new Date(status.sessionExpiresAt).toLocaleString('en-IN') : '05:00 IST'}
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Mapped NSE/BSE Instruments: {status.scripMasterCount.toLocaleString('en-IN')}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleRefreshScrips}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
                  <span>Reload Scrip Master</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Disconnect Session</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleTotpConnect} className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Your SmartAPI Key, Client Code, PIN, and optional TOTP Secret stay exclusively in server Secrets.
                {status?.autoTotpConfigured
                  ? ' Auto-TOTP is configured — click Connect Daily Session directly, or enter a manual 6-digit code.'
                  : ' Enter your 6-digit TOTP code from your authenticator app to start today’s live session.'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totp}
                  onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={status?.autoTotpConfigured ? 'TOTP (auto-generated)' : '6-digit TOTP'}
                  aria-label="Angel One 6-digit TOTP code"
                  className="w-44 px-3 py-2 text-sm font-mono-tabular tracking-widest border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="submit"
                  disabled={submitting || !status?.configured}
                  className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting
                    ? 'Authenticating...'
                    : status?.autoTotpConfigured && !totp
                      ? 'Auto-Connect Daily Session'
                      : 'Connect Daily Session'}
                </button>
              </div>
              {status && !status.configured && (
                <div className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Configure missing server variables in <strong>Settings &gt; Secrets</strong> ({status.missingKeys.join(', ')})
                    before activating Angel One live quotes.
                  </span>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Server Environment Secrets Readiness */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Server Secrets Readiness Checklist
            </h2>
            <span className="text-xs text-slate-500">Zero client exposure</span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {ANGEL_SECRET_VARS.map((item) => {
              const isConfigured = status?.configuredKeys.includes(item.name) ?? false;
              return (
                <div key={item.name} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div>
                    <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {item.name}
                      {item.optional && (
                        <span className="ml-1.5 font-sans font-normal text-slate-400">(optional)</span>
                      )}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">{item.hint}</div>
                  </div>
                  <span
                    className={`font-medium shrink-0 ${
                      isConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.optional
                          ? 'text-slate-400'
                          : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {isConfigured ? 'Configured' : item.optional ? 'Not Set' : 'Missing'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Step-by-Step Setup Guide */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Step-by-Step Guide: Connecting Your Angel One SmartAPI Account
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">01. Create SmartAPI App</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Sign in at <strong>smartapi.angelbroking.com</strong>, create a Market Data / Trading app under{' '}
              <strong>My Profile → Create an app</strong>, and copy your <strong>API Key</strong>.
            </p>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">02. Enable TOTP &amp; Save Secret</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Visit <strong>smartapi.angelbroking.com/enable-totp</strong>, scan the QR into your authenticator app, or copy
              the Base32 <strong>Secret Key</strong> for hands-free automatic daily sessions.
            </p>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">03. Add Server Secrets</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Open AI Studio <strong>Settings → Secrets</strong> and add{' '}
              <span className="font-mono-tabular">ANGEL_API_KEY</span>,{' '}
              <span className="font-mono-tabular">ANGEL_CLIENT_CODE</span>,{' '}
              <span className="font-mono-tabular">ANGEL_PIN</span>, and optionally{' '}
              <span className="font-mono-tabular">ANGEL_TOTP_SECRET</span>.
            </p>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">04. Connect Live Hybrid Feed</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Click <strong>Connect Daily Session</strong> (or let <span className="font-mono-tabular">ANGEL_TOTP_SECRET</span>{' '}
              auto-connect). Yahoo historical candles merge seamlessly with live Angel One LTP &amp; 5-level depth.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export const MarketDepthPanel: React.FC<{
  depth: MarketDepthSnapshot | null;
  symbol?: string;
  onOpenAngelGuide?: () => void;
}> = ({ depth, symbol, onOpenAngelGuide }) => {
  if (!depth) {
    return (
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            5-Level Exchange Order Book Depth {symbol ? `· ${symbol}` : ''}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Order-book bid/ask ladders and circuit limits activate automatically once Angel One SmartAPI is
            connected. ERIK continues computing technicals and fundamentals via Yahoo adjusted history.
          </p>
        </div>
        {onOpenAngelGuide && (
          <button
            type="button"
            onClick={onOpenAngelGuide}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Open Angel One Setup Guide
          </button>
        )}
      </div>
    );
  }

  const totalBook = Math.max(1, depth.totalBuyQty + depth.totalSellQty);
  const buyPct = Math.round((depth.totalBuyQty / totalBook) * 100);
  const sellPct = 100 - buyPct;
  const maxRowQty = Math.max(
    1,
    ...depth.bids.map((b) => b.quantity),
    ...depth.asks.map((a) => a.quantity),
  );

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            5-Level Order Book Depth · {depth.tradingSymbol} ({depth.exchangeSegment.toUpperCase()})
          </h3>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
            Spread: {depth.spreadInr !== null ? `₹${depth.spreadInr.toFixed(2)} (${depth.spreadBps} bps)` : '—'}
            {depth.lowerCircuitLimit !== null && depth.upperCircuitLimit !== null
              ? ` · Circuits ₹${depth.lowerCircuitLimit.toFixed(2)} – ₹${depth.upperCircuitLimit.toFixed(2)}`
              : ''}
          </div>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
          Angel One Live · {new Date(depth.timestamp).toLocaleTimeString('en-IN')}
        </div>
      </div>

      {/* Buy vs Sell Pressure Bar */}
      <div className="space-y-1.5 text-xs">
        <div className="flex justify-between font-mono-tabular">
          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
            Total Bids: {depth.totalBuyQty.toLocaleString('en-IN')} ({buyPct}%)
          </span>
          <span className="text-red-700 dark:text-red-400 font-medium">
            Total Asks: {depth.totalSellQty.toLocaleString('en-IN')} ({sellPct}%)
          </span>
        </div>
        <div className="h-2 w-full rounded overflow-hidden flex bg-slate-100 dark:bg-slate-800">
          <div className="bg-emerald-600 dark:bg-emerald-500 h-full" style={{ width: `${buyPct}%` }} />
          <div className="bg-red-600 dark:bg-red-500 h-full" style={{ width: `${sellPct}%` }} />
        </div>
      </div>

      {/* 5-Level Ladder Table */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-md">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 px-3 font-medium">Bid Qty</th>
                <th className="text-right py-2 px-2 font-medium">Orders</th>
                <th className="text-right py-2 px-3 font-medium">Bid Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
              {depth.bids.map((b, i) => (
                <tr key={i} className="relative">
                  <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">
                    {b.quantity.toLocaleString('en-IN')}
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-500">{b.orders}</td>
                  <td className="py-1.5 px-3 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                    ₹{b.price.toFixed(2)}
                  </td>
                </tr>
              ))}
              {depth.bids.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 px-3 text-center text-slate-400">
                    No active bid levels returned
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-md">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 px-3 font-medium">Ask Price</th>
                <th className="text-right py-2 px-2 font-medium">Orders</th>
                <th className="text-right py-2 px-3 font-medium">Ask Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
              {depth.asks.map((a, i) => {
                const widthPct = Math.round((a.quantity / maxRowQty) * 100);
                return (
                  <tr key={i} title={`Depth share: ${widthPct}% of peak level`}>
                    <td className="py-1.5 px-3 font-semibold text-red-700 dark:text-red-400">
                      ₹{a.price.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-500">{a.orders}</td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {a.quantity.toLocaleString('en-IN')}
                    </td>
                  </tr>
                );
              })}
              {depth.asks.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 px-3 text-center text-slate-400">
                    No active ask levels returned
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
