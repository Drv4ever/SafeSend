import { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider, useSocket } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';
import { TooltipProvider } from './components/ui/tooltip';
import { Toaster } from './components/ui/sonner';
import { toast } from 'sonner';
import { apiUrl } from './lib/api';

import { Navbar } from './components/layout/Navbar';
import { AuthCard } from './components/auth/AuthCard';
import { WalletBalanceCard } from './components/dashboard/WalletBalanceCard';
import { QuickActions } from './components/dashboard/QuickActions';
import { PendingApprovalsCard } from './components/nominee/PendingApprovalsCard';
import { IncomingPaymentBanner } from './components/transfers/IncomingPaymentBanner';
import { PassbookList } from './components/passbook/PassbookList';
import { NomineeSettingsCard } from './components/nominee/NomineeSettingsCard';
import { SendMoneyDialog } from './components/transfers/SendMoneyDialog';
import { UndoCountdownDialog } from './components/transfers/UndoCountdownDialog';
import { RecallDialog } from './components/transfers/RecallDialog';
import { RecallResponseDialog } from './components/transfers/RecallResponseDialog';

export default function App() {
  return (
    <ThemeProvider defaultTheme="system" storageKey="safesend_theme">
      <TooltipProvider>
        <AuthProvider>
          <SocketProvider>
            <SafeSendApp />
            <Toaster position="top-center" richColors />
          </SocketProvider>
        </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}

function SafeSendApp() {
  const { user, token, refreshProfile, loading } = useAuth();
  const { socket } = useSocket();

  // Navigation tab
  const [activeTab, setActiveTab] = useState<'dashboard' | 'history' | 'limits'>('dashboard');

  // Modals & Active Transfer States
  const [showSendModal, setShowSendModal] = useState(false);
  const [prefillRecipientEmail, setPrefillRecipientEmail] = useState('');
  const [activeUndoTx, setActiveUndoTx] = useState<any | null>(null);
  const [activeUndoCountdown, setActiveUndoCountdown] = useState<number | null>(null);

  // Receiver incoming payment held state
  const [incomingTx, setIncomingTx] = useState<any | null>(null);
  const [incomingCountdown, setIncomingCountdown] = useState<number | null>(null);

  // Refs avoid re-subscribing Socket.io listeners on every active transfer state update
  const activeUndoTxRef = useRef<any | null>(null);
  const incomingTxRef = useRef<any | null>(null);

  useEffect(() => {
    activeUndoTxRef.current = activeUndoTx;
  }, [activeUndoTx]);

  useEffect(() => {
    incomingTxRef.current = incomingTx;
  }, [incomingTx]);

  // Nominee real-time approval state
  const [realtimeApprovalTx, setRealtimeApprovalTx] = useState<any | null>(null);

  // Recall states ("Realized Tomorrow")
  const [recallTargetTx, setRecallTargetTx] = useState<any | null>(null); // Sender requesting recall
  const [reviewRecallTx, setReviewRecallTx] = useState<any | null>(null); // Receiver reviewing return request

  // Transaction history list
  const [transactions, setTransactions] = useState<any[]>([]);

  // Fetch transaction history
  const fetchTransactions = async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/transactions'), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setTransactions(data.transactions || []);
      }
    } catch (err) {
      console.error('Failed to fetch transactions:', err);
    }
  };

  useEffect(() => {
    if (token) {
      fetchTransactions();
      refreshProfile();
    }
  }, [token]);

  // Real-time WebSocket Listeners
  useEffect(() => {
    if (!socket) return;

    // 1. Sender Countdown Ticks
    socket.on('transfer:countdown', (data: { txId: string; secondsLeft: number }) => {
      if (activeUndoTxRef.current && activeUndoTxRef.current.id === data.txId) {
        setActiveUndoCountdown(data.secondsLeft);
      }
    });

    // 2. Receiver Incoming Held Payment Notification
    socket.on('transfer:incoming', (data: { transaction: any }) => {
      setIncomingTx(data.transaction);
      toast.info(`Incoming payment of ₹${Number(data.transaction.amount).toLocaleString('en-IN')} held in escrow.`);
    });

    socket.on('transfer:incoming-countdown', (data: { txId: string; secondsLeft: number }) => {
      setIncomingCountdown(data.secondsLeft);
      if (data.secondsLeft <= 0) {
        setIncomingTx(null);
        setIncomingCountdown(null);
        fetchTransactions();
        refreshProfile();
      }
    });

    // 3. Nominee Approval Request
    socket.on('transfer:approval-request', (data: { transaction: any }) => {
      setRealtimeApprovalTx(data.transaction);
      toast.warning(`Nominee approval requested for ${data.transaction.sender.name}!`);
    });

    // 4. Recall Requested (Receiver gets alert to review voluntary return)
    socket.on('transfer:recall-requested', (data: { transaction: any }) => {
      setReviewRecallTx(data.transaction);
      toast.warning(`${data.transaction.sender.name} requested return of ₹${Number(data.transaction.amount).toLocaleString('en-IN')}.`);
      fetchTransactions();
    });

    // 5. Recall Resolved
    socket.on('transfer:recall-resolved', (data: { transaction: any }) => {
      fetchTransactions();
      refreshProfile();
      if (data.transaction.status === 'RECALL_ACCEPTED') {
        toast.success(`Refund of ₹${Number(data.transaction.amount).toLocaleString('en-IN')} processed successfully!`);
      } else {
        toast.info('Recall request was declined.');
      }
    });

    // 6. Transfer Final Resolution (Capture, Undo, or Expire)
    socket.on('transfer:resolved', (data: { transaction: any }) => {
      fetchTransactions();
      refreshProfile();

      if (activeUndoTxRef.current && activeUndoTxRef.current.id === data.transaction.id) {
        setActiveUndoTx(data.transaction);
        if (data.transaction.status === 'COMPLETED') {
          setActiveUndoCountdown(0);
          toast.success('Transfer settled to recipient!');
        } else if (data.transaction.status === 'CANCELLED') {
          setActiveUndoCountdown(null);
        }
      }

      if (incomingTxRef.current && incomingTxRef.current.id === data.transaction.id) {
        setIncomingTx(null);
        setIncomingCountdown(null);
      }
    });

    return () => {
      socket.off('transfer:countdown');
      socket.off('transfer:incoming');
      socket.off('transfer:incoming-countdown');
      socket.off('transfer:approval-request');
      socket.off('transfer:recall-requested');
      socket.off('transfer:recall-resolved');
      socket.off('transfer:resolved');
    };
  }, [socket]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="flex flex-col items-center gap-2">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-xs text-muted-foreground font-medium">Loading SafeSend Wallet...</span>
        </div>
      </div>
    );
  }

  // If unauthenticated, render Auth Card
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center text-foreground px-4 py-10 sm:px-6">
        <AuthCard />
      </div>
    );
  }

  return (
    <div className="min-h-screen text-foreground flex flex-col">
      {/* Top Navigation */}
      <Navbar activeTab={activeTab} onSelectTab={setActiveTab} />

      {/* Main Container */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* Real-time Incoming Payment Alert for Receiver */}
        <IncomingPaymentBanner
          transaction={incomingTx}
          secondsLeft={incomingCountdown}
        />

        {/* Pending Approvals Card (for Nominees) */}
        <PendingApprovalsCard
          realtimeApprovalTx={realtimeApprovalTx}
          onApprovalResolved={() => {
            fetchTransactions();
            refreshProfile();
            setRealtimeApprovalTx(null);
          }}
        />

        {/* Dynamic Tab Views */}
        {activeTab === 'dashboard' && (
          <div className="space-y-5">
            {/* Compact greeting row */}
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
                  Hi, {user.name.split(' ')[0]}
                </h1>
                <p className="text-xs text-muted-foreground">
                  Your transfers are shielded by Undo Hold, Nominee Gating &amp; 72h Recall.
                </p>
              </div>
            </div>

            {/* Hero Bank Wallet Balance Card */}
            <WalletBalanceCard
              onRefresh={refreshProfile}
              onOpenSend={() => {
                setPrefillRecipientEmail('');
                setShowSendModal(true);
              }}
              onOpenSafety={() => setActiveTab('limits')}
            />

            {/* Quick Services & Quick Pay Contacts */}
            <QuickActions
              onOpenSend={(email) => {
                setPrefillRecipientEmail(email || '');
                setShowSendModal(true);
              }}
              onOpenQr={() => {
                setPrefillRecipientEmail('');
                setShowSendModal(true);
                toast.info('Simulated QR scan: Enter payment details to send with Undo Shield.');
              }}
              onSelectTab={setActiveTab}
            />

            {/* Recent Passbook Preview */}
            <PassbookList
              transactions={transactions}
              onRefresh={fetchTransactions}
              onRequestRecall={(tx) => setRecallTargetTx(tx)}
              onReviewRecall={(tx) => setReviewRecallTx(tx)}
            />
          </div>
        )}

        {activeTab === 'history' && (
          <div className="space-y-4">
            <PassbookList
              transactions={transactions}
              onRefresh={fetchTransactions}
              onRequestRecall={(tx) => setRecallTargetTx(tx)}
              onReviewRecall={(tx) => setReviewRecallTx(tx)}
            />
          </div>
        )}

        {activeTab === 'limits' && (
          <div className="space-y-4">
            <NomineeSettingsCard onSaved={() => setActiveTab('dashboard')} />
          </div>
        )}
      </main>

      {/* Modals & Dialogs */}
      {/* 1. Send Money Dialog */}
      <SendMoneyDialog
        open={showSendModal}
        onOpenChange={setShowSendModal}
        initialEmail={prefillRecipientEmail}
        onTransferSuccess={(tx) => {
          if (tx.status === 'PENDING') {
            setActiveUndoTx(tx);
            setActiveUndoCountdown(tx.holdDurationSec || 60);
          }
          fetchTransactions();
          refreshProfile();
        }}
      />

      {/* 2. Undo Countdown Overlay Dialog */}
      <UndoCountdownDialog
        transaction={activeUndoTx}
        countdown={activeUndoCountdown}
        onClose={() => {
          setActiveUndoTx(null);
          setActiveUndoCountdown(null);
        }}
        onTransactionCancelled={(updatedTx) => {
          setActiveUndoTx(updatedTx);
          fetchTransactions();
        }}
      />

      {/* 3. Recall Request Dialog (Sender reporting mistake) */}
      <RecallDialog
        transaction={recallTargetTx}
        onClose={() => setRecallTargetTx(null)}
        onRecallSuccess={() => {
          setRecallTargetTx(null);
          fetchTransactions();
        }}
      />

      {/* 4. Recall Response Dialog (Receiver reviewing voluntary return) */}
      <RecallResponseDialog
        transaction={reviewRecallTx}
        onClose={() => setReviewRecallTx(null)}
        onRecallResolved={() => {
          setReviewRecallTx(null);
          fetchTransactions();
        }}
      />
    </div>
  );
}
