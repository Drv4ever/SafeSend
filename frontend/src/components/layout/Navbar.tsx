import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { Shield, ShieldAlert, LogOut, Sun, Moon, Laptop, Wifi, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export const Navbar: React.FC = () => {
  const { user, logout } = useAuth();
  const { connected } = useSocket();
  const { setTheme } = useTheme();

  return (
    <header className="border-b bg-card/60 backdrop-blur-md sticky top-0 z-30 px-4 md:px-8 py-3 flex items-center justify-between">
      {/* Brand logo & name */}
      <div className="flex items-center gap-2.5">
        <div className="bg-primary text-primary-foreground p-2 rounded-xl flex items-center justify-center">
          <Shield className="w-5 h-5" aria-hidden="true" />
        </div>
        <div>
          <span className="font-extrabold text-lg tracking-tight">SafeSend</span>
          <span className="text-xs text-muted-foreground block -mt-1">Secure Wallet</span>
        </div>
      </div>

      {/* Right controls */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Live sync connection badge (Accessibility: status not by color alone) */}
        <Badge 
          variant={connected ? 'outline' : 'secondary'}
          className="flex items-center gap-1.5 py-1 px-2.5 text-xs font-medium"
          aria-live="polite"
        >
          {connected ? (
            <>
              <Wifi className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              <span>Live Sync</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5 text-destructive" aria-hidden="true" />
              <span>Offline</span>
            </>
          )}
        </Badge>

        {/* Theme mode toggle */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="rounded-xl" aria-label="Toggle theme">
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setTheme('light')}>
              <Sun className="mr-2 h-4 w-4" />
              <span>Light</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setTheme('dark')}>
              <Moon className="mr-2 h-4 w-4" />
              <span>Dark</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setTheme('system')}>
              <Laptop className="mr-2 h-4 w-4" />
              <span>System</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* User profile dropdown */}
        {user && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2 rounded-xl">
                <span className="font-semibold text-xs truncate max-w-[120px] sm:max-w-[160px]">{user.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <p className="text-sm font-semibold">{user.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-xs text-muted-foreground" disabled>
                <ShieldAlert className="mr-2 h-3.5 w-3.5" />
                <span>Limit: ₹{user.safetyLimit.toLocaleString('en-IN')}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={logout} className="text-destructive focus:text-destructive cursor-pointer">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Log out</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
};
