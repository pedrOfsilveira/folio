# Google Drive backups and reading progress on GitHub Pages

Folio can back up each reader's library directly to their own private Google Drive app folder. The site remains static. Local ZIP backup and offline reading work without Google. Backups are restored manually. Reading progress has its own optional sync control.

## One-time setup for the project owner

1. Create or select a project in [Google Cloud](https://console.cloud.google.com/projectcreate). Enable the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) in that project.
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Set the app name and support contact. Choose **External** and leave the publishing status at **Testing**. Under **Audience**, add your Google account and any permitted readers as **Test users**. Google enforces this list for that OAuth project. The public Folio site remains available to everyone.
3. In **Data Access**, add only `https://www.googleapis.com/auth/drive.appdata`.
4. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Web application**. For this fork add `https://pedrofsilveira.github.io` under **Authorized JavaScript origins**. Use the site origin without a path or trailing slash. For local testing add `http://127.0.0.1:3000` separately. No redirect URI is needed for the popup token flow. Google authorizes an entire origin, so host only trusted code there.
5. This fork sets the public web client ID in `deploymentId` in `js/drive-ui.js`. Readers connect their own accounts without entering an ID. If you host your own fork, use your own project and ID and update the service worker cache version. Never publish a client secret, password, or token. Keep using the same Google Cloud project to access existing backups.

## Back up and restore

- Tap **Load Google sign-in**, then **Connect Google Drive**, select the intended Google account, then choose **Back up now**. Wait for confirmation. Sign-in alone does not upload anything.
- Optional automatic backups run every 15 minutes while the page is visible, online and authorized. A reload, disconnection or expired Google token ends the session. Reconnect manually and enable automatic backup again. No refresh token is stored.
- On another device open the same deployment, connect the same account and choose a dated backup. **Restore** verifies the files before merging them into the local library. Missing books are added. Matching books keep local content and merge bookmarks, missing sticky notes and marks on unmarked pages. Recent reading positions take precedence. Settings and reading statistics restore only into an empty library. Keep a local ZIP before merging.
- **Disconnect** ends Folio's local session. Manage Google's authorization under [account connections](https://myaccount.google.com/connections).

## Sync the current page

On both devices, import the same file or restore a backup, connect the same Google account and enable **Sync reading progress this session** in Settings. No backup needs to be scheduled. Reconnect and enable the option again after a reload or authorization expiry.

Folio checks the open book on opening, focus, return online and every 15 seconds while visible. It sends the saved page about three seconds after you stop turning pages or when you close the book. Offline changes stay local until reconnecting. After a reload, reopen the book with sync enabled. Keep the app visible until it reports **Page synced** before switching devices.

Each browser updates a separate metadata record per book in the hidden folder. The file fingerprint and page count determine the record name. Only the page, timestamp and random writer ID are stored in its properties. Devices should use automatic clock settings. The latest timestamp wins even when you read backwards. You can decline a newer page and keep your local place. Different editions and page counts do not match. No books, notes, bookmarks or statistics are transferred by this feature. Deleting hidden app data removes both sync records and backups.

## Storage and privacy

The [app data folder](https://developers.google.com/workspace/drive/api/guides/appdata) is hidden from the normal Drive file list. Backups include original books, PDF copies, covers, annotations, progress, statistics and settings. They use Drive storage and have no additional client-side encryption. Reader identity and backup contents stay out of the GitHub repository.

Folio checks files in 4 MiB pieces and uploads only missing pieces. Each completed backup publishes a dated manifest after its pieces arrive. Interrupted uploads can reuse uploaded pieces on retry. Identical consecutive backups create no new snapshot. Old versions and unused pieces are retained, including copies of locally deleted books. To erase all cloud copies, use Drive's **Settings → Manage apps** controls for deleting hidden app data. Removing that data is permanent.

## Local verification

With Folio served at port 3000, run `python tests/drive_smoke.py` and `python tests/progress_smoke.py` with Python Playwright and Chromium. This uses simulated Google authorization and Drive responses. For a live check, back up a small test book, then restore in a separate browser profile using the same project and Google account.
