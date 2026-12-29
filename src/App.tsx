import React, { useEffect, useState } from 'react';
import { AppShell, type NavTab } from './components/layout/AppShell';
import { AuthVaultGate } from './components/layout/AuthVaultGate';
import { RecoveryKeyModal } from './components/layout/RecoveryKeyModal';
import { useVaultStore } from './core/store/useVaultStore';
import { AccountsPage } from './features/net-worth/pages/AccountsPage';
import { BalancesPage } from './features/net-worth/pages/BalancesPage';
import { DashboardPage } from './features/net-worth/pages/DashboardPage';
import { InvestmentsPage } from './features/net-worth/pages/InvestmentsPage';
import { VaultSettingsPage } from './features/net-worth/pages/VaultSettingsPage';

export const App: React.FC = () => {
  const lifecycle = useVaultStore((s) => s.lifecycle);
  const vaultDoc = useVaultStore((s) => s.document);
  const pendingRecoveryKey = useVaultStore((s) => s.pendingRecoveryKey);
  const clearPendingRecoveryKey = useVaultStore((s) => s.clearPendingRecoveryKey);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');

  // Reset navigation back to Dashboard whenever locking or switching vaults
  useEffect(() => {
    if (lifecycle !== 'unlocked') {
      setActiveTab('dashboard');
    }
  }, [lifecycle]);

  if (lifecycle !== 'unlocked' || !vaultDoc) {
    return <AuthVaultGate />;
  }

  return (
    <>
      <AppShell activeTab={activeTab} onTabChange={setActiveTab}>
        {activeTab === 'dashboard' && <DashboardPage onNavigate={setActiveTab} />}
        {activeTab === 'balances' && <BalancesPage />}
        {activeTab === 'accounts' && <AccountsPage />}
        {activeTab === 'investments' && <InvestmentsPage />}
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
