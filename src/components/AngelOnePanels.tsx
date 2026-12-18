import { CheckCircle2, ExternalLink, KeyRound, Lock, RefreshCw, ShieldAlert, Unplug } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { parseJsonResponse } from '../lib/apiClient.ts';
import { authFetch } from '../lib/firebase.ts';
import type { AngelOneStatusSummary, MarketDepthSnapshot, UserRole } from '../shared/types.ts';

function formatSyncRemaining(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Expired';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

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
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    if (!status?.connected) return;
    const id = window.setInterval(() => setNowTickMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [status?.connected]);

  const liveRemainingSec =
    status?.connected && status.sessionExpiresAt
      ? Math.max(0, Math.floor((new Date(status.sessionExpiresAt).getTime() - nowTickMs) / 1000))
      : 0;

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
      const json = await parseJsonResponse<AngelOneStatusSummary & { error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Angel One SmartAPI login failed.');
      onStatusUpdated(json as AngelOneStatusSummary);
      setTotp('');
      setActionSuccess(
        'Angel One SmartAPI linked for the next 24 hours. Encrypted session sync and silent token renewal are active.',
      );
      onRefreshActiveStock?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to connect Angel One SmartAPI session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenewSession = async () => {
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/angel/renew', { method: 'POST' });
      const json = await parseJsonResponse<AngelOneStatusSummary & { error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Unable to renew Angel One SmartAPI session.');
      onStatusUpdated(json as AngelOneStatusSummary);
      setActionSuccess('Angel One SmartAPI token refreshed silently within the active 24-hour sync window.');
      onRefreshActiveStock?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Session renewal failed.');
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
      const json = await parseJsonResponse<AngelOneStatusSummary & { error?: string }>(res);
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
      const json = await parseJsonResponse<{
        scripMasterCount?: number;
        status?: AngelOneStatusSummary;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(json.error || 'Unable to refresh Scrip Master.');
      if (json.status) onStatusUpdated(json.status);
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
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            Angel One SmartAPI Live Data Gateway
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            Hybrid real-time NSE/BSE quotes &amp; 5-level market depth · Adjusted historical fallback · Server-isolated credentials
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/admin.html"
            target="_blank"
            rel="noopener noreferrer"
            className="steep-pill-ghost px-4 py-2 text-xs font-medium"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Admin Panel</span>
          </a>
          <button
            type="button"
            onClick={onRefreshStatus}
            disabled={loading}
            className="steep-pill-ghost px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Check Gateway Status</span>
          </button>
        </div>
      </div>

      {/* Connection Status Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">Active Feed Mode</div>
          <div
            className={`mt-2 text-sm font-medium ${
              status?.connected
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {status?.connected ? 'Angel One Live Hybrid' : 'Yahoo Exchange Fallback'}
          </div>
        </div>
        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">Server Secrets Status</div>
          <div className="mt-2 text-sm font-medium font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">
            {status
              ? `${requiredConfiguredCount}/3 Required${status.autoTotpConfigured ? ' + Auto-TOTP' : ''}`
              : 'Checking...'}
          </div>
        </div>
        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">Broker Client / Persistence</div>
          <div className="mt-2 text-sm font-medium font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">
            {status?.maskedClientCode
              ? `${status.maskedClientCode} · ${status.persistenceMode === 'FIRESTORE_AND_TMP' ? 'Cloud + Enc' : status.persistenceMode === 'ENCRYPTED_TMP' ? 'Encrypted' : 'Memory'}`
              : 'Not Linked'}
          </div>
        </div>
        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">24-Hour Sync / Scrips</div>
          <div className="mt-2 text-sm font-medium font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">
            {status?.connected
              ? `${formatSyncRemaining(liveRemainingSec)} left · ${status.scripMasterCount.toLocaleString('en-IN')} scrips`
              : '24h Encrypted Window Ready'}
          </div>
        </div>
      </div>

      {/* Interactive Session Control & Secret Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="steep-panel p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E7E8EA] dark:border-white/[0.05]">
            <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7] flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#777B86] dark:text-[#A0A0A0]" />
              <span>24-Hour SmartAPI Session Sync</span>
            </h2>
            <span className="text-xs text-[#777B86] dark:text-[#898989] font-mono-tabular">
              {status?.connected ? '24h Sync Active' : 'Session Inactive'}
            </span>
          </div>

          {actionError && (
            <div className="p-3.5 border border-red-200 dark:border-red-500/30 rounded-[16px] bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
              {actionError}
            </div>
          )}

          {actionSuccess && (
            <div className="p-3.5 border border-emerald-200 dark:border-emerald-500/30 rounded-[16px] bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {status?.lastError && !actionError && (
            <div className="p-3.5 border border-amber-200 dark:border-amber-500/30 rounded-[16px] bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
              Last gateway notice: {status.lastError}
            </div>
          )}

          {!isSignedIn ? (
            <div className="space-y-3 text-xs text-[#777B86] dark:text-[#A0A0A0]">
              <p>
                Sign in with your Platform Admin account to activate or disconnect the server-side Angel One live session.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="steep-pill-primary px-5 py-2.5 text-xs font-medium"
              >
                Sign In with Google
              </button>
            </div>
          ) : userRole !== 'admin' ? (
            <div className="p-4 border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212] text-xs text-[#777B86] dark:text-[#A0A0A0] space-y-3">
              <div className="flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#777B86] dark:text-[#898989]" />
                <span>
                  Signed in as <strong className="text-[#17191C] dark:text-[#E7E7E7]">{userEmail || 'Unknown'}</strong> (role:{' '}
                  <strong className="text-[#17191C] dark:text-[#E7E7E7]">{userRole}</strong>). Only the designated Platform Admin can
                  unlock or disconnect the shared Angel One SmartAPI session. Live fallback and research modules remain fully active.
                </span>
              </div>
              {onResyncProfile && (
                <button
                  type="button"
                  onClick={() => onResyncProfile()}
                  className="steep-pill-ghost px-3.5 py-1.5 text-xs font-medium"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-sync Admin Role</span>
                </button>
              )}
            </div>
          ) : status?.connected ? (
            <div className="space-y-4 text-xs">
              <div className="p-4 border border-emerald-200 dark:border-emerald-500/25 rounded-[16px] bg-emerald-50/40 dark:bg-emerald-950/15 space-y-1.5 font-mono-tabular">
                <div className="text-emerald-800 dark:text-emerald-300 font-sans font-medium">
                  24-Hour Angel One SmartAPI Session Synchronized
                </div>
                <div className="text-[#777B86] dark:text-[#A0A0A0]">
                  Linked At: {status.connectedAt ? new Date(status.connectedAt).toLocaleString('en-IN') : '—'}
                </div>
                <div className="text-[#777B86] dark:text-[#A0A0A0]">
                  24h Window Ends: {status.sessionExpiresAt ? new Date(status.sessionExpiresAt).toLocaleString('en-IN') : '—'} ({formatSyncRemaining(liveRemainingSec)} left)
                </div>
                <div className="text-[#777B86] dark:text-[#A0A0A0]">
                  Silent Auto-Renew: {status.autoRenewEnabled ? 'Enabled' : 'Manual TOTP'} · Renewals: {status.renewalCount ?? 0} · Scrips: {status.scripMasterCount.toLocaleString('en-IN')}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleRenewSession}
                  disabled={submitting}
                  className="steep-pill-ghost px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
                  <span>Silent Renew Token</span>
                </button>
                <button
                  type="button"
                  onClick={handleRefreshScrips}
                  disabled={submitting}
                  className="steep-pill-ghost px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
                  <span>Reload Scrip Master</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 rounded-full hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Disconnect Session</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleTotpConnect} className="space-y-4">
              <p className="text-xs text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">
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
                  className="w-48 px-4 py-2 text-sm font-mono-tabular tracking-widest border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none focus:ring-2 focus:ring-white/20"
                />
                <button
                  type="submit"
                  disabled={submitting || !status?.configured}
                  className="steep-pill-primary px-5 py-2 text-xs font-medium disabled:opacity-50"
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
        <div className="steep-panel p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E7E8EA] dark:border-white/[0.05]">
            <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7]">
              Server Secrets Readiness Checklist
            </h2>
            <span className="text-xs text-[#777B86] dark:text-[#898989]">Zero client exposure</span>
          </div>

          <div className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
            {ANGEL_SECRET_VARS.map((item) => {
              const isConfigured = status?.configuredKeys.includes(item.name) ?? false;
              return (
                <div key={item.name} className="py-3 flex items-start justify-between gap-3 text-xs">
                  <div>
                    <div className="font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7]">
                      {item.name}
                      {item.optional && (
                        <span className="ml-1.5 font-sans font-normal text-[#777B86] dark:text-[#898989]">(optional)</span>
                      )}
                    </div>
                    <div className="text-[#777B86] dark:text-[#898989] mt-0.5">{item.hint}</div>
                  </div>
                  <span
                    className={`font-medium shrink-0 ${
                      isConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.optional
                          ? 'text-[#777B86] dark:text-[#898989]'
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
      <div className="steep-panel p-6 space-y-4">
        <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7]">
          Step-by-Step Guide: Connecting Your Angel One SmartAPI Account
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="border border-[#E7E8EA] dark:border-white/[0.06] bg-white dark:bg-[#121212] rounded-[16px] p-4 space-y-1.5">
            <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">01. Create SmartAPI App</div>
            <p className="text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">
              Sign in at <strong className="text-[#17191C] dark:text-[#E7E7E7]">smartapi.angelbroking.com</strong>, create a Market Data / Trading app under{' '}
              <strong className="text-[#17191C] dark:text-[#E7E7E7]">My Profile → Create an app</strong>, and copy your <strong className="text-[#17191C] dark:text-[#E7E7E7]">API Key</strong>.
            </p>
          </div>
          <div className="border border-[#E7E8EA] dark:border-white/[0.06] bg-white dark:bg-[#121212] rounded-[16px] p-4 space-y-1.5">
            <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">02. Enable TOTP &amp; Save Secret</div>
            <p className="text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">
              Visit <strong className="text-[#17191C] dark:text-[#E7E7E7]">smartapi.angelbroking.com/enable-totp</strong>, scan the QR into your authenticator app, or copy
              the Base32 <strong className="text-[#17191C] dark:text-[#E7E7E7]">Secret Key</strong> for hands-free automatic daily sessions.
            </p>
          </div>
          <div className="border border-[#E7E8EA] dark:border-white/[0.06] bg-white dark:bg-[#121212] rounded-[16px] p-4 space-y-1.5">
            <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">03. Add Server Secrets</div>
            <p className="text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">
              Open AI Studio <strong className="text-[#17191C] dark:text-[#E7E7E7]">Settings → Secrets</strong> and add{' '}
              <span className="font-mono-tabular">ANGEL_API_KEY</span>,{' '}
              <span className="font-mono-tabular">ANGEL_CLIENT_CODE</span>,{' '}
              <span className="font-mono-tabular">ANGEL_PIN</span>, and optionally{' '}
              <span className="font-mono-tabular">ANGEL_TOTP_SECRET</span>.
            </p>
          </div>
          <div className="border border-[#E7E8EA] dark:border-white/[0.06] bg-white dark:bg-[#121212] rounded-[16px] p-4 space-y-1.5">
            <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">04. Connect Live Hybrid Feed</div>
            <p className="text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">
              Click <strong className="text-[#17191C] dark:text-[#E7E7E7]">Connect Daily Session</strong> (or let <span className="font-mono-tabular">ANGEL_TOTP_SECRET</span>{' '}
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
      <div className="steep-panel p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">
            5-Level Exchange Order Book Depth {symbol ? `· ${symbol}` : ''}
          </h3>
          <p className="text-xs text-[#777B86] dark:text-[#898989]">
            Order-book bid/ask ladders and circuit limits activate automatically once Angel One SmartAPI is
            connected. ERIK continues computing technicals and fundamentals via Yahoo adjusted history.
          </p>
        </div>
        {onOpenAngelGuide && (
          <button
            type="button"
            onClick={onOpenAngelGuide}
            className="steep-pill-ghost px-4 py-2 text-xs font-medium"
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
    <div className="steep-panel p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E7E8EA] dark:border-white/[0.05]">
        <div>
          <h3 className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">
            5-Level Order Book Depth · {depth.tradingSymbol} ({depth.exchangeSegment.toUpperCase()})
          </h3>
          <div className="text-xs text-[#777B86] dark:text-[#898989] mt-0.5 font-mono-tabular">
            Spread: {depth.spreadInr !== null ? `₹${depth.spreadInr.toFixed(2)} (${depth.spreadBps} bps)` : '—'}
            {depth.lowerCircuitLimit !== null && depth.upperCircuitLimit !== null
              ? ` · Circuits ₹${depth.lowerCircuitLimit.toFixed(2)} – ₹${depth.upperCircuitLimit.toFixed(2)}`
              : ''}
          </div>
        </div>
        <div className="text-xs font-mono-tabular text-[#777B86] dark:text-[#898989]">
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
        <div className="h-2 w-full rounded-full overflow-hidden flex bg-[#E7E8EA] dark:bg-white/[0.08]">
          <div className="bg-emerald-600 dark:bg-emerald-500 h-full" style={{ width: `${buyPct}%` }} />
          <div className="bg-red-600 dark:bg-red-500 h-full" style={{ width: `${sellPct}%` }} />
        </div>
      </div>

      {/* 5-Level Ladder Table */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="overflow-x-auto border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E7E8EA] dark:border-white/[0.06] text-[#777B86] dark:text-[#898989]">
                <th className="text-left py-2.5 px-3 font-medium">Bid Qty</th>
                <th className="text-right py-2.5 px-2 font-medium">Orders</th>
                <th className="text-right py-2.5 px-3 font-medium">Bid Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05] font-mono-tabular">
              {depth.bids.map((b, i) => (
                <tr key={i} className="relative">
                  <td className="py-1.5 px-3 text-[#17191C] dark:text-[#E7E7E7]">
                    {b.quantity.toLocaleString('en-IN')}
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#777B86] dark:text-[#898989]">{b.orders}</td>
                  <td className="py-1.5 px-3 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                    ₹{b.price.toFixed(2)}
                  </td>
                </tr>
              ))}
              {depth.bids.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 px-3 text-center text-[#777B86] dark:text-[#898989]">
                    No active bid levels returned
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E7E8EA] dark:border-white/[0.06] text-[#777B86] dark:text-[#898989]">
                <th className="text-left py-2.5 px-3 font-medium">Ask Price</th>
                <th className="text-right py-2.5 px-2 font-medium">Orders</th>
                <th className="text-right py-2.5 px-3 font-medium">Ask Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05] font-mono-tabular">
              {depth.asks.map((a, i) => {
                const widthPct = Math.round((a.quantity / maxRowQty) * 100);
                return (
                  <tr key={i} title={`Depth share: ${widthPct}% of peak level`}>
                    <td className="py-1.5 px-3 font-semibold text-red-700 dark:text-red-400">
                      ₹{a.price.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-2 text-right text-[#777B86] dark:text-[#898989]">{a.orders}</td>
                    <td className="py-1.5 px-3 text-right text-[#17191C] dark:text-[#E7E7E7]">
                      {a.quantity.toLocaleString('en-IN')}
                    </td>
                  </tr>
                );
              })}
              {depth.asks.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 px-3 text-center text-[#777B86] dark:text-[#898989]">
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
