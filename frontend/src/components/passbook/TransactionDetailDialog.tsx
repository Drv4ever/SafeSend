import React, { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { BookOpen, AlertCircle } from 'lucide-react';
import { apiUrl } from '@/lib/api';

interface TransactionDetailDialogProps {
  transactionId: string | null;
  onClose: () => void;
}

export const TransactionDetailDialog: React.FC<TransactionDetailDialogProps> = ({
  transactionId,
  onClose,
}) => {
  const { token } = useAuth();
  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!transactionId || !token) {
      setDetail(null);
      setError('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(apiUrl(`/transactions/${transactionId}`), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load transaction details');
        if (!cancelled) setDetail(data.transaction);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err.message || 'Network error loading details');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [transactionId, token]);

  return (
    <Dialog open={Boolean(transactionId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
            </div>
            <DialogTitle className="text-base font-bold">Transaction &amp; Ledger Detail</DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            Audit metadata and double-entry ledger entries recorded for this transfer.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="py-8 text-center text-xs text-muted-foreground">
            Loading ledger audit entries...
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 p-3 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && detail && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-muted/50 border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Amount</span>
                <span className="font-black text-base">
                  ₹{Number(detail.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Status</span>
                <Badge variant="outline" className="text-[10px]">{detail.status}</Badge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">From</span>
                <span className="font-medium truncate">{detail.sender.name} ({detail.sender.email})</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">To</span>
                <span className="font-medium truncate">{detail.receiver.name} ({detail.receiver.email})</span>
              </div>
              {detail.reason && (
                <div className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">Note / Flag</span>
                  <span className="text-right font-medium">{detail.reason}</span>
                </div>
              )}
              {detail.recallReason && (
                <div className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">Recall Reason</span>
                  <span className="text-right italic">"{detail.recallReason}"</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground shrink-0">Idempotency Key</span>
                <code className="text-[10px] bg-background px-1.5 py-0.5 rounded border truncate max-w-[240px]">
                  {detail.idempotencyKey}
                </code>
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs">Double-Entry Ledger Rows</span>
                <span className="text-[11px] text-muted-foreground">
                  {detail.ledgerEntries?.length || 0} entr{(detail.ledgerEntries?.length || 0) === 1 ? 'y' : 'ies'}
                </span>
              </div>

              {!detail.ledgerEntries || detail.ledgerEntries.length === 0 ? (
                <p className="text-[11px] text-muted-foreground bg-muted/40 p-3 rounded-xl border">
                  No ledger rows yet. Ledger entries are written atomically only when funds settle (capture) or reverse (recall accepted).
                </p>
              ) : (
                <div className="rounded-xl border divide-y overflow-hidden">
                  {detail.ledgerEntries.map((entry: any) => (
                    <div key={entry.id} className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${
                            entry.type === 'CREDIT'
                              ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                              : 'border-amber-500/30 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {entry.type}
                        </Badge>
                        <span className="text-muted-foreground truncate">
                          {entry.userId === detail.senderId ? detail.sender.name : detail.receiver.name}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-bold block">
                          ₹{Number(entry.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Bal after: ₹{Number(entry.balanceAfter).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
