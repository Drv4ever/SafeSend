import React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ArrowDownLeft, Clock } from 'lucide-react';

interface IncomingPaymentBannerProps {
  transaction: any | null;
  secondsLeft: number | null;
}

export const IncomingPaymentBanner: React.FC<IncomingPaymentBannerProps> = ({
  transaction,
  secondsLeft,
}) => {
  if (!transaction || transaction.status !== 'PENDING') return null;

  return (
    <Alert 
      className="border-primary/30 bg-primary/5 shadow-sm rounded-2xl flex items-start gap-3 p-4"
      aria-live="polite"
    >
      <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0 mt-0.5">
        <ArrowDownLeft className="w-5 h-5" aria-hidden="true" />
      </div>
      <div className="flex-1 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <AlertTitle className="text-sm font-bold flex items-center gap-2">
            <span>Incoming Transfer Pending</span>
            <Badge variant="outline" className="text-[10px] py-0 px-1.5 gap-1">
              <Clock className="w-3 h-3 text-primary animate-pulse" />
              <span>{secondsLeft !== null ? `${secondsLeft}s` : 'Holding'}</span>
            </Badge>
          </AlertTitle>
        </div>
        <AlertDescription className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{transaction.sender.name}</span> is transferring{' '}
          <span className="font-bold text-foreground">₹{Number(transaction.amount).toLocaleString('en-IN')}</span>{' '}
          to your wallet. Funds are currently held in escrow and will auto-capture when the sender's undo window expires.
        </AlertDescription>
      </div>
    </Alert>
  );
};
