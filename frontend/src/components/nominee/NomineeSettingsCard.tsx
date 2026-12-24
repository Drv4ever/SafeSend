import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { UserCheck, AlertCircle, Info } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl } from '@/lib/api';

interface NomineeSettingsCardProps {
  onSaved: () => void;
}

export const NomineeSettingsCard: React.FC<NomineeSettingsCardProps> = ({ onSaved }) => {
  const { user, token, refreshProfile } = useAuth();
  const [nomineeEmail, setNomineeEmail] = useState(user?.nominee?.email || '');
  const [safetyLimit, setSafetyLimit] = useState(user?.safetyLimit?.toString() || '10000');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setIsSaving(true);
    setErrorMsg('');

    try {
      const res = await fetch(apiUrl('/users/me/nominee'), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          nomineeEmail: nomineeEmail.trim(),
          safetyLimit: Number(safetyLimit),
        }),
      });

      const data = await res.json();
      if (res.ok) {
        toast.success('Nominee Guardian & Safety Limits updated successfully!');
        await refreshProfile();
        onSaved();
      } else {
        setErrorMsg(data.error || 'Failed to update nominee settings');
      }
    } catch (err) {
      setErrorMsg('Network connection error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card className="border shadow-sm max-w-lg mx-auto">
      <CardHeader>
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-primary/10 text-primary">
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <CardTitle className="text-base font-bold">Nominee Guardian & Limits</CardTitle>
            <CardDescription className="text-xs">
              Configure your trusted guardian and custom safety threshold.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <form onSubmit={handleSave}>
        <CardContent className="space-y-4">
          {errorMsg && (
            <Alert variant="destructive" className="py-2.5">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <Alert className="bg-muted/50 border py-2.5">
            <Info className="h-4 w-4 text-primary" />
            <AlertDescription className="text-xs text-muted-foreground leading-relaxed">
              Transfers <span className="font-semibold text-foreground">below</span> your safety limit get an instant reversible countdown. Transfers <span className="font-semibold text-foreground">above</span> it require your nominee's real-time approval before settling.
            </AlertDescription>
          </Alert>

          {/* Nominee Email */}
          <div className="space-y-1.5">
            <Label htmlFor="nomineeEmail" className="text-xs font-semibold">
              Nominee Email Address
            </Label>
            <Input
              id="nomineeEmail"
              type="email"
              required
              placeholder="guardian@example.com"
              value={nomineeEmail}
              onChange={(e) => setNomineeEmail(e.target.value)}
              className="rounded-xl text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Must be a registered SafeSend user (e.g. parent, spouse, or business partner).
            </p>
          </div>

          {/* Safety Limit */}
          <div className="space-y-1.5">
            <Label htmlFor="safetyLimit" className="text-xs font-semibold">
              Reversible Safety Limit (₹)
            </Label>
            <Input
              id="safetyLimit"
              type="number"
              min="1"
              required
              placeholder="10000"
              value={safetyLimit}
              onChange={(e) => setSafetyLimit(e.target.value)}
              className="rounded-xl text-xs font-semibold"
            />
            <p className="text-[11px] text-muted-foreground">
              Default is ₹10,000. Any transfer higher than this forces nominee sign-off.
            </p>
          </div>
        </CardContent>

        <CardFooter className="pt-2">
          <Button
            type="submit"
            disabled={isSaving || !nomineeEmail || Number(safetyLimit) <= 0}
            className="w-full rounded-xl text-xs font-bold"
          >
            {isSaving ? 'Saving Changes...' : 'Save Nominee Configuration'}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
};
