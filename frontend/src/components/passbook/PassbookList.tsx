import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RotateCcw,
  RefreshCw,
  RotateCcw as RecallIcon,
  ChevronRight,
} from 'lucide-react';

import { TransactionDetailDialog } from './TransactionDetailDialog';

interface PassbookListProps {
  transactions: any[];
  onRefresh: () => void;
  onRequestRecall: (transaction: any) => void;
  onReviewRecall: (transaction: any) => void;
}

export const PassbookList: React.FC<PassbookListProps> = ({
  transactions,
  onRefresh,
  onRequestRecall,
  onReviewRecall,
}) => {
  const { user } = useAuth();
  const [filter, setFilter] = useState<'all' | 'sent' | 'received' | 'pending'>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);

  if (!user) return null;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await onRefresh();
    setIsRefreshing(false);
  };

  const filteredTransactions = transactions.filter((tx) => {
    const isSender = tx.senderId === user.id;
    if (filter === 'sent') return isSender;
    if (filter === 'received') return !isSender;
    if (filter === 'pending') {
      return (
        tx.status === 'PENDING' ||
        tx.status === 'REQUIRES_APPROVAL' ||
        tx.status === 'RECALL_REQUESTED'
      );
    }
    return true;
  });

  const getStatusBadge = (tx: any) => {
    switch (tx.status) {
      case 'COMPLETED':
        return (
          <Badge variant="outline" className="gap-1 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-medium">
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            <span>Completed</span>
          </Badge>
        );
      case 'PENDING':
        return (
          <Badge variant="outline" className="gap-1 border-primary/40 text-primary animate-pulse text-[10px] font-medium">
            <Clock className="w-3 h-3" aria-hidden="true" />
            <span>Undo Hold ({tx.holdDurationSec || 60}s)</span>
          </Badge>
        );
      case 'REQUIRES_APPROVAL':
        return (
          <Badge variant="outline" className="gap-1 border-amber-500/30 text-amber-600 dark:text-amber-400 text-[10px] font-medium">
            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
            <span>Nominee Pending</span>
          </Badge>
        );
      case 'CANCELLED':
        return (
          <Badge variant="outline" className="gap-1 border-muted text-muted-foreground text-[10px] font-medium">
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Cancelled (Undone)</span>
          </Badge>
        );
      case 'REJECTED':
        return (
          <Badge variant="outline" className="gap-1 border-destructive/30 text-destructive text-[10px] font-medium">
            <XCircle className="w-3 h-3" aria-hidden="true" />
            <span>Declined</span>
          </Badge>
        );
      case 'RECALL_REQUESTED':
        return (
          <Badge variant="outline" className="gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400 text-[10px] font-medium">
            <RecallIcon className="w-3 h-3 animate-pulse" aria-hidden="true" />
            <span>Recall Pending</span>
          </Badge>
        );
      case 'RECALL_ACCEPTED':
        return (
          <Badge variant="outline" className="gap-1 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-medium">
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            <span>Refunded</span>
          </Badge>
        );
      case 'RECALL_REJECTED':
        return (
          <Badge variant="outline" className="gap-1 border-muted text-muted-foreground text-[10px] font-medium">
            <XCircle className="w-3 h-3" aria-hidden="true" />
            <span>Recall Declined</span>
          </Badge>
        );
      default:
        return (
          <Badge variant="secondary" className="text-[10px] font-medium">
            {tx.status}
          </Badge>
        );
    }
  };

  return (
    <Card className="border shadow-sm rounded-2xl">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="text-base font-bold">Passbook &amp; History</CardTitle>
          <CardDescription className="text-xs">
            Tap any transaction to inspect its double-entry ledger rows.
          </CardDescription>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={isRefreshing}
          aria-label="Refresh transaction history"
          className="rounded-full h-8 w-8 text-muted-foreground"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Filter Tabs */}
        <Tabs value={filter} onValueChange={(val: any) => setFilter(val)} className="w-full">
          <TabsList className="grid grid-cols-4 w-full h-9">
            <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
            <TabsTrigger value="sent" className="text-xs">Sent</TabsTrigger>
            <TabsTrigger value="received" className="text-xs">Received</TabsTrigger>
            <TabsTrigger value="pending" className="text-xs">Pending</TabsTrigger>
          </TabsList>
        </Tabs>

        {/* Transactions List */}
        {filteredTransactions.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            No transactions found in this category.
          </div>
        ) : (
          <div className="divide-y max-h-[480px] overflow-y-auto pr-1">
            {filteredTransactions.map((tx) => {
              const isSender = tx.senderId === user.id;
              const counterpart = isSender ? tx.receiver.name : tx.sender.name;
              const counterpartEmail = isSender ? tx.receiver.email : tx.sender.email;
              const dateStr = new Date(tx.createdAt).toLocaleDateString('en-IN', {
                month: 'short',
                day: 'numeric',
              });
              const timeStr = new Date(tx.createdAt).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={tx.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedTxId(tx.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedTxId(tx.id);
                    }
                  }}
                  className="py-3.5 px-1.5 -mx-1.5 rounded-lg flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
                >
                  {/* Left: Direction icon & Counterpart Info */}
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`p-2 rounded-xl shrink-0 ${
                        isSender
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {isSender ? (
                        <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ArrowDownLeft className="w-4 h-4" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-sm truncate">{counterpart}</span>
                        {isSender ? (
                          <span className="text-[10px] text-muted-foreground">To</span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">From</span>
                        )}
                      </div>
                      <span className="text-[11px] text-muted-foreground block truncate">
                        {dateStr} at {timeStr} • {counterpartEmail}
                      </span>
                    </div>
                  </div>

                  {/* Right: Amount & Status / Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right space-y-1">
                      <span
                        className={`font-extrabold text-sm block tabular-nums-money ${
                          isSender ? 'text-foreground' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isSender ? '-' : '+'}₹{Number(tx.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>

                      <div className="flex items-center justify-end gap-1.5">
                        {getStatusBadge(tx)}

                        {/* Recall Actions */}
                        {isSender && tx.status === 'COMPLETED' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestRecall(tx);
                            }}
                            className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground rounded-lg"
                          >
                            Request Return
                          </Button>
                        )}

                        {!isSender && tx.status === 'RECALL_REQUESTED' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onReviewRecall(tx);
                            }}
                            className="h-6 px-2 text-[10px] font-bold text-amber-600 dark:text-amber-400 border-amber-500/40 rounded-lg animate-pulse"
                          >
                            Review Return
                          </Button>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground/50 hidden sm:block" aria-hidden="true" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <TransactionDetailDialog
        transactionId={selectedTxId}
        onClose={() => setSelectedTxId(null)}
      />
    </Card>
  );
};
