import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

import { RotateCcw, Check, X, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface RecallResponseDialogProps {
  transaction: any | null;
  onClose: () => void;
  onRecallResolved: (updatedTx: any) => void;
}

export const RecallResponseDialog: React.FC<RecallResponseDialogProps> = ({
  transaction,
  onClose,
  onRecallResolved,
}) => {
  const { token, refreshProfile } = useAuth();
  const [isProcessing, setIsProcessing] = useState(false);

  if (!transaction) return null;

  const handleAccept = async () => {
    if (!token) return;
    setIsProcessing(true);

    try {
      const res = await fetch(apiUrl(`/transfer/${transaction.id}/recall/accept`), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      const data = await res.json();
      if (res.ok) {
        onRecallResolved(data.transaction);
        refreshProfile();
        toast.success('Funds voluntarily refunded to sender.');
        onClose();
      } else {
        toast.error(data.error || 'Failed to refund transfer');
      }
    } catch (err) {
      toast.error('Network connection error');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!token) return;
    setIsProcessing(true);

    try {
      const res = await fetch(apiUrl(`/transfer/${transaction.id}/recall/reject`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: 'Declined by recipient' }),
      });

      const data = await res.json();
      if (res.ok) {
        onRecallResolved(data.transaction);
        toast.info('Recall request declined.');
        onClose();
      } else {
        toast.error(data.error || 'Failed to decline request');
      }
    } catch (err) {
      toast.error('Network connection error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <Dialog open={Boolean(transaction)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <RotateCcw className="w-4 h-4" />
            </div>
            <DialogTitle className="text-base font-bold">Sender Requested Recall</DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            <span className="font-semibold text-foreground">{transaction.sender.name}</span> reported that a payment sent to you was a mistake.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* Transfer Details Card */}
          <div className="p-4 rounded-xl bg-muted/50 border space-y-2 text-xs">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Amount Claimed</span>
              <span className="font-extrabold text-base text-foreground">
                ₹{Number(transaction.amount).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex justify-between items-center text-muted-foreground">
              <span>Sender</span>
              <span className="font-medium text-foreground">{transaction.sender.name}</span>
            </div>
          </div>

          {/* Stated Reason */}
          <div className="p-3 rounded-xl border bg-amber-500/5 border-amber-500/20 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Sender's Reason:</span>
            </div>
            <p className="text-muted-foreground italic">"{transaction.recallReason || 'Mistyped recipient'}"</p>
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleReject}
              disabled={isProcessing}
              className="rounded-xl text-xs flex-1 gap-1.5 text-muted-foreground hover:text-destructive"
            >
              <X className="w-3.5 h-3.5" />
              <span>Decline Return</span>
            </Button>
            <Button
              type="button"
              onClick={handleAccept}
              disabled={isProcessing}
              className="rounded-xl text-xs font-bold flex-1 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isProcessing ? 'Authorizing...' : 'Authorize Refund (₹' + Number(transaction.amount).toLocaleString('en-IN') + ')'}</span>
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
};
