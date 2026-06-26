import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { SocketProvider, useSocket } from './context/SocketContext.tsx';
import { 
  Send, 
  QrCode, 
  UserCheck, 
  History, 
  LogOut, 
  ShieldAlert, 
  CheckCircle2, 
  XCircle, 
  User, 
  Lock, 
  ArrowRight,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  Loader2,
  Settings,
  Bell,
  RefreshCw,
  Wallet
} from 'lucide-react';

// Wrapper to export App inside Providers
export default function AppWrapper() {
  return (
    <AuthProvider>
      <SocketProvider>
        <SafeSendApp />
      </SocketProvider>
    </AuthProvider>
  );
}

function SafeSendApp() {
  const { user, token, login, logout, refreshProfile, loading } = useAuth();
  const { socket, connected } = useSocket();

  // Navigation states
  const [activeTab, setActiveTab] = useState<'dashboard' | 'history' | 'limits'>('dashboard');
  const [showSendModal, setShowSendModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);

  // Form states
  const [sendEmail, setSendEmail] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [nomineeEmail, setNomineeEmail] = useState('');
  const [safetyLimitInput, setSafetyLimitInput] = useState('');
  
  // Auth Form states
  const [isLoginView, setIsLoginView] = useState(true);
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');

  // Transfer status states
  const [activeTransaction, setActiveTransaction] = useState<any | null>(null);
  const [activeCountdown, setActiveCountdown] = useState<number | null>(null);
  const [activeApprovalRequest, setActiveApprovalRequest] = useState<any | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [historyList, setHistoryList] = useState<any[]>([]);

  // Scan QR simulator state
  const [qrScanSuccess, setQrScanSuccess] = useState(false);

  // Ref to audio for premium experience
  const successSoundPlayed = useRef(false);

  // Fetch transaction history
  const fetchHistory = async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/transactions', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setHistoryList(data.transactions);
      }
    } catch (err) {
      console.error('Failed to fetch transactions:', err);
    }
  };

  useEffect(() => {
    if (token) {
      fetchHistory();
      refreshProfile();
    }
  }, [token]);

  // Setup Socket listeners
  useEffect(() => {
    if (!socket) return;

    // Listen to countdown events for pending undo transfers
    socket.on('transfer:countdown', (data: { txId: string; secondsLeft: number }) => {
      console.log('[Socket] Countdown Tick:', data);
      if (activeTransaction && activeTransaction.id === data.txId) {
        setActiveCountdown(data.secondsLeft);
      }
    });

    // Listen to nominee approval request pops
    socket.on('transfer:approval-request', (data: { transaction: any }) => {
      console.log('[Socket] Nominee Approval Required:', data);
      setActiveApprovalRequest(data.transaction);
      showToast('info', `New nominee approval request received from ${data.transaction.sender.name}!`);
    });

    // Listen to final resolutions (completed, cancelled, rejected)
    socket.on('transfer:resolved', (data: { transaction: any }) => {
      console.log('[Socket] Transfer Resolved:', data);
      fetchHistory();
      refreshProfile();

      // If active transfer is resolved
      if (activeTransaction && activeTransaction.id === data.transaction.id) {
        setActiveTransaction(data.transaction);
        if (data.transaction.status === 'COMPLETED') {
          setActiveCountdown(0);
          showToast('success', 'Transfer completed successfully!');
        } else if (data.transaction.status === 'CANCELLED') {
          setActiveCountdown(null);
          showToast('info', 'Transfer cancelled and refunded.');
        } else if (data.transaction.status === 'REJECTED') {
          setActiveCountdown(null);
          showToast('error', 'Transfer rejected by your nominee.');
        }
      }

      // If active nominee approval request is resolved elsewhere
      if (activeApprovalRequest && activeApprovalRequest.id === data.transaction.id) {
        setActiveApprovalRequest(null);
        showToast('info', `Approval request from ${data.transaction.sender.name} resolved: ${data.transaction.status}`);
      }
    });

    return () => {
      socket.off('transfer:countdown');
      socket.off('transfer:approval-request');
      socket.off('transfer:resolved');
    };
  }, [socket, activeTransaction, activeApprovalRequest]);

  // Toast notification helper
  const showToast = (type: 'success' | 'error' | 'info', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 5000);
  };

  // Auth actions
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');

    if (isLoginView) {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: authEmail, password: authPassword }),
        });
        const data = await res.json();
        if (res.ok) {
          login(data.token, data.user);
          showToast('success', `Welcome back, ${data.user.name}!`);
        } else {
          setAuthError(data.error || 'Login failed');
        }
      } catch (err) {
        setAuthError('Connection error to server');
      }
    } else {
      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: authName, email: authEmail, password: authPassword }),
        });
        const data = await res.json();
        if (res.ok) {
          login(data.token, data.user);
          showToast('success', `Account created! seeded ₹50,000!`);
        } else {
          setAuthError(data.error || 'Registration failed');
        }
      } catch (err) {
        setAuthError('Connection error to server');
      }
    }
  };

  // Update nominee/limits
  const handleUpdateLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    try {
      const res = await fetch('/api/users/me/nominee', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ nomineeEmail, safetyLimit: safetyLimitInput })
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Nominee and limits updated successfully!');
        refreshProfile();
        setNomineeEmail('');
        setSafetyLimitInput('');
        setActiveTab('dashboard');
      } else {
        showToast('error', data.error || 'Failed to update nominee settings');
      }
    } catch (err) {
      showToast('error', 'Network error');
    }
  };

  // Initiate Transfer
  const handleInitiateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    try {
      // Generate standard random idempotencyKey UUID
      const idempotencyKey = crypto.randomUUID();

      const res = await fetch('/api/transfer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          receiverEmail: sendEmail,
          amount: Number(sendAmount),
          idempotencyKey
        })
      });
      const data = await res.json();
      
      if (res.ok) {
        setActiveTransaction(data.transaction);
        setShowSendModal(false);
        setSendEmail('');
        setSendAmount('');

        if (data.transaction.status === 'PENDING') {
          setActiveCountdown(60);
          showToast('info', 'Transfer initiated. 60s Shield Active.');
        } else if (data.transaction.status === 'REQUIRES_APPROVAL') {
          showToast('info', 'Transfer requires nominee approval.');
        }
        fetchHistory();
        refreshProfile();
      } else {
        showToast('error', data.error || 'Transfer failed');
      }
    } catch (err) {
      showToast('error', 'Network connection error');
    }
  };

  // Cancel/Undo Transfer
  const handleUndoTransfer = async () => {
    if (!token || !activeTransaction) return;
    try {
      const res = await fetch(`/api/transfer/${activeTransaction.id}/cancel`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setActiveTransaction(data.transaction);
        setActiveCountdown(null);
        showToast('success', 'Transfer cancelled successfully. Balance refunded.');
        fetchHistory();
        refreshProfile();
      } else {
        showToast('error', data.error || 'Cancel failed');
      }
    } catch (err) {
      showToast('error', 'Network connection error');
    }
  };

  // Approve Nominee request
  const handleApproveRequest = async (txId: string) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/transfer/${txId}/approve`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Transfer approved!');
        setActiveApprovalRequest(null);
        fetchHistory();
        refreshProfile();
      } else {
        showToast('error', data.error || 'Failed to approve');
      }
    } catch (err) {
      showToast('error', 'Network error');
    }
  };

  // Reject Nominee request
  const handleRejectRequest = async (txId: string) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/transfer/${txId}/reject`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Transfer rejected.');
        setActiveApprovalRequest(null);
        fetchHistory();
        refreshProfile();
      } else {
        showToast('error', data.error || 'Failed to reject');
      }
    } catch (err) {
      showToast('error', 'Network error');
    }
  };

  // Handle scanned simulated payments
  const handleScanPayment = () => {
    setQrScanSuccess(true);
    setSendEmail('receiver@shieldtest.com');
    setSendAmount('1200');
    setShowQrModal(false);
    setShowSendModal(true);
    setTimeout(() => setQrScanSuccess(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex flex-col items-center justify-center">
        <Loader2 className="w-12 h-12 text-paytm-blue animate-spin mb-4" />
        <p className="text-slate-400 font-medium">Loading SafeSend Wallet...</p>
      </div>
    );
  }

  // --- Auth View ---
  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-900 via-slate-800 to-slate-950 flex flex-col items-center justify-center p-4">
        {/* Title logo */}
        <div className="flex items-center gap-2 mb-8 animate-pulse">
          <div className="bg-paytm-blue p-2.5 rounded-2xl shadow-lg shadow-paytm-blue/30 text-white">
            <Wallet className="w-8 h-8" />
          </div>
          <span className="text-3xl font-extrabold tracking-tight text-white">
            Safe<span className="text-paytm-blue">Send</span>
          </span>
        </div>

        <div className="w-full max-w-md bg-slate-900/80 backdrop-blur-xl border border-slate-800 p-8 rounded-3xl shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-paytm-blue to-paytm-darkBlue"></div>
          
          <h2 className="text-2xl font-bold text-white mb-2">
            {isLoginView ? 'Welcome Back' : 'Create Wallet'}
          </h2>
          <p className="text-slate-400 text-sm mb-6">
            {isLoginView ? 'Securely sign in to your Paytm-style reversible wallet' : 'Get seed ₹50,000 and try reversible & nominee-gated transfers'}
          </p>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authError && (
              <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs px-4 py-3 rounded-2xl flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            {!isLoginView && (
              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-semibold">Full Name</label>
                <div className="relative">
                  <User className="absolute left-4 top-3.5 w-5 h-5 text-slate-500" />
                  <input
                    type="text"
                    required
                    placeholder="Enter your name"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    className="w-full bg-slate-950/60 border border-slate-800 rounded-2xl py-3 px-11 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-slate-400 text-xs font-semibold">Email Address</label>
              <div className="relative">
                <User className="absolute left-4 top-3.5 w-5 h-5 text-slate-500" />
                <input
                  type="email"
                  required
                  placeholder="name@email.com"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-2xl py-3 px-11 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-400 text-xs font-semibold">Password</label>
              <div className="relative">
                <Lock className="absolute left-4 top-3.5 w-5 h-5 text-slate-500" />
                <input
                  type="password"
                  required
                  placeholder="••••••••"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-2xl py-3 px-11 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-paytm-blue hover:bg-paytm-blue/90 text-white font-bold py-3.5 rounded-2xl transition-all duration-300 transform active:scale-95 shadow-lg shadow-paytm-blue/20 mt-6 text-sm flex items-center justify-center gap-2"
            >
              <span>{isLoginView ? 'Login' : 'Signup & Initialize'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => {
                setIsLoginView(!isLoginView);
                setAuthError('');
              }}
              className="text-xs text-paytm-blue hover:underline"
            >
              {isLoginView ? "Don't have an account? Sign up" : 'Already have an account? Log in'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Authenticated Dashboard ---
  return (
    <div className="min-h-screen bg-slate-950 text-white pb-24 md:pb-12">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-6 left-1/2 transform -translate-x-1/2 z-50 animate-bounce">
          <div className={`px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border backdrop-blur-xl text-sm ${
            toastMessage.type === 'success' 
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' 
              : toastMessage.type === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-400'
              : 'bg-paytm-blue/10 border-paytm-blue/30 text-paytm-blue'
          }`}>
            {toastMessage.type === 'success' && <CheckCircle2 className="w-5 h-5" />}
            {toastMessage.type === 'error' && <XCircle className="w-5 h-5" />}
            {toastMessage.type === 'info' && <Bell className="w-5 h-5 animate-pulse" />}
            <span className="font-semibold">{toastMessage.text}</span>
          </div>
        </div>
      )}

      {/* Top Header */}
      <header className="border-b border-slate-900 bg-slate-950/60 backdrop-blur-xl sticky top-0 z-30 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="bg-paytm-blue p-2 rounded-xl text-white">
            <Wallet className="w-5 h-5" />
          </div>
          <span className="font-bold text-lg tracking-tight text-white">
            Safe<span className="text-paytm-blue">Send</span>
          </span>
        </div>

        {/* User profile details */}
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex flex-col text-right">
            <span className="text-sm font-bold text-white">{user.name}</span>
            <span className="text-[10px] text-slate-500">{user.email}</span>
          </div>
          
          <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-full text-xs">
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 animate-ping' : 'bg-red-500'}`}></span>
            <span className="text-slate-400">{connected ? 'Live Sync' : 'Offline'}</span>
          </div>

          <button
            onClick={logout}
            className="p-2 bg-slate-900 hover:bg-slate-850 rounded-xl text-slate-400 hover:text-white transition-all"
            title="Log Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto p-6 space-y-6">
        
        {/* TAB NAVIGATION (Dashboard vs Passbook vs settings) */}
        {activeTab === 'dashboard' && (
          <>
            {/* Wallet Balance Card (Paytm Style) */}
            <div className="bg-gradient-to-tr from-slate-900 via-paytm-darkBlue/70 to-paytm-blue/40 border border-paytm-blue/20 rounded-3xl p-8 relative overflow-hidden shadow-2xl">
              <div className="absolute top-0 right-0 w-64 h-64 bg-paytm-blue/5 rounded-full blur-3xl -z-10"></div>
              
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-1.5 text-xs text-paytm-blue font-bold tracking-widest uppercase">
                  <Wallet className="w-3.5 h-3.5" />
                  <span>SafeSend Wallet</span>
                </div>
                <button 
                  onClick={refreshProfile}
                  className="p-1.5 hover:bg-white/10 rounded-full transition-all text-slate-400 hover:text-white"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1 mb-8">
                <span className="text-xs text-slate-400">Available Balance</span>
                <div className="text-4xl sm:text-5xl font-black text-white flex items-baseline gap-1">
                  <span className="text-2xl font-bold text-paytm-blue">₹</span>
                  {user.balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              {/* Limits info grid */}
              <div className="grid grid-cols-2 gap-4 border-t border-white/5 pt-6 text-sm">
                <div>
                  <span className="text-slate-500 text-xs block mb-1">Reversible safetyLimit</span>
                  <span className="font-bold text-white">₹{user.safetyLimit.toLocaleString('en-IN')}</span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">Transfers below this get 60s Undo</span>
                </div>
                <div>
                  <span className="text-slate-500 text-xs block mb-1">Nominee Assignee</span>
                  <span className="font-bold text-white truncate max-w-full block">
                    {user.nominee ? user.nominee.name : 'Not Configured'}
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {user.nominee ? user.nominee.email : 'Required for transfers above limit'}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Actions Paytm Grid */}
            <div className="bg-slate-900/40 border border-slate-900 rounded-3xl p-6 shadow-xl">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-6">Payment Services</h3>
              <div className="grid grid-cols-4 gap-4 text-center">
                {/* Send Money Icon */}
                <button
                  onClick={() => setShowSendModal(true)}
                  className="flex flex-col items-center gap-2 group focus:outline-none"
                >
                  <div className="w-14 h-14 bg-paytm-blue/10 text-paytm-blue flex items-center justify-center rounded-2xl transition-all duration-300 group-hover:bg-paytm-blue group-hover:text-white shadow-lg group-hover:shadow-paytm-blue/20">
                    <Send className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-350">Send Money</span>
                </button>

                {/* Scan to Pay Simulator */}
                <button
                  onClick={() => setShowQrModal(true)}
                  className="flex flex-col items-center gap-2 group focus:outline-none"
                >
                  <div className="w-14 h-14 bg-emerald-500/10 text-emerald-400 flex items-center justify-center rounded-2xl transition-all duration-300 group-hover:bg-emerald-500 group-hover:text-white shadow-lg group-hover:shadow-emerald-500/20">
                    <QrCode className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-350">Scan QR</span>
                </button>

                {/* Nominee settings */}
                <button
                  onClick={() => setActiveTab('limits')}
                  className="flex flex-col items-center gap-2 group focus:outline-none"
                >
                  <div className="w-14 h-14 bg-amber-500/10 text-amber-400 flex items-center justify-center rounded-2xl transition-all duration-300 group-hover:bg-amber-500 group-hover:text-white shadow-lg group-hover:shadow-amber-500/20">
                    <UserCheck className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-350">Set Nominee</span>
                </button>

                {/* Passbook History tab */}
                <button
                  onClick={() => setActiveTab('history')}
                  className="flex flex-col items-center gap-2 group focus:outline-none"
                >
                  <div className="w-14 h-14 bg-indigo-500/10 text-indigo-400 flex items-center justify-center rounded-2xl transition-all duration-300 group-hover:bg-indigo-500 group-hover:text-white shadow-lg group-hover:shadow-indigo-500/20">
                    <History className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-350">Passbook</span>
                </button>
              </div>
            </div>

            {/* Pending Approvals Panel (If user is a nominee for someone) */}
            {activeApprovalRequest && (
              <div className="bg-amber-500/15 border border-amber-500/30 rounded-3xl p-6 shadow-xl relative overflow-hidden animate-pulse">
                <div className="absolute top-0 right-0 w-1.5 h-full bg-amber-500"></div>
                <div className="flex items-start gap-4">
                  <div className="bg-amber-500 text-slate-950 p-3 rounded-2xl shadow-lg">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <div className="flex-1 space-y-2">
                    <h3 className="text-md font-bold text-white">Nominee Approval Required</h3>
                    <p className="text-slate-300 text-sm">
                      <span className="font-semibold text-white">{activeApprovalRequest.sender.name}</span> wants to transfer 
                      <span className="font-bold text-white ml-1">₹{Number(activeApprovalRequest.amount).toLocaleString('en-IN')}</span> to 
                      <span className="font-semibold text-white ml-1">{activeApprovalRequest.receiver.name}</span>.
                    </p>
                    {activeApprovalRequest.reason && (
                      <div className="bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs px-3 py-1.5 rounded-xl inline-block">
                        {activeApprovalRequest.reason}
                      </div>
                    )}
                    <div className="flex items-center gap-3 mt-4 pt-2">
                      <button
                        onClick={() => handleApproveRequest(activeApprovalRequest.id)}
                        className="bg-emerald-500 hover:bg-emerald-600 text-white font-bold px-5 py-2 rounded-xl text-xs transition-all shadow-md active:scale-95"
                      >
                        Approve & Settle
                      </button>
                      <button
                        onClick={() => handleRejectRequest(activeApprovalRequest.id)}
                        className="bg-red-500 hover:bg-red-600 text-white font-bold px-5 py-2 rounded-xl text-xs transition-all shadow-md active:scale-95"
                      >
                        Reject & Refund
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Quick history list */}
            <div className="bg-slate-900/40 border border-slate-900 rounded-3xl p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Recent Transactions</h3>
                <button
                  onClick={() => setActiveTab('history')}
                  className="text-xs text-paytm-blue hover:underline"
                >
                  View All
                </button>
              </div>

              {historyList.length === 0 ? (
                <p className="text-slate-500 text-xs py-4 text-center">No transactions recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-900">
                  {historyList.slice(0, 3).map((tx) => {
                    const isDebit = tx.senderId === user.id;
                    const counterpart = isDebit ? tx.receiver.name : tx.sender.name;
                    return (
                      <div key={tx.id} className="py-4 flex items-center justify-between text-sm">
                        <div className="flex items-center gap-3">
                          <div className={`p-2.5 rounded-xl ${isDebit ? 'bg-red-500/10 text-red-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
                            {isDebit ? <TrendingDown className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
                          </div>
                          <div>
                            <span className="font-bold text-white block">{counterpart}</span>
                            <span className="text-[10px] text-slate-500 block mt-0.5">
                              {new Date(tx.createdAt).toLocaleDateString()} at {new Date(tx.createdAt).toLocaleTimeString()}
                            </span>
                          </div>
                        </div>

                        <div className="text-right">
                          <span className={`font-black text-md block ${isDebit ? 'text-white' : 'text-emerald-400'}`}>
                            {isDebit ? '-' : '+'}₹{Number(tx.amount).toLocaleString('en-IN')}
                          </span>
                          <span className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full inline-block mt-1 ${
                            tx.status === 'COMPLETED' ? 'bg-emerald-500/10 text-emerald-400' :
                            tx.status === 'PENDING' ? 'bg-paytm-blue/10 text-paytm-blue animate-pulse' :
                            tx.status === 'CANCELLED' ? 'bg-amber-500/10 text-amber-400' :
                            'bg-red-500/10 text-red-400'
                          }`}>
                            {tx.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* --- Tab: Passbook --- */}
        {activeTab === 'history' && (
          <div className="bg-slate-900/40 border border-slate-900 rounded-3xl p-6 shadow-xl space-y-6">
            <div className="flex items-center justify-between border-b border-slate-900 pb-4">
              <h2 className="text-lg font-bold text-white">Transaction Passbook</h2>
              <button 
                onClick={fetchHistory}
                className="p-1.5 hover:bg-slate-900 rounded-full transition-all text-slate-400 hover:text-white"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>

            {historyList.length === 0 ? (
              <p className="text-slate-500 text-xs py-8 text-center">No transactions recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-900 max-h-[500px] overflow-y-auto pr-2">
                {historyList.map((tx) => {
                  const isDebit = tx.senderId === user.id;
                  const counterpart = isDebit ? tx.receiver.name : tx.sender.name;
                  return (
                    <div key={tx.id} className="py-4 flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <div className={`p-2.5 rounded-xl ${isDebit ? 'bg-red-500/10 text-red-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
                          {isDebit ? <TrendingDown className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
                        </div>
                        <div>
                          <span className="font-bold text-white block">{counterpart}</span>
                          <span className="text-[10px] text-slate-500 block mt-0.5">
                            {new Date(tx.createdAt).toLocaleDateString()} at {new Date(tx.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className={`font-black text-md block ${isDebit ? 'text-white' : 'text-emerald-400'}`}>
                          {isDebit ? '-' : '+'}₹{Number(tx.amount).toLocaleString('en-IN')}
                        </span>
                        <span className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full inline-block mt-1 ${
                          tx.status === 'COMPLETED' ? 'bg-emerald-500/10 text-emerald-400' :
                          tx.status === 'PENDING' ? 'bg-paytm-blue/10 text-paytm-blue animate-pulse' :
                          tx.status === 'CANCELLED' ? 'bg-amber-500/10 text-amber-400' :
                          'bg-red-500/10 text-red-400'
                        }`}>
                          {tx.status}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* --- Tab: Nominee Limits --- */}
        {activeTab === 'limits' && (
          <div className="bg-slate-900/40 border border-slate-900 rounded-3xl p-8 shadow-xl max-w-md mx-auto space-y-6">
            <h2 className="text-lg font-bold text-white">Nominee & Safety Limits</h2>
            <p className="text-slate-400 text-xs">
              Define a safety limit. Transfers above this amount will require your nominee's real-time approval before settling. Transfers below get a 60-second reversible window.
            </p>

            <form onSubmit={handleUpdateLimits} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-semibold">Nominee Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="nominee@email.com"
                  value={nomineeEmail}
                  onChange={(e) => setNomineeEmail(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl py-3 px-4 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-semibold">Safety Limit (₹)</label>
                <input
                  type="number"
                  required
                  placeholder="e.g. 10000"
                  value={safetyLimitInput}
                  onChange={(e) => setSafetyLimitInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl py-3 px-4 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-paytm-blue hover:bg-paytm-blue/90 text-white font-bold py-3.5 rounded-2xl transition-all duration-300 mt-6 text-sm flex items-center justify-center gap-2"
              >
                <span>Save Limits</span>
              </button>
            </form>
          </div>
        )}
      </main>

      {/* BOTTOM NAV BAR FOR MOBILE SCREEN */}
      <footer className="fixed bottom-0 left-0 w-full bg-slate-950/80 backdrop-blur-xl border-t border-slate-900 py-3 px-6 flex items-center justify-around z-20">
        <button
          onClick={() => setActiveTab('dashboard')}
          className={`flex flex-col items-center gap-1 text-slate-400 hover:text-white ${activeTab === 'dashboard' ? 'text-paytm-blue font-bold' : ''}`}
        >
          <Wallet className="w-5 h-5" />
          <span className="text-[10px]">Home</span>
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`flex flex-col items-center gap-1 text-slate-400 hover:text-white ${activeTab === 'history' ? 'text-paytm-blue font-bold' : ''}`}
        >
          <History className="w-5 h-5" />
          <span className="text-[10px]">Passbook</span>
        </button>
        <button
          onClick={() => setActiveTab('limits')}
          className={`flex flex-col items-center gap-1 text-slate-400 hover:text-white ${activeTab === 'limits' ? 'text-paytm-blue font-bold' : ''}`}
        >
          <Settings className="w-5 h-5" />
          <span className="text-[10px]">Limits</span>
        </button>
      </footer>

      {/* --- POPUP: SEND MONEY DIALOG --- */}
      {showSendModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 p-8 rounded-3xl shadow-2xl relative">
            <h2 className="text-xl font-bold text-white mb-2">Send Money</h2>
            <p className="text-slate-400 text-xs mb-6">
              Send instantly. Transfers below ₹{user.safetyLimit.toLocaleString()} get a 60s reversible countdown.
            </p>

            <form onSubmit={handleInitiateTransfer} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-semibold">Recipient Email</label>
                <input
                  type="email"
                  required
                  placeholder="recipient@email.com"
                  value={sendEmail}
                  onChange={(e) => setSendEmail(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl py-3 px-4 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-semibold">Amount (₹)</label>
                <input
                  type="number"
                  required
                  placeholder="0.00"
                  value={sendAmount}
                  onChange={(e) => setSendAmount(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl py-3 px-4 text-white placeholder-slate-600 focus:outline-none focus:border-paytm-blue focus:ring-1 focus:ring-paytm-blue text-sm transition-all"
                />
              </div>

              <div className="flex items-center gap-3 mt-8">
                <button
                  type="submit"
                  className="flex-1 bg-paytm-blue hover:bg-paytm-blue/90 text-white font-bold py-3.5 rounded-2xl transition-all duration-300 text-sm"
                >
                  Pay Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSendModal(false);
                    setSendEmail('');
                    setSendAmount('');
                  }}
                  className="flex-1 bg-slate-950 hover:bg-slate-900 border border-slate-800 text-slate-400 font-bold py-3.5 rounded-2xl transition-all duration-300 text-sm"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- POPUP: SCAN TO PAY SIMULATOR --- */}
      {showQrModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-40 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-800 p-8 rounded-3xl shadow-2xl text-center space-y-6">
            <h2 className="text-lg font-bold text-white">Scan QR Code</h2>
            <p className="text-slate-400 text-xs">Simulating Paytm QR Code scan detection...</p>
            
            {/* Animated Scanning Box */}
            <div className="relative w-48 h-48 mx-auto border-2 border-paytm-blue rounded-3xl overflow-hidden flex items-center justify-center bg-slate-950">
              <div className="absolute top-0 left-0 w-full h-1 bg-paytm-blue animate-pulse" style={{ animation: 'shimmer 1.5s infinite linear' }}></div>
              <QrCode className="w-24 h-24 text-slate-700" />
            </div>

            <div className="space-y-3 pt-4">
              <button
                onClick={handleScanPayment}
                className="w-full bg-paytm-blue hover:bg-paytm-blue/90 text-white font-bold py-3 rounded-xl text-xs transition-all"
              >
                Scan Test QR (Pay ₹1,200 to receiver)
              </button>
              <button
                onClick={() => setShowQrModal(false)}
                className="w-full bg-slate-950 hover:bg-slate-900 border border-slate-850 text-slate-500 py-3 rounded-xl text-xs transition-all"
              >
                Close Simulator
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- COUNTDOWN OVERLAY: 60s REVERSIBLE COUNTDOWN --- */}
      {activeTransaction && (activeTransaction.status === 'PENDING' || activeCountdown !== null) && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xl z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-paytm-blue/30 p-8 rounded-3xl shadow-2xl shadow-paytm-blue/5 text-center space-y-6 relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-paytm-blue to-emerald-500"></div>

            {activeTransaction.status === 'PENDING' ? (
              <>
                {/* Circular Countdown Animation */}
                <div className="relative w-28 h-28 mx-auto flex items-center justify-center">
                  {/* Glowing spinner */}
                  <div className="absolute inset-0 border-4 border-slate-850 rounded-full"></div>
                  <svg className="w-full h-full transform -rotate-90">
                    <circle
                      cx="56"
                      cy="56"
                      r="50"
                      stroke="#00baf2"
                      strokeWidth="6"
                      fill="transparent"
                      strokeDasharray="314"
                      strokeDashoffset={(314 * (activeCountdown ?? 60)) / 60}
                      className="transition-all duration-1000 ease-linear"
                    />
                  </svg>
                  <span className="absolute text-3xl font-black text-white">{activeCountdown ?? 60}</span>
                </div>

                <div className="space-y-2">
                  <h2 className="text-xl font-bold text-white">Payment Processing</h2>
                  <p className="text-slate-400 text-sm">
                    Sending <span className="text-white font-bold">₹{Number(activeTransaction.amount).toLocaleString('en-IN')}</span> to <span className="text-white font-bold">{activeTransaction.receiver.name}</span>.
                  </p>
                </div>

                <div className="bg-paytm-blue/10 border border-paytm-blue/20 text-paytm-blue text-xs p-4 rounded-2xl max-w-xs mx-auto">
                  💡 **60s Undo Window Active**: Your funds are held. You can cancel this payment now.
                </div>

                <div className="pt-4 space-y-2">
                  <button
                    onClick={handleUndoTransfer}
                    className="w-full bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 hover:border-red-500/50 text-red-400 font-extrabold py-3.5 rounded-2xl transition-all duration-300 active:scale-95 text-sm"
                  >
                    Undo & Refund Payment
                  </button>
                  <button
                    onClick={() => {
                      setActiveTransaction(null);
                      setActiveCountdown(null);
                    }}
                    className="w-full text-slate-500 hover:text-slate-400 text-xs font-semibold py-2 transition-all"
                  >
                    Close Screen (Processes in background)
                  </button>
                </div>
              </>
            ) : activeTransaction.status === 'COMPLETED' ? (
              <div className="space-y-6 py-4">
                <div className="w-20 h-20 bg-emerald-500/10 text-emerald-400 flex items-center justify-center rounded-full mx-auto shadow-lg shadow-emerald-500/10 animate-bounce">
                  <CheckCircle2 className="w-12 h-12" />
                </div>
                
                <div className="space-y-2">
                  <h2 className="text-2xl font-black text-white">Payment Successful!</h2>
                  <p className="text-slate-400 text-sm">
                    Sent <span className="text-white font-bold">₹{Number(activeTransaction.amount).toLocaleString('en-IN')}</span> to <span className="text-white font-bold">{activeTransaction.receiver.name}</span>.
                  </p>
                </div>

                <button
                  onClick={() => {
                    setActiveTransaction(null);
                    setActiveCountdown(null);
                  }}
                  className="bg-paytm-blue hover:bg-paytm-blue/90 text-white font-bold px-8 py-3 rounded-2xl text-xs transition-all shadow-md active:scale-95"
                >
                  Back to Wallet
                </button>
              </div>
            ) : (
              // Cancelled
              <div className="space-y-6 py-4">
                <div className="w-20 h-20 bg-amber-500/10 text-amber-400 flex items-center justify-center rounded-full mx-auto shadow-lg shadow-amber-500/10">
                  <AlertTriangle className="w-12 h-12" />
                </div>
                
                <div className="space-y-2">
                  <h2 className="text-2xl font-black text-white">Payment Undone!</h2>
                  <p className="text-slate-400 text-sm">
                    Transfer of <span className="text-white font-bold">₹{Number(activeTransaction.amount).toLocaleString('en-IN')}</span> was cancelled. Funds refunded to your wallet.
                  </p>
                </div>

                <button
                  onClick={() => {
                    setActiveTransaction(null);
                    setActiveCountdown(null);
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-white font-bold px-8 py-3 rounded-2xl text-xs transition-all shadow-md active:scale-95"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- COUNTDOWN OVERLAY: NOMINEE APPROVAL PENDING STATUS --- */}
      {activeTransaction && activeTransaction.status === 'REQUIRES_APPROVAL' && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xl z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-amber-500/30 p-8 rounded-3xl shadow-2xl text-center space-y-6 relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-1 bg-amber-500"></div>

            <div className="w-16 h-16 bg-amber-500/10 text-amber-400 flex items-center justify-center rounded-full mx-auto">
              <ShieldAlert className="w-8 h-8 animate-pulse" />
            </div>

            <div className="space-y-2">
              <h2 className="text-xl font-bold text-white">Nominee Approval Pending</h2>
              <p className="text-slate-400 text-sm">
                Sending <span className="text-white font-bold">₹{Number(activeTransaction.amount).toLocaleString('en-IN')}</span> to <span className="text-white font-bold">{activeTransaction.receiver.name}</span> requires approval from your nominee.
              </p>
            </div>

            {activeTransaction.reason && (
              <div className="bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs px-4 py-2 rounded-2xl inline-block">
                Reason: {activeTransaction.reason}
              </div>
            )}

            <p className="text-slate-500 text-xs">
              We notified your nominee. If they do not approve this transaction within 24 hours, the request will automatically expire and your funds will be returned.
            </p>

            <button
              onClick={() => setActiveTransaction(null)}
              className="w-full bg-slate-950 hover:bg-slate-900 border border-slate-800 text-slate-400 font-bold py-3.5 rounded-2xl transition-all duration-300 text-sm"
            >
              Back to Wallet (Pending)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
