import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Wallet, RotateCcw, ShieldCheck, UserCheck, AlertCircle } from 'lucide-react';

interface WalletBalanceCardProps {
  onRefresh?: () => Promise<void>;
}

export const WalletBalanceCard: React.FC<WalletBalanceCardProps> = ({ onRefresh }) => {
  const { user, refreshProfile } = useAuth();
  const [isRefreshing, setIsRefreshing] = useState(false);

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

  return (
    <Card className="overflow-hidden border shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-primary" aria-hidden="true" />
          <CardTitle className="text-sm font-semibold tracking-wide">Wallet Balance</CardTitle>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={isRefreshing}
          aria-label="Refresh wallet balance"
          className="rounded-full h-8 w-8 text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
        </Button>
      </CardHeader>

      <CardContent className="space-y-6 pt-2">
        {/* Main numeric balance */}
        <div className="space-y-1.5" aria-live="polite">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <CardDescription className="text-xs font-medium">Available Balance</CardDescription>
            {user.auditBalance !== undefined && (
              Math.abs(user.auditBalance - user.balance) < 0.01 ? (
                <Badge
                  variant="outline"
                  className="text-[10px] py-0 px-2 gap-1 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-medium"
                >
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  <span>Ledger Verified</span>
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="text-[10px] py-0 px-2 gap-1 border-amber-500/30 text-amber-600 dark:text-amber-400 font-medium"
                >
                  <span>Settled Ledger: ₹{user.auditBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </Badge>
              )
            )}
          </div>
          <div className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            ₹{user.balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>

        {/* Protection Limits & Nominee Meta */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t">
          {/* Safety Limit */}
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-muted/50 border">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 text-xs">
              <span className="text-muted-foreground block font-medium">Reversible Safety Limit</span>
              <span className="font-bold block text-foreground">₹{user.safetyLimit.toLocaleString('en-IN')}</span>
              <span className="text-[11px] text-muted-foreground block">Transfers under this get Undo Shield</span>
            </div>
          </div>

          {/* Nominee Status */}
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-muted/50 border">
            {user.nominee ? (
              <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-0.5 text-xs overflow-hidden">
              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground font-medium">Nominee Guardian</span>
                <Badge variant={user.nominee ? 'secondary' : 'destructive'} className="text-[10px] py-0 px-1.5 font-normal">
                  {user.nominee ? 'Configured' : 'Missing'}
                </Badge>
              </div>
              <span className="font-semibold block truncate text-foreground">
                {user.nominee ? user.nominee.name : 'None Assigned'}
              </span>
              <span className="text-[11px] text-muted-foreground block truncate">
                {user.nominee ? user.nominee.email : 'Required for transfers over limit'}
              </span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
