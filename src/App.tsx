import React, { useEffect, useState } from 'react';
import { AppShell, type NavTab } from './components/layout/AppShell';
import { AuthVaultGate } from './components/layout/AuthVaultGate';
import { RecoveryKeyModal } from './components/layout/RecoveryKeyModal';
import { useVaultStore } from './core/store/useVaultStore';
import { CategoriesRulesPage } from './features/expenses/pages/CategoriesRulesPage';
import {
  ExpensesDashboardPage,
  type ExpenseDrilldownRequest,
} from './features/expenses/pages/ExpensesDashboardPage';
import { TransactionsPage } from './features/expenses/pages/TransactionsPage';
import { AccountsPage } from './features/net-worth/pages/AccountsPage';
import { BalancesPage } from './features/net-worth/pages/BalancesPage';
import { DashboardPage } from './features/net-worth/pages/DashboardPage';
import { InvestmentsPage } from './features/net-worth/pages/InvestmentsPage';
import { VaultSettingsPage } from './features/net-worth/pages/VaultSettingsPage';
import { LocalAiPage } from './features/system/pages/LocalAiPage';

export const App: React.FC = () => {
  const lifecycle = useVaultStore((s) => s.lifecycle);
  const vaultDoc = useVaultStore((s) => s.document);
  const pendingRecoveryKey = useVaultStore((s) => s.pendingRecoveryKey);
  const clearPendingRecoveryKey = useVaultStore((s) => s.clearPendingRecoveryKey);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [expenseDrilldown, setExpenseDrilldown] = useState<ExpenseDrilldownRequest | null>(null);

  // Reset navigation back to Dashboard whenever locking or switching vaults
  useEffect(() => {
    if (lifecycle !== 'unlocked') {
      setActiveTab('dashboard');
      setExpenseDrilldown(null);
    }
  }, [lifecycle]);

  if (lifecycle !== 'unlocked' || !vaultDoc) {
    return <AuthVaultGate />;
  }

  const handleExpenseDrilldown = (filter: ExpenseDrilldownRequest) => {
    setExpenseDrilldown(filter);
    setActiveTab('expenses-transactions');
  };

  return (
    <>
      <AppShell activeTab={activeTab} onTabChange={setActiveTab}>
        {activeTab === 'dashboard' && <DashboardPage onNavigate={setActiveTab} />}
        {activeTab === 'balances' && <BalancesPage />}
        {activeTab === 'accounts' && <AccountsPage />}
        {activeTab === 'investments' && <InvestmentsPage />}
        {activeTab === 'expenses-dashboard' && (
          <ExpensesDashboardPage
            onNavigate={setActiveTab}
            onDrilldown={handleExpenseDrilldown}
          />
        )}
        {activeTab === 'expenses-transactions' && (
          <TransactionsPage
            onNavigate={setActiveTab}
            initialFilter={expenseDrilldown}
            onClearInitialFilter={() => setExpenseDrilldown(null)}
          />
        )}
        {activeTab === 'expenses-categories' && <CategoriesRulesPage />}
        {activeTab === 'system-ai' && <LocalAiPage />}
        {activeTab === 'settings' && <VaultSettingsPage />}
      </AppShell>

      <RecoveryKeyModal
        recoveryKey={pendingRecoveryKey}
        vaultId={vaultDoc.vaultId}
        onAcknowledge={clearPendingRecoveryKey}
      />
    </>
  );
};

export default App;
