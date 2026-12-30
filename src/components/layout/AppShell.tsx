import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Cloud,
  CloudOff,
  Cpu,
  HardDrive,
  LayoutDashboard,
  ListFilter,
  Loader2,
  Lock,
  Menu,
  Moon,
  PieChart,
  Play,
  Receipt,
  RefreshCw,
  Shield,
  Sun,
  Tags,
  Wallet,
  X,
} from 'lucide-react';
import { useVaultStore } from '../../core/store/useVaultStore';

export type NavTab =
  | 'dashboard'
  | 'balances'
  | 'accounts'
  | 'investments'
  | 'expenses-dashboard'
  | 'expenses-transactions'
  | 'expenses-categories'
  | 'system-ai'
  | 'settings';

interface AppShellProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  children: React.ReactNode;
}

interface NavSection {
  title: string;
  items: { id: NavTab; label: string; icon: React.FC<{ className?: string }> }[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Net Worth',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'balances', label: 'Daily Balances', icon: CalendarPlus },
      { id: 'accounts', label: 'Accounts', icon: Wallet },
      { id: 'investments', label: 'Investments & Room', icon: PieChart },
    ],
  },
  {
    title: 'Expenses',
    items: [
      { id: 'expenses-dashboard', label: 'Spending Dashboard', icon: Receipt },
      { id: 'expenses-transactions', label: 'Transactions', icon: ListFilter },
      { id: 'expenses-categories', label: 'Categories & Rules', icon: Tags },
    ],
  },
  {
    title: 'System',
    items: [
      { id: 'system-ai', label: 'Local AI Runtime', icon: Cpu },
      { id: 'settings', label: 'Vault & Sync', icon: Shield },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

export const AppShell: React.FC<AppShellProps> = ({ activeTab, onTabChange, children }) => {
  const {
    storageMode,
    userProfile,
    document: vaultDoc,
    syncState,
    lastError,
    lockVault,
    saveNow,
    reconnectGoogleDriveAndSave,
    reloadRemoteVault,
  } = useVaultStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = window.localStorage.getItem('vaultledger_theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'dark';
  });

  // Reset window scroll position when switching tabs
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeTab]);

  // Sync HTML class with theme
  useEffect(() => {
    const root = window.document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('vaultledger_theme', theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  // Inactivity auto-lock timer
  useEffect(() => {
    const minutes = vaultDoc?.preferences.autoLockMinutes ?? 0;
    if (!minutes || minutes <= 0 || storageMode === 'demo') return;

    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        lockVault();
      }, minutes * 60 * 1000);
    };

    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [vaultDoc?.preferences.autoLockMinutes, storageMode, lockVault]);

  const renderSyncBadge = () => {
    if (storageMode === 'demo') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-300 lg:hidden">
          <Play className="h-3 w-3" /> Demo
        </span>
      );
    }

    switch (syncState) {
      case 'saving':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-400">
            <Loader2 className="h-3 w-3 animate-spin" /> Syncing...
          </span>
        );
      case 'dirty':
        return (
          <button
            type="button"
            onClick={() => void saveNow({ createBackup: true })}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
          >
            <RefreshCw className="h-3 w-3" /> Unsaved — Sync
          </button>
        );
      case 'synced':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="h-3 w-3" /> Synced
          </span>
        );
      case 'conflict':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300">
            <AlertTriangle className="h-3 w-3" /> Sync conflict
          </span>
        );
      case 'auth-expired':
        return (
          <button
            type="button"
            onClick={() => void reconnectGoogleDriveAndSave()}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/25"
          >
            <CloudOff className="h-3 w-3" /> Reconnect Drive &amp; Save
          </button>
        );
      case 'error':
        return (
          <button
            type="button"
            onClick={() => void saveNow({ createBackup: false })}
            className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300"
          >
            <AlertTriangle className="h-3 w-3" /> Sync error — Retry
          </button>
        );
      default:
        return null;
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 ring-1 ring-emerald-500/30">
            <Shield className="h-5 w-5 text-emerald-400" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-ink-primary">VaultLedger</p>
            <p className="text-[11px] text-ink-muted">CAD · Zero-Knowledge</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-lg p-1 text-ink-muted hover:bg-surface-subtle lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title}>
            <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              {section.title}
            </p>
            <div className="space-y-1">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTabChange(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/25'
                        : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Storage status footer */}
      <div className="border-t border-border-subtle p-4">
        <div className="flex items-center gap-2.5 rounded-xl bg-surface-subtle/60 px-3 py-2.5">
          {storageMode === 'google-drive' ? (
            <Cloud className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : storageMode === 'local' ? (
            <HardDrive className="h-4 w-4 shrink-0 text-sky-400" />
          ) : (
            <Play className="h-4 w-4 shrink-0 text-violet-400" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-ink-primary">
              {storageMode === 'google-drive'
                ? userProfile?.email ?? 'Google Drive'
                : storageMode === 'local'
                  ? 'Local Encrypted Vault'
                  : 'Demo Sandbox'}
            </p>
            <p className="text-[11px] text-ink-muted">
              {storageMode === 'google-drive'
                ? 'FinancialTracker/vault.enc.json'
                : storageMode === 'local'
                  ? 'IndexedDB · AES-256-GCM'
                  : 'Sample data · Not saved'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-surface-canvas text-ink-primary">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-border-subtle bg-surface lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-72 bg-surface border-r border-border-subtle">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-border-subtle bg-surface/85 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-subtle lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-base font-semibold text-ink-primary sm:text-lg">
              {ALL_NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {renderSyncBadge()}

            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-label="Toggle color theme"
              className="rounded-xl border border-border-subtle bg-surface-subtle/60 p-2 text-ink-secondary transition hover:border-border-strong hover:text-ink-primary"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={lockVault}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-xs font-medium text-ink-primary transition hover:border-border-strong hover:bg-surface-subtle"
            >
              <Lock className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">
                {storageMode === 'demo' ? 'Exit Demo' : 'Lock Vault'}
              </span>
            </button>
          </div>
        </header>

        {/* Conflict / Error Alert Banner */}
        {syncState === 'conflict' && (
          <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-3 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 text-sm text-rose-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>
                  {lastError || 'Your vault was updated from another device.'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void reloadRemoteVault()}
                  className="rounded-lg border border-rose-400/40 px-3 py-1 text-xs font-medium hover:bg-rose-500/20"
                >
                  Reload Remote Version
                </button>
                <button
                  type="button"
                  onClick={() => void saveNow({ force: true, createBackup: true })}
                  className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  Keep Local &amp; Overwrite (Backs up Remote)
                </button>
              </div>
            </div>
          </div>
        )}

        {syncState === 'error' && lastError && (
          <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300 sm:px-6">
            <div className="mx-auto max-w-7xl">{lastError}</div>
          </div>
        )}

        {/* Main Content */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
};
