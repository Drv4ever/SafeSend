import React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Send, QrCode, ShieldAlert, History } from 'lucide-react';

interface QuickActionsProps {
  onOpenSend: () => void;
  onOpenQr: () => void;
  onSelectTab: (tab: 'dashboard' | 'history' | 'limits') => void;
}

export const QuickActions: React.FC<QuickActionsProps> = ({
  onOpenSend,
  onOpenQr,
  onSelectTab,
}) => {
  return (
    <Card className="border shadow-sm">
      <CardContent className="p-4 sm:p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-4">
          Payment Services
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {/* Send Money */}
          <Button
            variant="outline"
            onClick={onOpenSend}
            className="h-auto py-3 px-2 flex flex-col items-center gap-2 rounded-xl border hover:bg-accent focus-visible:ring-2"
          >
            <div className="p-2 rounded-lg bg-primary/10 text-primary">
              <Send className="w-5 h-5" aria-hidden="true" />
            </div>
            <span className="text-xs font-semibold">Send Money</span>
          </Button>

          {/* Scan QR */}
          <Button
            variant="outline"
            onClick={onOpenQr}
            className="h-auto py-3 px-2 flex flex-col items-center gap-2 rounded-xl border hover:bg-accent focus-visible:ring-2"
          >
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <QrCode className="w-5 h-5" aria-hidden="true" />
            </div>
            <span className="text-xs font-semibold">Scan QR</span>
          </Button>

          {/* Nominee Settings */}
          <Button
            variant="outline"
            onClick={() => onSelectTab('limits')}
            className="h-auto py-3 px-2 flex flex-col items-center gap-2 rounded-xl border hover:bg-accent focus-visible:ring-2"
          >
            <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            </div>
            <span className="text-xs font-semibold">Nominee Limits</span>
          </Button>

          {/* Passbook History */}
          <Button
            variant="outline"
            onClick={() => onSelectTab('history')}
            className="h-auto py-3 px-2 flex flex-col items-center gap-2 rounded-xl border hover:bg-accent focus-visible:ring-2"
          >
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <History className="w-5 h-5" aria-hidden="true" />
            </div>
            <span className="text-xs font-semibold">Passbook</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
