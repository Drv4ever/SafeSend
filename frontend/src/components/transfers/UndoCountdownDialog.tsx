import React from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Undo2, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface UndoCountdownDialogProps {
  transaction: any | null;
  countdown: number | null;
  onClose: () => void;
  onTransactionCancelled: (updatedTx: any) => void;
}

export const UndoCountdownDialog: React.FC<UndoCountdownDialogProps> = ({
  transaction,
  countdown,
  onClose,
  onTransactionCancelled,
}) => {
  const { token, refreshProfile } = useAuth();
  const [isCancelling, setIsCancelling] = React.useState(false);

  if (!transaction) return null;

  const totalDuration = transaction.holdDurationSec || 60;
  const currentSeconds = countdown !== null ? countdown : totalDuration;
  const progressPercent = Math.max(0, Math.min(100, (currentSeconds / totalDuration) * 100));

  const handleUndo = async () => {
    if (!token || !transaction) return;
    setIsCancelling(true);

    try {
      const res = await fetch(apiUrl(`/transfer/${transaction.id}/cancel`), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      const data = await res.json();
      if (res.ok) {
        onTransactionCancelled(data.transaction);
        refreshProfile();
        toast.success('Transfer undone! Held funds refunded back to your wallet.');
      } else {
        toast.error(data.error || 'Failed to cancel transfer');
      }
    } catch (err: any) {
      toast.error('Network connection error');
    } finally {
      setIsCancelling(false);
    }
  };

  const isPending = transaction.status === 'PENDING';
  const isCompleted = transaction.status === 'COMPLETED';
  const isCancelled = transaction.status === 'CANCELLED';

  return (
    <Dialog open={Boolean(transaction)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md text-center">
        {isPending && (
          <div className="space-y-6 py-2" aria-live="polite">
            <DialogHeader className="items-center text-center">
              <Badge variant="outline" className="gap-1.5 px-3 py-1 text-xs font-semibold">
                <Clock className="w-3.5 h-3.5 text-primary animate-pulse" aria-hidden="true" />
                <span>Undo Window Active</span>
              </Badge>
              <DialogTitle className="text-xl font-extrabold mt-3">Holding Payment</DialogTitle>
              <DialogDescription className="text-xs max-w-xs mx-auto">
                Funds are temporarily locked in escrow. You can reverse this transfer before the timer runs out.
              </DialogDescription>
            </DialogHeader>

            {/* Circular Countdown SVG Animation */}
            <div className="relative w-28 h-28 mx-auto flex items-center justify-center">
              <svg className="w-full h-full transform -rotate-90">
                <circle
                  cx="56"
                  cy="56"
                  r="48"
                  className="stroke-muted"
                  strokeWidth="6"
                  fill="transparent"
                />
                <circle
                  cx="56"
                  cy="56"
                  r="48"
                  className="stroke-primary transition-all duration-1000 ease-linear"
                  strokeWidth="6"
                  strokeDasharray="301.59"
                  strokeDashoffset={301.59 - (301.59 * progressPercent) / 100}
                  strokeLinecap="round"
                  fill="transparent"
                />
              </svg>
              <div className="absolute flex flex-col items-center">
                <span className="text-3xl font-black">{currentSeconds}</span>
                <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Sec left</span>
              </div>
            </div>

            {/* Transfer Summary */}
            <div className="bg-muted/50 p-4 rounded-xl border text-sm space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Transfer Amount</span>
                <span>Recipient</span>
              </div>
              <div className="flex items-center justify-between font-bold">
                <span className="text-base text-foreground">₹{Number(transaction.amount).toLocaleString('en-IN')}</span>
                <span className="text-xs text-foreground truncate max-w-[180px]">{transaction.receiver.name}</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-2">
              <Button
                variant="destructive"
                onClick={handleUndo}
                disabled={isCancelling}
                className="w-full gap-2 font-bold py-5 rounded-xl text-xs"
              >
                <Undo2 className="w-4 h-4" />
                <span>{isCancelling ? 'Reversing...' : 'Undo & Refund Now'}</span>
              </Button>
              <Button
                variant="ghost"
                onClick={onClose}
                className="w-full text-xs text-muted-foreground hover:text-foreground"
              >
                Close (Settles automatically in background)
              </Button>
            </div>
          </div>
        )}

        {isCompleted && (
          <div className="space-y-6 py-4" aria-live="polite">
            <div className="w-16 h-16 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <div className="space-y-1.5">
              <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400 border-emerald-500/30">
                Settled Successfully
              </Badge>
              <DialogTitle className="text-xl font-bold">Payment Captured</DialogTitle>
              <DialogDescription className="text-xs">
                ₹{Number(transaction.amount).toLocaleString('en-IN')} has been captured to {transaction.receiver.name}'s wallet. Double-entry ledger rows generated.
              </DialogDescription>
            </div>
            <Button onClick={onClose} className="rounded-xl text-xs w-full">
              Back to Dashboard
            </Button>
          </div>
        )}

        {isCancelled && (
          <div className="space-y-6 py-4" aria-live="polite">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-10 h-10" />
            </div>
            <div className="space-y-1.5">
              <Badge variant="outline" className="text-amber-600 dark:text-amber-400 border-amber-500/30">
                Transfer Cancelled
              </Badge>
              <DialogTitle className="text-xl font-bold">Funds Refunded</DialogTitle>
              <DialogDescription className="text-xs">
                Your transfer of ₹{Number(transaction.amount).toLocaleString('en-IN')} was undone. Funds have returned to your available balance.
              </DialogDescription>
            </div>
            <Button variant="outline" onClick={onClose} className="rounded-xl text-xs w-full">
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
