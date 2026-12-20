# Recording Angel for Expo

This React Native client lets listeners join a live meeting without signing in and open shared transcripts. Use the web app to host real audio, sign in, save meetings or edit transcripts.

## Install on Android

1. Sign in to GitHub and open [the workflow runs](https://github.com/Pharoh-Ramses/recording-angel/actions/workflows/deploy.yml). Choose the latest run on `main` with a successful **Build signed Android APK** job.
2. Under **Artifacts**, download `Recording-Angel-<run number>.apk`. Open the file on your Android device and tap **Install**. If prompted, allow your browser or file manager to install this app.
3. Open Recording Angel and enter a meeting code or scan the host’s QR code. This build uses the live service and runs without Expo Go.

Each verified push to `main` builds an APK. To build one without restarting Railway, choose **Run workflow** on `main`. The workflow run number is the Android version code, so newer runs can update earlier installations.

The `android-signing` GitHub environment is restricted to the `main` branch. Its `ANDROID_KEYSTORE_BASE64` secret holds the base64-encoded PKCS#12 keystore (alias `recording-angel`), and `ANDROID_KEYSTORE_PASSWORD` unlocks it. Keep a private backup of both to sign future updates.

## Rehearse locally

Use the repository’s Bun version and Node 22.13+ or 24.3+. From the repository root, run

```sh
bun install --frozen-lockfile
bun run --cwd apps/mobile demo
```

1. Open the project with Expo Go for SDK 58. Scan the **terminal QR** to load the app on a phone on the same trusted Wi-Fi network. The phone needs access to both Metro on 8086 and the demo API on 3811. For a desktop preview, open [localhost:8086](http://localhost:8086) on the computer.
2. Choose **Try a live demo**. The app creates an English-to-Spanish session on the real Bun API in demo mode. The first sentence arrives in both languages. Subsequent sentences include interim speech, a translation preview and a final translation. No keys, database, microphone or paid services are needed.
3. Choose **Both**. Increase the text size, scroll up and wait for another sentence. Choose **Jump to latest** to follow again. Try dark mode and full screen. Background the app and return to check reconnection.
4. Enter the displayed code on another copy of the app or the local Expo web page. Pause, resume and end from the first device. Confirm that a new join after ending gets a closed session. The demo controls belong to the screen that started the rehearsal. Leaving that screen drops the controls.
5. Stop Metro and the demo API with Ctrl+C. They run separately from the Next.js demo. The two demos have different room lists.

For local Android emulators, the following alternative keeps Metro on localhost. Forward both ports, then enter `exp://127.0.0.1:8086` in Expo Go. With multiple devices, pass `-s <serial>` to adb.

```sh
adb reverse tcp:8086 tcp:8086
adb reverse tcp:3811 tcp:3811
bun run --cwd apps/mobile demo --localhost
```

## Join a real meeting

Run `bun run --cwd apps/mobile live` and open the project in Expo Go. Enter the host's eight-character code, paste a link like `https://recordingangel.org/s/ABCD1234`, or use **Scan QR code** for the **host’s QR**. The app asks for camera permission only when you choose to enable the scanner. A shared read-only transcript link uses `https://recordingangel.org/share#<token>`. The camera and input use the same validation.

The default native endpoints match this repository's deployment. To connect to another installation, set these two public origins in `apps/mobile/.env.local` and restart Metro. Omit trailing slashes and paths.

```ini
EXPO_PUBLIC_API_URL=https://api.example.org
EXPO_PUBLIC_WEB_ORIGIN=https://captions.example.org
```

The web origin must match the API's `WEB_ORIGIN`. Native WebSockets send that origin. Browsers supply their own origin, so the local Expo web preview is intended for the isolated rehearsal. To use a different local host's sessions, point the API URL at its reachable LAN address and the web origin at that host's configured origin. Use HTTPS for deployed services. Never put secrets in Expo public variables.

Installed app builds register `recordingangel://s/ABCD1234`. In Expo Go, use `exp://<metro-host>:8086/--/s/ABCD1234`. HTTPS invites can be pasted or scanned in the app. Opening HTTPS links directly from other apps would require domain association on the host and native signing configuration.

## Reading behavior

The reader starts in the translation language and supports every language pair in `@angel/protocol`. Choose either language or both. The interface is in English or Spanish. Arabic lines use right-to-left layout. The screen stays awake during an open meeting. Turn on the system's reduced motion setting to skip word pacing and scroll animation.

The live feed holds up to 100 captions in memory. A fresh connection gets the server snapshot of up to 50 recent captions. Reconnects clear provisional text while retaining confirmed lines until the new snapshot arrives. Each translation preview, correction or withdrawal replaces its row by ID. An end or missing-session response stops automatic retries. No captions, links or previews are written to local storage.

## Verify

From `apps/mobile`, run

```sh
bun run typecheck
bun run test
bun run expo install --check
bunx expo-doctor
bun run expo export --platform all
bun run test:expo
```

The Bun tests use an ephemeral API port. The Playwright suite starts Expo and the demo API on 8086 and 3811, or uses an existing mobile demo with `REUSE_MOBILE_DEMO=true`. Install Chromium with `bunx playwright install chromium` or set `CHROMIUM_PATH` to a local executable. The suite exercises two readers against the demo API and uses controlled socket and HTTP responses for preview withdrawal, reconnection and shared posts. An Expo export checks bundling. Use the rehearsal above for native device checks.
