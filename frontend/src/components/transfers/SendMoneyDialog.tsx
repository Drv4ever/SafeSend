import React, { useState, useEffect } from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Clock, ShieldCheck, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface SendMoneyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTransferSuccess: (transaction: any) => void;
  initialEmail?: string;
}

export const SendMoneyDialog: React.FC<SendMoneyDialogProps> = ({
  open,
  onOpenChange,
  onTransferSuccess,
  initialEmail = '',
}) => {
  const { user, token, refreshProfile } = useAuth();
  const [recipientEmail, setRecipientEmail] = useState(initialEmail);

  useEffect(() => {
    if (open) {
      setRecipientEmail(initialEmail);
      setErrorMessage('');
    }
  }, [open, initialEmail]);
  const [amount, setAmount] = useState('');
  const [holdDurationSec, setHoldDurationSec] = useState('60');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const numAmount = Number(amount) || 0;
  const isOverLimit = user ? numAmount > user.safetyLimit : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const idempotencyKey = crypto.randomUUID();
      const res = await fetch(apiUrl('/transfer'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          receiverEmail: recipientEmail.trim(),
          amount: Number(amount),
          idempotencyKey,
          holdDurationSec: Number(holdDurationSec),
        }),
      });

      const data = await res.json();

      if (res.ok) {
        onTransferSuccess(data.transaction);
        onOpenChange(false);
        setRecipientEmail('');
        setAmount('');
        setHoldDurationSec('60');
        refreshProfile();

        if (data.transaction.status === 'PENDING') {
          toast.info(`Transfer initiated! ${holdDurationSec}s Undo Shield active.`);
        } else if (data.transaction.status === 'REQUIRES_APPROVAL') {
          toast.warning('Transfer requires approval from your Nominee Guardian.');
        }
      } else {
        setErrorMessage(data.error || 'Failed to initiate transfer');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Connection error to payment server');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">Send Money</DialogTitle>
          <DialogDescription className="text-xs">
            Send securely. Transfers within your safety limit receive an instant reversible hold.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {errorMessage && (
            <Alert variant="destructive" className="py-2.5">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
            </Alert>
          )}

          {/* Recipient Email */}
          <div className="space-y-1.5">
            <Label htmlFor="recipientEmail" className="text-xs font-semibold">
              Recipient Email Address
            </Label>
            <Input
              id="recipientEmail"
              type="email"
              required
              placeholder="user@example.com"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              className="text-sm rounded-xl"
            />
          </div>

          {/* Amount */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="amount" className="text-xs font-semibold">
                Amount (₹)
              </Label>
              {user && (
                <span className="text-[11px] text-muted-foreground">
                  Available: ₹{user.balance.toLocaleString('en-IN')}
                </span>
              )}
            </div>
            <Input
              id="amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="text-sm font-semibold rounded-xl"
            />
          </div>

          {/* Configurable Hold Duration Window */}
          <div className="space-y-1.5">
            <Label htmlFor="holdDuration" className="text-xs font-semibold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-primary" />
              <span>Safe Hold Window</span>
            </Label>
            <Select value={holdDurationSec} onValueChange={setHoldDurationSec}>
              <SelectTrigger id="holdDuration" className="rounded-xl text-xs">
                <SelectValue placeholder="Select hold window" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="60">60 Seconds (Default Undo Shield)</SelectItem>
                <SelectItem value="300">5 Minutes (Extended Typo Buffer)</SelectItem>
                <SelectItem value="3600">1 Hour (New Contact Cooling Window)</SelectItem>
                <SelectItem value="86400">24 Hours (Marketplace / High Value Hold)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              You can cancel and refund this transfer at any time before the window expires.
            </p>
          </div>

          {/* Dynamic Limit Alert */}
          {isOverLimit && (
            <Alert className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 py-2.5">
              <ShieldCheck className="h-4 w-4" />
              <AlertDescription className="text-xs">
                Amount exceeds your safety limit (₹{user?.safetyLimit.toLocaleString('en-IN')}). This transfer will require your nominee's approval.
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !amount || Number(amount) <= 0}
              className="rounded-xl text-xs font-bold"
            >
              {isSubmitting ? 'Processing Hold...' : 'Pay with Shield'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
