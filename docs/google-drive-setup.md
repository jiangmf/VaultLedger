# Google Drive Sync Setup (Zero-Backend OAuth 2.0)

VaultLedger stores your encrypted vault in **your own Google Drive** (`FinancialTracker/vault.enc.json` + up to 10 rolling backups in `FinancialTracker/backups/`) using the least-privilege `https://www.googleapis.com/auth/drive.file` scope — meaning the app can **only** access files it creates itself and cannot read any other files in your Drive.

Because VaultLedger has no backend server and bundles **no private OAuth credentials**, you create your own free personal Google Cloud OAuth Client ID once (takes ~3 minutes).

---

## Step 1: Enable the Google Drive API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `VaultLedger-Personal`).
2. Go to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.

---

## Step 2: Configure the OAuth Consent Screen

1. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding / Audience**).
2. Choose **External** (for personal `@gmail.com` accounts) and fill in the required app name and email.
3. Under **Scopes / Data Access**, add:
   ```text
   https://www.googleapis.com/auth/drive.file
   ```
4. Under **Test users**, add your own Google email address. *(You do not need to publish or submit for Google verification for personal use.)*

---

## Step 3: Create an OAuth 2.0 Client ID

Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:

### For the Standalone Electron Desktop App (Recommended)
1. Set **Application type** to **Desktop app**.
2. Click **Create** and copy both the **Client ID** and **Client Secret**.
   - Loopback redirects (`http://127.0.0.1:<port>`) are permitted automatically for Desktop clients; sign-in opens safely in your default system browser using OAuth 2.0 + **PKCE**.

### For the Web Browser App (`npm run dev` or self-hosted)
1. Set **Application type** to **Web application**.
2. Under **Authorized JavaScript origins**, add your exact origin (e.g., `http://localhost:5173`).
3. Click **Create** and copy the **Client ID** (no Client Secret is used in browser mode).

---

## Step 4: Connect Inside VaultLedger

You can provide your OAuth credentials in either of two ways:

1. **In-App Google Drive Setup Wizard (No rebuild needed)**:
   - On the sign-in screen, click **Connect Google Drive**, expand the setup fields, and paste your Client ID (plus Desktop Client Secret when using Electron).
2. **Environment File (Local development)**:
   - Copy `.env.example` to `.env` and fill in:
     ```env
     VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
     VITE_GOOGLE_CLIENT_SECRET=your-desktop-client-secret
     ```
   - Never commit `.env` to Git (it is ignored in `.gitignore`).

---

## Migrating an Existing Local Vault to Google Drive

Started with **Local Encrypted Vault (IndexedDB)** and want to move to Google Drive later?

1. Unlock your local vault and navigate to **System → Vault & Sync**.
2. In the **Upgrade to Google Drive Sync** panel, paste your Google OAuth credentials and click **Connect & Migrate**.
3. VaultLedger uploads your existing encrypted vault (preserving all accounts, snapshots, expenses, and the same master passphrase + recovery key) to `FinancialTracker/vault.enc.json`.

---

## Restoring Rolling Backups

Open **System → Vault & Sync → Automatic Rolling Encrypted Backups** to view up to 10 prior encrypted revisions. Clicking **Restore** backs up your current vault first, restores the selected revision, and prompts you to unlock it.
