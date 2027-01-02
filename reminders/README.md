# Set up HabiTrack notifications

Schedules are off by default. You can save them locally before connecting. For alerts while HabiTrack is closed, deploy this personal Cloudflare Worker once and pair each device.

## Deploy

1. [Create a Cloudflare account](https://dash.cloudflare.com/sign-up), verify your email and open **Workers & Pages**. Set your workers.dev subdomain if prompted. The service uses one Worker, a minute-by-minute cron trigger and one D1 database. Normal personal use is intended to fit the free plan. Cloudflare usage limits apply.
2. On a computer with Git and Node.js 24 installed, open a terminal and run the following. If you already have a checkout, update it and start from the `reminders` folder.

   ```sh
   git clone https://github.com/socketrusts0z/habitrack.git
   cd habitrack/reminders
   npm ci
   npx wrangler login
   npm run setup
   ```

3. Approve Wrangler in the Cloudflare browser window. Setup creates or reuses the D1 database named `habitrack-reminders`, applies the schema, generates Web Push keys and a pairing code, and deploys the Worker. Keep the resulting **workers.dev URL** and **private pairing code**. Cron changes can take up to 15 minutes to propagate.
4. Save the local `.dev.vars.keys.json` securely. It contains the private signing key and code, is excluded from Git, and is uploaded as Worker secrets. Run setup from the same folder for updates. Losing this file and generating a different key pair means devices must disconnect and pair again. Use `npm run deploy` for code-only updates with the generated wrangler.jsonc. If schema.sql changes, run setup again so it applies the database schema before deploying.

This configuration permits the app origin `https://socketrusts0z.github.io`. For a different installation edit APP_ORIGIN (scheme and host only) and VAPID_SUBJECT in wrangler.example.json before setup. Use an HTTPS contact URL or mailto address for the subject.

## Pair your device

1. On iPhone or iPad with iOS/iPadOS 16.4 or later, use Safari → Share → Add to Home Screen, then launch the installed web app. On other devices use a browser with Web Push support.
2. Open **Settings → Notifications → Enable notifications**. Enter your Worker URL and pairing code. Tap **Connect this device**, allow notifications and choose **Send test notification**.
3. Open **Today → ⋮ → Reminders** on a habit. Enable it, choose weekdays and times, then save. The bell indicates a saved schedule. Check Settings for connection status.
4. In **Smart reminders**, choose any morning, streak, protein and evening alerts. Quiet hours suppress scheduled alerts during the selected interval. The test button bypasses quiet hours. **Hide details on lock screen** uses generic text for every notification and omits habit names from subsequent uploads.

## How delivery works

Each device has independent settings and progress. The app uploads an authenticated snapshot to your Worker, including a push subscription, time zone, schedule, relevant habit IDs and names, completion flags, and streaks or remaining protein when needed. Personal notes and full logs stay off the Worker. Device tokens and schedule settings are excluded from exported backups and GitHub sync. The pairing code authorizes new devices. Keep it private.

The Worker checks local wall-clock minutes, skips hidden and deleted habits after sync, and claims each scheduled slot once per device. Morning and evening summaries cover pending visible habits, respecting selected reminder weekdays. Streak alerts cover pending habits with a live streak. Protein reminders use the daily goal set in Settings → Nutrition, which defaults to 150 g. Delivery depends on connectivity and OS notification settings. Skipped clock minutes during daylight saving transitions can be missed. The Worker records the latest send outcome for each scheduled slot for 48 hours. It retries temporary failures up to twice when a retry can run promptly and the settings still match. A push service acceptance confirms submission, and phone settings still control whether an alert appears.

The latest local state syncs on connection, progress changes, returning online with the app open, and reopening the app. Offline completions or time zone changes can leave the server with older information until the next sync. **Disconnect this device** while online to delete its registration and delivery records before clearing browser storage.

## Deadline board

Use **Today → Add task** or **a habit’s ⋮ menu → Deadline** to put cards on the board. Each card can opt in to the grouped deadline reminder. The lead time is shared and can be changed in **Settings → Deadline board**. The Worker gets up to a week of upcoming groups from the device, including deadline and reminder times, pending counts, and up to three names if notification privacy is off. Reopen the app to refresh upcoming groups and sync changes made while offline.

Uploads to the Worker use HTTPS. The Worker needs to read scheduling details to deliver reminders and stores the snapshot in D1. With notification privacy on, deadline-group names stay on the device and push messages are generic. The Web Push payload sent by the Worker is encrypted for the subscribed device.

## Local checks

Run `npm test` in this folder for scheduler and Worker tests. Tests generate ephemeral keys and intercept outgoing push requests. To validate the build without a Cloudflare account run `npx wrangler deploy --dry-run --config wrangler.example.json`.
