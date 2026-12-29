const crypto = require('node:crypto');
const http = require('node:http');
const { shell } = require('electron');

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'openid',
  'email',
  'profile',
].join(' ');

function base64UrlEncode(buf) {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function generatePkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function renderResultHtml(success, message) {
  const accent = success ? '#10b981' : '#f43f5e';
  const title = success ? 'Signed in to VaultLedger' : 'Google Sign-In Failed';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #090d16;
      color: #f8fafc;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    .card {
      max-width: 440px;
      padding: 32px;
      border-radius: 16px;
      background: #0f172a;
      border: 1px solid #334155;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
    }
    .dot {
      width: 48px;
      height: 48px;
      margin: 0 auto 16px;
      border-radius: 9999px;
      background: ${accent}22;
      color: ${accent};
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      font-weight: 700;
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; font-size: 14px; color: #94a3b8; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="dot">${success ? '✓' : '!'}</div>
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`;
}

/**
 * Performs RFC 8252 native desktop Google OAuth 2.0 + PKCE via system browser
 * and an ephemeral 127.0.0.1 loopback server.
 */
async function signInWithGoogleLoopback({ clientId, clientSecret, prompt = 'select_account' }) {
  const cleanClientId = String(clientId || '').trim();
  const cleanClientSecret = String(clientSecret || '').trim();
  if (!cleanClientId) {
    throw new Error('Google OAuth Client ID is required.');
  }

  const { verifier, challenge } = generatePkcePair();
  const state = base64UrlEncode(crypto.randomBytes(16));

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutHandle = null;

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/oauth2callback') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const returnedError = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        if (returnedError) {
          const errDesc = reqUrl.searchParams.get('error_description') || returnedError;
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderResultHtml(false, `Authorization failed: ${errDesc}`));
          finishError(new Error(`Google sign-in failed: ${errDesc}`));
          return;
        }

        if (!code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderResultHtml(false, 'Invalid or mismatched OAuth state. Please try again.'));
          finishError(new Error('Invalid OAuth callback state.'));
          return;
        }

        const address = server.address();
        const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;

        const tokenBody = new URLSearchParams({
          client_id: cleanClientId,
          code,
          code_verifier: verifier,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });
        if (cleanClientSecret) {
          tokenBody.set('client_secret', cleanClientSecret);
        }

        const tokenResp = await fetch(GOOGLE_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenBody.toString(),
        });

        const tokenData = await tokenResp.json();
        if (!tokenResp.ok || !tokenData.access_token) {
          const msg =
            tokenData.error_description ||
            tokenData.error ||
            `Token exchange failed (${tokenResp.status}).`;
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderResultHtml(
              false,
              `${msg}. If using a Google Cloud "Desktop app" OAuth client, make sure you included its Client Secret in the setup dialog.`,
            ),
          );
          finishError(
            new Error(
              `${msg} (Note: Google Cloud "Desktop app" OAuth clients require both Client ID and Client Secret.)`,
            ),
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderResultHtml(
            true,
            'You are now connected to Google Drive. You can close this browser tab and return to VaultLedger.',
          ),
        );

        finishSuccess({
          accessToken: tokenData.access_token,
          expiresIn: tokenData.expires_in || 3500,
          refreshToken: tokenData.refresh_token || null,
        });
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderResultHtml(false, 'Unexpected error completing sign-in.'));
        finishError(err instanceof Error ? err : new Error('Unexpected OAuth error.'));
      }
    });

    const cleanup = () => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      try {
        server.close();
      } catch {
        // Ignore close error
      }
    };

    const finishSuccess = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    server.on('error', (err) => {
      finishError(new Error(`Failed to start local OAuth callback server: ${err.message}`));
    });

    server.listen(0, '127.0.0.1', async () => {
      const address = server.address();
      const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;

      const authParams = new URLSearchParams({
        client_id: cleanClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: DRIVE_SCOPES,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
      });
      if (prompt) {
        authParams.set('prompt', prompt);
      }

      const authUrl = `${GOOGLE_AUTH_ENDPOINT}?${authParams.toString()}`;

      timeoutHandle = setTimeout(() => {
        finishError(new Error('Google sign-in timed out after 3 minutes. Please try again.'));
      }, 3 * 60 * 1000);

      try {
        await shell.openExternal(authUrl);
      } catch (err) {
        finishError(
          new Error(`Failed to open system browser for Google sign-in: ${err.message}`),
        );
      }
    });
  });
}

async function refreshGoogleAccessToken({ clientId, clientSecret, refreshToken }) {
  const body = new URLSearchParams({
    client_id: String(clientId || '').trim(),
    refresh_token: String(refreshToken || '').trim(),
    grant_type: 'refresh_token',
  });
  if (clientSecret && String(clientSecret).trim()) {
    body.set('client_secret', String(clientSecret).trim());
  }

  const resp = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Failed to refresh Google token.');
  }

  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in || 3500,
  };
}

module.exports = {
  signInWithGoogleLoopback,
  refreshGoogleAccessToken,
};
