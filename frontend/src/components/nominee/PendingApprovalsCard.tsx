import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ShieldAlert, Check, X, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface PendingApprovalsCardProps {
  realtimeApprovalTx?: any | null;
  onApprovalResolved: () => void;
}

export const PendingApprovalsCard: React.FC<PendingApprovalsCardProps> = ({
  realtimeApprovalTx,
  onApprovalResolved,
}) => {
  const { token, refreshProfile } = useAuth();
  const [pendingList, setPendingList] = useState<any[]>([]);
  const [loadingTxId, setLoadingTxId] = useState<string | null>(null);

  // Fetch pending approvals on mount (Solves the offline nominee problem!)
  const fetchPendingApprovals = async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/transfers/pending-approvals'), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setPendingList(data.pendingApprovals || []);
      }
    } catch (err) {
      console.error('Failed to fetch pending approvals:', err);
    }
  };

  useEffect(() => {
    fetchPendingApprovals();
  }, [token, realtimeApprovalTx]);

  const handleApprove = async (txId: string) => {
    if (!token) return;
    setLoadingTxId(txId);
    try {
      const res = await fetch(apiUrl(`/transfer/${txId}/approve`), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        toast.success('Transfer approved! Funds captured to recipient.');
        fetchPendingApprovals();
        refreshProfile();
        onApprovalResolved();
      } else {
        toast.error(data.error || 'Failed to approve');
      }
    } catch (err: any) {
      toast.error('Network connection error');
    } finally {
      setLoadingTxId(null);
    }
  };

  const handleReject = async (txId: string) => {
    if (!token) return;
    setLoadingTxId(txId);
    try {
      const res = await fetch(apiUrl(`/transfer/${txId}/reject`), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        toast.info('Transfer rejected and held funds refunded.');
        fetchPendingApprovals();
        refreshProfile();
        onApprovalResolved();
      } else {
        toast.error(data.error || 'Failed to reject');
      }
    } catch (err: any) {
      toast.error('Network connection error');
    } finally {
      setLoadingTxId(null);
    }
  };

  if (pendingList.length === 0) return null;

  return (
    <Card className="border-amber-500/40 bg-amber-500/5 shadow-md overflow-hidden" aria-live="polite">
      <CardHeader className="pb-3 flex flex-row items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle className="text-sm font-bold">Nominee Approval Required</CardTitle>
            <CardDescription className="text-xs">
              You are assigned as guardian for the sender. Review and authorize or decline.
            </CardDescription>
          </div>
        </div>
        <Badge variant="outline" className="text-amber-600 dark:text-amber-400 border-amber-500/30 text-xs">
          {pendingList.length} Action{pendingList.length > 1 ? 's' : ''} Needed
        </Badge>
      </CardHeader>

      <CardContent className="space-y-3 pt-0">
        {pendingList.map((tx) => (
          <div
            key={tx.id}
            className="p-4 rounded-xl border bg-card/80 space-y-3 text-xs"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="font-bold text-sm block">{tx.sender.name}</span>
                <span className="text-muted-foreground text-[11px] block">{tx.sender.email}</span>
              </div>
              <div className="text-right">
                <span className="font-extrabold text-sm block">₹{Number(tx.amount).toLocaleString('en-IN')}</span>
                <span className="text-muted-foreground text-[11px] block">to {tx.receiver.name}</span>
              </div>
            </div>

            {tx.reason && (
              <div className="flex items-center gap-1.5 p-2 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[11px]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Security Flag: {tx.reason}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => handleReject(tx.id)}
                disabled={loadingTxId === tx.id}
                className="gap-1.5 text-xs rounded-xl"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reject & Refund</span>
              </Button>
              <Button
                size="sm"
                onClick={() => handleApprove(tx.id)}
                disabled={loadingTxId === tx.id}
                className="gap-1.5 text-xs rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Approve & Settle</span>
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};
