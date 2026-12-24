import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Send, QrCode, ShieldAlert, History } from 'lucide-react';
import type { NavTab } from '@/components/layout/Navbar';

interface QuickActionsProps {
  onOpenSend: (prefillEmail?: string) => void;
  onOpenQr: () => void;
  onSelectTab: (tab: NavTab) => void;
}

const DEMO_CONTACTS = [
  { name: 'Alice', role: 'Sender', email: 'alice@safesend.com', bg: 'bg-blue-600' },
  { name: 'Bob', role: 'Receiver', email: 'bob@safesend.com', bg: 'bg-emerald-600' },
  { name: 'Guardian', role: 'Nominee', email: 'guardian@safesend.com', bg: 'bg-amber-600' },
];

export const QuickActions: React.FC<QuickActionsProps> = ({
  onOpenSend,
  onOpenQr,
  onSelectTab,
}) => {
  const { user } = useAuth();
  const quickContacts = DEMO_CONTACTS.filter((c) => c.email !== user?.email);

  const services = [
    {
      label: 'To Contact',
      sub: 'Pay & Undo',
      icon: Send,
      bg: 'bg-primary text-primary-foreground shadow-sm shadow-primary/25',
      onClick: () => onOpenSend(),
    },
    {
      label: 'Scan QR',
      sub: 'Simulated',
      icon: QrCode,
      bg: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
      onClick: onOpenQr,
    },
    {
      label: 'Passbook',
      sub: 'Ledger Log',
      icon: History,
      bg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      onClick: () => onSelectTab('history'),
    },
    {
      label: 'Safety Hub',
      sub: 'Nominee',
      icon: ShieldAlert,
      bg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
      onClick: () => onSelectTab('limits'),
    },
  ];

  return (
    <Card className="border shadow-sm rounded-2xl">
      <CardContent className="p-4 sm:p-5 space-y-5">
        {/* Classic Paytm / PhonePe circular icon service grid */}
        <div>
          <h3 className="text-xs font-bold text-foreground mb-3.5">Money Transfers &amp; Services</h3>
          <div className="grid grid-cols-4 gap-2 sm:gap-4">
            {services.map(({ label, sub, icon: Icon, bg, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                className="group flex flex-col items-center gap-2 p-2 rounded-xl hover:bg-muted/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-105 ${bg}`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="text-center leading-tight">
                  <span className="text-[11px] sm:text-xs font-bold block">{label}</span>
                  <span className="text-[10px] text-muted-foreground hidden sm:block">{sub}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Quick Send People Row */}
        {quickContacts.length > 0 && (
          <div className="pt-3.5 border-t">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Quick Pay Contacts
              </span>
              <span className="text-[10px] text-muted-foreground">Tap to pre-fill transfer</span>
            </div>
            <div className="flex items-center gap-4 overflow-x-auto pb-1">
              {quickContacts.map((contact) => (
                <button
                  key={contact.email}
                  type="button"
                  onClick={() => onOpenSend(contact.email)}
                  className="group flex flex-col items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl p-1"
                >
                  <div
                    className={`w-11 h-11 rounded-full ${contact.bg} text-white font-bold text-sm flex items-center justify-center shadow-sm transition-transform group-hover:scale-105 ring-2 ring-background`}
                  >
                    {contact.name.charAt(0)}
                  </div>
                  <div className="text-center leading-tight">
                    <span className="text-[11px] font-semibold block">{contact.name}</span>
                    <span className="text-[9px] text-muted-foreground block">{contact.role}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
