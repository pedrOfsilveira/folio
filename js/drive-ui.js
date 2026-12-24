import { ProgressSync } from './progress.js';
import { Drive } from './drive.js';

// Optional shared web client ID for this deployment. Never put a client secret here.
const deploymentId = '489914370256-mb68mlvg9cg1a40d3sg61n75fnnio8ng.apps.googleusercontent.com';
const setting = 'drive-client-id:' + new URL('../', import.meta.url).pathname;
const scope = 'https://www.googleapis.com/auth/drive.appdata';
let clientId = deploymentId;
if (!clientId) {
  try { clientId = localStorage.getItem(setting); } catch { /* Storage disabled */ }
}
let drive, timer, expiry, panel, app, busy = false, ready = false;
let message = '', snapshots = [];
let syncMessage = '';

function syncStatus(text) {
  syncMessage = text;
  if (panel?.isConnected) panel.querySelector('#sync-state').textContent = text;
}

function stopSync() {
  app?.progress?.stop();
  if (app) app.progress = null;
  syncStatus('');
}

function status(text) {
  message = text;
  if (panel?.isConnected) panel.querySelector('output').textContent = text;
}

function render() {
  if (!panel?.isConnected) return;
  const q = selector => panel.querySelector(selector);
  q('details').hidden = !!drive || !!deploymentId;
  q('#drive-connect').hidden = !!drive || !clientId;
  q('#drive-actions').hidden = !drive;
  q('#drive-disconnect').hidden = !drive;
  q('#sync-controls').hidden = !drive;
  q('#drive-sync').checked = !!app.progress;
  syncStatus(syncMessage);
  q('#drive-auto').checked = !!timer;
  q('#drive-actions').disabled = busy;
  q('#drive-connect').disabled = busy;
  q('#drive-connect').textContent = ready ? 'Connect Google Drive' : 'Load Google sign-in';
  q('#drive-save-id').disabled = busy;
  q('#drive-restore').disabled = !snapshots.length;
  q('#drive-backup').disabled = !app.metas.length;
  const list = q('#drive-list');
  const picked = list.value;
  list.replaceChildren(...snapshots.map(s => new Option(new Date(s.createdTime).toLocaleString(), s.id)));
  if (snapshots.some(s => s.id === picked)) list.value = picked;
  list.hidden = !snapshots.length;
  q('#drive-latest').textContent = snapshots.length
    ? 'Latest backup · ' + new Date(snapshots[0].createdTime).toLocaleString() : 'No backups found';
  status(message);
}

function stop(text) {
  stopSync();
  clearInterval(timer);
  clearTimeout(expiry);
  timer = null;
  drive?.close();
  drive = null;
  snapshots = [];
  busy = false;
  status(text);
  render();
}

async function run(action) {
  if (busy || !drive) return;
  const current = drive;
  busy = true;
  render();
  try {
    await action(current);
  } catch (error) {
    if (current !== drive) return;
    if (!current.token) return stop('Session expired. Reconnect to continue.');
    status(error instanceof TypeError ? 'Could not reach Drive. Check your connection and retry.' : error.message);
  } finally {
    if (drive === current) {
      busy = false;
      render();
    }
  }
}

async function refresh(current) {
  const list = await current.snapshots();
  if (current === drive) snapshots = list;
}

function backup() {
  return run(async current => {
    if (app.importing || app.backing) throw Error('Wait for the current import or backup to finish.');
    app.saveNow();
    const progress = text => { if (current === drive) status(text); };
    progress('Preparing library…');
    const changed = await current.backup(app.metas, progress);
    await refresh(current);
    if (current !== drive) return;
    if (changed && panel?.isConnected) panel.querySelector('#drive-list').selectedIndex = -1;
    status(changed ? 'Backup saved to Google Drive.' : 'Already backed up. No changes found.');
  });
}

async function restore(current) {
  const id = panel.querySelector('#drive-list').value;
  const snapshot = snapshots.find(item => item.id === id);
  if (!snapshot || !confirm('Merge this backup into your library? Existing books stay. Newer reading positions may replace older ones.')) return;
  const prepared = await current.restore(snapshot, text => { if (current === drive) status(text); });
  if (current !== drive) return;
  status('Verified. Restoring library…');
  app.ui.closePanel();
  await app.bringBack(null, prepared);
  if (current === drive) status('Connected to Google Drive.');
}

function loadGoogle() {
  if (busy || ready) return;
  busy = true;
  status('Loading Google sign-in…');
  render();
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.onload = script.onerror = () => {
    ready = !!window.google?.accounts?.oauth2;
    busy = false;
    status(ready ? 'Ready to connect.' : 'Google sign-in unavailable. Check your connection and try again.');
    if (!ready) script.remove();
    render();
  };
  document.head.append(script);
}

function connect() {
  if (!ready) return loadGoogle();
  if (busy || drive) return;
  busy = true;
  status('Choose your Google account…');
  render();
  const failed = () => stop('Sign-in was cancelled or blocked. Allow pop-ups and check the OAuth setup.');
  try {
    const oauth = window.google.accounts.oauth2;
    const client = oauth.initTokenClient({
      client_id: clientId, scope, include_granted_scopes: false,
      error_callback: failed,
      callback: response => {
        if (response.error || !response.access_token || !oauth.hasGrantedAllScopes(response, scope)) return failed();
        drive = new Drive(response.access_token);
        expiry = setTimeout(() => stop('Session expired. Reconnect to continue.'), Number(response.expires_in || 3600) * 1000);
        busy = false;
        status('Checking backups…');
        run(async current => {
          await refresh(current);
          if (current === drive) status('Connected for this session.');
        });
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  } catch { failed(); }
}

export function mountDrive(root, application) {
  app = application;
  panel = root;
  root.innerHTML = `
    <div class="line"><span>Google Drive</span><button class="btn" id="drive-disconnect" hidden>Disconnect</button></div>
    <div class="drive-info">
      <p lang="en">Optional backups include books, notes, progress and settings. Folio can only access its own Google Drive folder. <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a></p>
      <p lang="pt-BR">O backup opcional inclui livros, notas, progresso e configurações. O Folio só acessa sua própria pasta no Google Drive. <a href="privacy-pt-br.html" target="_blank" rel="noopener">Política de privacidade</a></p>
    </div>
    <details>
      <summary>Set up Google Drive</summary>
      <ol>
        <li>In a <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud project</a>, enable the <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener">Drive API</a>.</li>
        <li>Set up <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google Auth Platform</a>. Use External, Testing and add permitted test users. Add the drive.appdata scope.</li>
        <li>Create a <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener">Web application client</a>. Add this exact JavaScript origin without a path:<br><code></code></li>
      </ol>
      <label>Public OAuth client ID<input id="drive-id" type="text" placeholder="…apps.googleusercontent.com" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <p class="quiet">Use a trusted project. Never enter a client secret. Saved on this device only.</p>
      <button class="btn" id="drive-save-id">Save client ID</button>
    </details>
    <button class="btn" id="drive-connect" hidden>Connect Google Drive</button>
    <fieldset id="sync-controls" hidden>
      <label><input type="checkbox" id="drive-sync"> Sync reading progress this session</label>
      <p class="quiet" role="status" id="sync-state"></p>
    </fieldset>
    <fieldset id="drive-actions" hidden>
      <button class="btn main" id="drive-backup">Back up now</button>
      <label><input type="checkbox" id="drive-auto"> Back up every 15 minutes this session</label>
      <p class="quiet" id="drive-latest"></p>
      <select aria-label="Backup date" id="drive-list"></select>
      <div class="line"><button class="btn" id="drive-restore">Restore</button><button class="btn" id="drive-refresh">Refresh</button></div>
    </fieldset>
    <output aria-live="polite"></output>`;
  const q = selector => root.querySelector(selector);
  q('code').textContent = location.origin;
  q('#drive-id').value = clientId || '';
  q('details').open = !clientId;
  q('#drive-save-id').onclick = () => {
    const id = q('#drive-id').value.trim();
    if (!/^\d+[\w-]*\.apps\.googleusercontent\.com$/.test(id)) return status('Enter a Google web client ID ending in .apps.googleusercontent.com.');
    try { localStorage.setItem(setting, id); }
    catch { return status('Allow browser storage to save the client ID.'); }
    clientId = id;
    q('details').open = false;
    status('Client ID saved.');
    render();
    loadGoogle();
  };
  q('#drive-connect').onclick = connect;
  q('#drive-disconnect').onclick = () => stop('Disconnected. Your backups remain in Drive.');
  q('#drive-sync').onchange = event => {
    stopSync();
    if (event.target.checked && drive) {
      app.progress = new ProgressSync(app, drive, syncStatus, () => stop('Session expired. Reconnect to continue.'));
    }
  };
  q('#drive-backup').onclick = backup;
  q('#drive-refresh').onclick = () => run(async current => {
    await refresh(current);
    if (current === drive) status('Backup list refreshed.');
  });
  q('#drive-restore').onclick = () => run(restore);
  q('#drive-auto').onchange = event => {
    clearInterval(timer);
    timer = null;
    if (event.target.checked) {
      timer = setInterval(() => {
        if (!document.hidden && navigator.onLine && app.metas.length && !app.importing) backup();
      }, 15 * 60 * 1000);
      status('Automatic backups run while Folio is visible and connected.');
    } else status('Automatic backups off.');
  };
  render();
  if (clientId && !ready) loadGoogle();
}
