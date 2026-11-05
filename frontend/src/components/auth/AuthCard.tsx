import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Shield, ArrowRight, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

export const AuthCard: React.FC = () => {
  const { login } = useAuth();
  const [tab, setTab] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage('');

    const endpoint = tab === 'login' ? '/api/auth/login' : '/api/auth/signup';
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
    } catch (err) {
      setErrorMessage('Connection error to auth server');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto p-4 space-y-6">
      {/* Brand Header */}
      <div className="flex flex-col items-center text-center space-y-2">
        <div className="p-3 rounded-2xl bg-primary text-primary-foreground">
          <Shield className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black tracking-tight">SafeSend</h1>
        <p className="text-xs text-muted-foreground max-w-xs">
          The simulated wallet with a 60-Second Undo Shield and Nominee-Gated Approvals.
        </p>
      </div>

      <Card className="border shadow-lg">
        <CardHeader className="pb-3 text-center">
          <Tabs value={tab} onValueChange={(val: any) => { setTab(val); setErrorMessage(''); }} className="w-full">
            <TabsList className="grid grid-cols-2 w-full h-10">
              <TabsTrigger value="login" className="text-xs font-semibold">Log In</TabsTrigger>
              <TabsTrigger value="signup" className="text-xs font-semibold">Create Account</TabsTrigger>
            </TabsList>
          </Tabs>
          <CardTitle className="text-base font-bold pt-3">
            {tab === 'login' ? 'Welcome Back' : 'Get ₹50,000 Seed Balance'}
          </CardTitle>
          <CardDescription className="text-xs">
            {tab === 'login' ? 'Sign in to access your reversible wallet' : 'Sign up to test reversible & nominee transfers'}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-3.5">
            {errorMessage && (
              <Alert variant="destructive" className="py-2.5">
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
                  className="rounded-xl text-xs"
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
                className="rounded-xl text-xs"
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
                className="rounded-xl text-xs"
              />
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl text-xs font-bold gap-2 mt-4 py-5"
            >
              <span>{isSubmitting ? 'Authenticating...' : tab === 'login' ? 'Log In' : 'Sign Up & Seed ₹50,000'}</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </CardContent>
        </form>
      </Card>
    </div>
  );
};
