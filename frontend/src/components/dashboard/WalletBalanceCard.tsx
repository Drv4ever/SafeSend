import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  RotateCcw,
  ShieldCheck,
  UserCheck,
  AlertCircle,
  Eye,
  EyeOff,
  Send,
  SlidersHorizontal,
  CheckCircle2,
} from 'lucide-react';

interface WalletBalanceCardProps {
  onRefresh?: () => Promise<void>;
  onOpenSend?: () => void;
  onOpenSafety?: () => void;
}

export const WalletBalanceCard: React.FC<WalletBalanceCardProps> = ({
  onRefresh,
  onOpenSend,
  onOpenSafety,
}) => {
  const { user, refreshProfile } = useAuth();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hideBalance, setHideBalance] = useState(false);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh();
      } else {
        await refreshProfile();
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  if (!user) return null;

  const ledgerMatches =
    user.auditBalance === undefined || Math.abs(user.auditBalance - user.balance) < 0.01;

  return (
    <div className="space-y-3">
      {/* YONO / Paytm style hero wallet card */}
      <div className="bank-card-gradient relative overflow-hidden rounded-2xl p-5 sm:p-6 text-white shadow-lg shadow-[#002970]/20">
        {/* Subtle decorative rings */}
        <div
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full border border-white/10 bg-white/5"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -right-4 -bottom-16 h-40 w-40 rounded-full border border-white/10"
          aria-hidden="true"
        />

        <div className="relative space-y-5">
          {/* Card top bar */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-widest text-white/75">
                  SafeSend Savings Wallet
                </span>
                {user.auditBalance !== undefined && (
                  ledgerMatches ? (
                    <Badge className="bg-emerald-400/20 hover:bg-emerald-400/20 text-emerald-200 border border-emerald-300/30 text-[10px] py-0 px-2 gap-1 font-semibold">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      <span>Ledger Verified</span>
                    </Badge>
                  ) : (
                    <Badge className="bg-amber-400/20 hover:bg-amber-400/20 text-amber-100 border border-amber-300/30 text-[10px] py-0 px-2 font-semibold">
                      Settled: ₹{user.auditBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </Badge>
                  )
                )}
              </div>
              <p className="text-xs text-white/70 mt-0.5 truncate">{user.email}</p>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setHideBalance((prev) => !prev)}
                aria-label={hideBalance ? 'Show balance' : 'Hide balance'}
                className="h-8 w-8 rounded-full text-white/80 hover:text-white hover:bg-white/15"
              >
                {hideBalance ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={handleRefresh}
                disabled={isRefreshing}
                aria-label="Refresh wallet balance"
                className="h-8 w-8 rounded-full text-white/80 hover:text-white hover:bg-white/15"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          {/* Balance readout */}
          <div className="space-y-1" aria-live="polite">
            <span className="text-xs font-medium text-white/75 block">Available Balance</span>
            <div className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums-money">
              {hideBalance
                ? '₹ • • • • • •'
                : `₹${user.balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </div>
          </div>

          {/* Primary card CTA row */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {onOpenSend && (
              <Button
                size="sm"
                onClick={onOpenSend}
                className="rounded-full bg-white text-[#002970] hover:bg-white/90 font-bold text-xs gap-1.5 px-4 shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send Money</span>
              </Button>
            )}
            {onOpenSafety && (
              <Button
                size="sm"
                variant="ghost"
                onClick={onOpenSafety}
                className="rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/20 font-semibold text-xs gap-1.5 px-4"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Manage Limits</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Compact safety snapshot row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border shadow-sm">
          <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 shrink-0">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-muted-foreground block">Undo Shield Limit</span>
            <span className="font-bold text-sm tabular-nums-money block">
              ₹{user.safetyLimit.toLocaleString('en-IN')}
            </span>
            <span className="text-[10px] text-muted-foreground block">Above this → Nominee approval</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSafety}
          className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border shadow-sm text-left hover:border-primary/40 transition-colors"
        >
          <div
            className={`p-2.5 rounded-xl shrink-0 ${
              user.nominee
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
            }`}
          >
            {user.nominee ? (
              <UserCheck className="w-4 h-4" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">Nominee Guardian</span>
              <Badge
                variant="outline"
                className={`text-[9px] py-0 px-1.5 font-semibold ${
                  user.nominee
                    ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : 'border-amber-500/30 text-amber-600 dark:text-amber-400'
                }`}
              >
                {user.nominee ? 'Active' : 'Setup'}
              </Badge>
            </div>
            <span className="font-bold text-sm block truncate">
              {user.nominee ? user.nominee.name : 'Add a trusted guardian'}
            </span>
            <span className="text-[10px] text-muted-foreground block truncate">
              {user.nominee ? user.nominee.email : 'Required for flagged or high-value transfers'}
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};
