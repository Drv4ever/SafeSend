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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { RotateCcw, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface RecallDialogProps {
  transaction: any | null;
  onClose: () => void;
  onRecallSuccess: (updatedTx: any) => void;
}

export const RecallDialog: React.FC<RecallDialogProps> = ({
  transaction,
  onClose,
  onRecallSuccess,
}) => {
  const { token } = useAuth();
  const [reason, setReason] = useState('Sent to wrong contact by mistake');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (!transaction) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const res = await fetch(apiUrl(`/transfer/${transaction.id}/recall`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: reason.trim() }),
      });

      const data = await res.json();
      if (res.ok) {
        onRecallSuccess(data.transaction);
        toast.info('Recall request submitted! The recipient has been prompted for a 1-tap return.');
        onClose();
      } else {
        setErrorMessage(data.error || 'Failed to submit recall request');
      }
    } catch (err: any) {
      setErrorMessage('Network connection error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(transaction)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <RotateCcw className="w-4 h-4" />
            </div>
            <DialogTitle className="text-base font-bold">Request Return / Recall</DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            This transfer has already settled. A formal recall notification will be sent to{' '}
            <span className="font-semibold text-foreground">{transaction.receiver.name}</span> requesting voluntary refund under banking error protocols.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {errorMessage && (
            <Alert variant="destructive" className="py-2.5">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
            </Alert>
          )}

          <div className="p-3 rounded-xl bg-muted/50 border text-xs space-y-1">
            <div className="flex justify-between text-muted-foreground">
              <span>Settled Amount</span>
              <span>Recipient Email</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>₹{Number(transaction.amount).toLocaleString('en-IN')}</span>
              <span className="truncate max-w-[200px]">{transaction.receiver.email}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="recallReason" className="text-xs font-semibold">
              Reason for Recall Request
            </Label>
            <Input
              id="recallReason"
              required
              minLength={3}
              maxLength={300}
              placeholder="e.g. Mistyped recipient contact number"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="text-xs rounded-xl"
            />
            <p className="text-[11px] text-muted-foreground">
              Under Section 72 contract provisions, retaining accidental funds is unlawful.
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !reason.trim()}
              className="rounded-xl text-xs font-bold"
            >
              {isSubmitting ? 'Sending Request...' : 'Send Recall Request'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
