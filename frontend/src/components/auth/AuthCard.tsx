import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import {
  Shield,
  ArrowRight,
  AlertCircle,
  UserCheck,
  Send,
  ArrowDownLeft,
  Undo2,
  BookOpen,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

const DEMO_ACCOUNTS = [
  { label: 'Alice', role: 'Sender', email: 'alice@safesend.com', icon: Send, dot: 'bg-blue-600' },
  { label: 'Bob', role: 'Receiver', email: 'bob@safesend.com', icon: ArrowDownLeft, dot: 'bg-emerald-600' },
  { label: 'Guardian', role: 'Nominee', email: 'guardian@safesend.com', icon: UserCheck, dot: 'bg-amber-600' },
];

const HIGHLIGHTS = [
  {
    icon: Undo2,
    title: '60-Second Undo Shield',
    desc: 'Every transfer enters a reversible hold window before settlement.',
  },
  {
    icon: UserCheck,
    title: 'Nominee Maker-Checker',
    desc: 'High-value or flagged transfers require trusted guardian approval.',
  },
  {
    icon: BookOpen,
    title: 'Double-Entry Ledger',
    desc: 'Row-locked PostgreSQL accounting with verifiable audit entries.',
  },
];

export const AuthCard: React.FC = () => {
  const { login } = useAuth();
  const [tab, setTab] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoLoadingEmail, setDemoLoadingEmail] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage('');

    const endpoint = apiUrl(tab === 'login' ? '/auth/login' : '/auth/signup');
    const payload = tab === 'login' ? { email, password } : { name, email, password };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok) {
        login(data.token, data.user);
        toast.success(tab === 'login' ? `Welcome back, ${data.user.name}!` : 'Account created with ₹50,000 welcome balance!');
      } else {
        setErrorMessage(data.error || 'Authentication failed');
      }
    } catch {
      setErrorMessage('Connection error to auth server');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDemoLogin = async (demoEmail: string) => {
    setDemoLoadingEmail(demoEmail);
    setErrorMessage('');

    try {
      const res = await fetch(apiUrl('/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: demoEmail, password: 'password123' }),
      });

      const data = await res.json();
      if (res.ok) {
        login(data.token, data.user);
        toast.success(`Signed in as demo user ${data.user.name}!`);
      } else {
        setErrorMessage(data.error || 'Demo login failed. Make sure demo accounts are seeded.');
      }
    } catch {
      setErrorMessage('Connection error to auth server');
    } finally {
      setDemoLoadingEmail(null);
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
      {/* Left Banking Hero Panel */}
      <div className="md:col-span-6 space-y-6 px-2">
        <div className="flex items-center gap-3">
          <div className="bank-card-gradient text-white p-3 rounded-2xl shadow-md">
            <Shield className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tight leading-none">
              <span className="text-[#002970] dark:text-white">Safe</span>
              <span className="text-sky-500">Send</span>
            </h1>
            <p className="text-xs font-medium text-muted-foreground mt-1">
              Instant payments with a built-in safety net
            </p>
          </div>
        </div>

        <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-md">
          Inspired by everyday payment apps — upgraded with a reversible undo window, nominee approval gating, and ACID double-entry accounting.
        </p>

        <div className="space-y-3">
          {HIGHLIGHTS.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="flex items-start gap-3 p-3 rounded-2xl bg-card/80 border shadow-sm">
              <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0">
                <Icon className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-xs font-bold">{title}</h2>
                <p className="text-[11px] text-muted-foreground mt-0.5">{desc}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11px] text-muted-foreground">
          <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Simulated wallet • Starts with ₹50,000 test balance</span>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="md:col-span-6">
        <Card className="border shadow-xl shadow-[#002970]/10 rounded-2xl">
          <CardHeader className="pb-3 text-center">
            <Tabs value={tab} onValueChange={(val: any) => { setTab(val); setErrorMessage(''); }} className="w-full">
              <TabsList className="grid grid-cols-2 w-full h-10 rounded-xl">
                <TabsTrigger value="login" className="text-xs font-semibold rounded-lg">Log In</TabsTrigger>
                <TabsTrigger value="signup" className="text-xs font-semibold rounded-lg">Create Account</TabsTrigger>
              </TabsList>
            </Tabs>
            <CardTitle className="text-base font-bold pt-3">
              {tab === 'login' ? 'Sign in to your wallet' : 'Start with ₹50,000 test balance'}
            </CardTitle>
            <CardDescription className="text-xs">
              {tab === 'login' ? 'Use a quick demo account or enter your credentials' : 'Create a simulated SafeSend account in seconds'}
            </CardDescription>
          </CardHeader>

          <form onSubmit={handleSubmit}>
            <CardContent className="space-y-3.5">
              {/* Quick 1-click demo accounts */}
              <div className="space-y-2 pb-1">
                <div className="flex items-center gap-2">
                  <Separator className="flex-1" />
                  <span className="text-[10px] uppercase tracking-wider font-bold text-primary">
                    Instant Demo Login
                  </span>
                  <Separator className="flex-1" />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {DEMO_ACCOUNTS.map(({ label, role, email: demoEmail, icon: Icon, dot }) => (
                    <Button
                      key={demoEmail}
                      type="button"
                      variant="outline"
                      disabled={isSubmitting || demoLoadingEmail !== null}
                      onClick={() => handleDemoLogin(demoEmail)}
                      className="h-auto py-2.5 px-1.5 rounded-xl flex flex-col items-center gap-1 text-[11px] hover:border-primary/50 hover:bg-primary/5 transition-colors"
                    >
                      <span className={`w-7 h-7 rounded-full ${dot} text-white flex items-center justify-center shadow-sm`}>
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <span className="font-bold leading-tight">
                        {demoLoadingEmail === demoEmail ? '...' : label}
                      </span>
                      <span className="text-[10px] text-muted-foreground leading-tight">{role}</span>
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 py-0.5">
                <Separator className="flex-1" />
                <span className="text-[10px] uppercase tracking-wider font-medium text-muted-foreground">
                  or with email
                </span>
                <Separator className="flex-1" />
              </div>

              {errorMessage && (
                <Alert variant="destructive" className="py-2.5 rounded-xl">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
                </Alert>
              )}

              {tab === 'signup' && (
                <div className="space-y-1.5">
                  <Label htmlFor="authName" className="text-xs font-semibold">Full Name</Label>
                  <Input
                    id="authName"
                    required
                    placeholder="Your Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="rounded-xl text-xs h-10"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="authEmail" className="text-xs font-semibold">Email Address</Label>
                <Input
                  id="authEmail"
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-xl text-xs h-10"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="authPassword" className="text-xs font-semibold">Password</Label>
                <Input
                  id="authPassword"
                  type="password"
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-xl text-xs h-10"
                />
              </div>

              <Button
                type="submit"
                disabled={isSubmitting || demoLoadingEmail !== null}
                className="w-full rounded-xl text-xs font-bold gap-2 py-5 shadow-sm shadow-primary/20"
              >
                <span>{isSubmitting ? 'Authenticating...' : tab === 'login' ? 'Log In' : 'Sign Up & Seed ₹50,000'}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </CardContent>
          </form>
        </Card>
      </div>
    </div>
  );
};
