# Recording Angel

Share live meeting captions with one link, a QR code or an eight-character code. A host signs in with Clerk and chooses the spoken language and one translation. Anyone can read either language or both without an account.

Choose any two of Arabic, Chinese, English, French, German, Hindi, Italian, Japanese, Korean, Portuguese, Spanish and Vietnamese. Listener controls follow the selected caption language. The home screen, host tools and dashboard are available in English and Spanish.

The [React Native listener](apps/mobile/README.md) joins live meetings and opens shared transcripts. [Install the Android APK](apps/mobile/README.md#install-on-android) from GitHub Actions, or try the mobile rehearsal with Expo Go. For the rehearsal, install dependencies at the repository root and run `bun run --cwd apps/mobile demo`. The Expo demo uses its own API on port 3811 and Metro on port 8086. Use the web app to host a microphone session.

## Try a rehearsal

Install Bun 1.4.5 and Node.js 22.13 or newer. Run these commands at the repository root.

```sh
bun install
bun run demo
```

1. Open [localhost:3000](http://localhost:3000). Choose **Start a session**. Try the default English-to-Spanish pair or pick two languages, then choose **Start demo**.
2. Select **Open listener view** in the host panel. The listener view opens in the translation language unless you previously selected a language in this pair.
3. For Spanish, choose **Ambos idiomas** to see both languages. Adjust the text size with the plus and minus buttons.
4. Pause, resume, and end the session in the host tab.
5. Select **View transcript** to try the editor. Open **My meetings** to see the dashboard.

Demo mode uses sample captions and a simulated waveform. It uses the meeting name and first caption for the saved preview. The host tab keeps rehearsals and edits in session storage. Closing the tab clears them. Demo mode skips Clerk, rejects microphone uploads, and makes no Groq or xAI calls. Anyone who knows a demo code can control that demo. Use it only for rehearsals.

To scan a QR code on a phone, connect both devices to the same trusted Wi-Fi network. Replace the example address with your computer's LAN address. Stop the first demo and run the following command.

```sh
WEB_ORIGIN=http://192.168.1.20:3000 bun run demo
```

Open that same address on the host. The QR code uses the address in the host's browser. Both devices need access to ports 3000 and 3001. A localhost link only works on the device that created it.

## Start a live session

1. Get keys for [Clerk](https://dashboard.clerk.com/) and [xAI](https://console.x.ai/). For a private pilot, limit who can sign up to host through Clerk. Listeners stay public.
2. Create the local files below if they do not exist. Keep existing keys.
3. Add each value to its file. Use the same Clerk secret in both workspaces. Never prefix a secret with `NEXT_PUBLIC_`.

| File                                         | Values                                                  |
| -------------------------------------------- | ------------------------------------------------------- |
| [apps/web/.env.local](apps/web/.env.example) | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` |
| [apps/api/.env.local](apps/api/.env.example) | `CLERK_SECRET_KEY`, `GROK_API_KEY`                      |

4. Run `bun run dev` and open [localhost:3000](http://localhost:3000).
5. Choose **Start a session** and sign in or create an account. Choose the spoken language and the language to translate into. You can leave the meeting name blank to use the current date and time.
6. Get permission to record the meeting and send the audio for transcription. Select **Go live** and allow microphone access. Place the microphone near the speaker or use the sound system as the default input.
7. Watch the waveform for microphone input. The last few words can change as the speaker continues. Translations follow confirmed speech.
8. Share the link with the intended audience. The listener count shows connected listener tabs, including the host’s own listener preview if open. The host panel itself is excluded. Keep the host tab open and the device awake. After a reload in the same tab, choose **Start a session**, then **Return to** and **Resume**.
9. Select **End session** to close the live link. Choose **View transcript** to read the saved transcript.

## Review a transcript

Open **Dashboard** to find meetings you hosted or saved. Filter by **Hosted** or **Saved**, or search meeting names, post titles and summaries in either language.

After a session ends, the host can select **Edit transcript**. Use the two language tabs to correct each version. Leave a blank line between paragraphs. **Save changes** updates both versions for everyone who has access. A second editor must reload if someone saved a newer version.

Listeners who sign in and select **Save transcript** during a session keep read access. Only the host can create or revoke a read-only link after the session ends. Revoking a link leaves saved readers' access intact. **Delete transcript** removes the post, any remaining recording, captions and reader access. It also disables the link.

## How the saved transcript works

`GROK_API_KEY` enables [Grok speech recognition](https://docs.grok.com/developers/model-capabilities/audio/speech-to-text) and Grok 4.3 translation for new recordings. Keep this key on the API service and restart the API after changing it. For names or specialized vocabulary, set `GROK_KEYTERMS` to a comma-separated list such as `Stake Conference,Book of Mormon,Melchizedek`. Both transcription passes use the same hints. Use up to 100 terms of 50 characters each.

When a session ends or expires, the API sends the full recording to xAI for a fresh transcript. Grok 4.3 translates the text in groups, then suggests titles, summaries and paragraph breaks. All translation and formatting requests use `store: false`. The app builds the paragraphs using the transcript and its translation. Earlier talks keep their original text.

The live text remains available while the saved transcript is in progress. If processing fails, open the transcript to retry or edit the text. You can retry once per minute. The API processes one talk at a time and resumes pending work on restart. A restart during a provider request can incur a second charge.

## Temporary audio

The API keeps raw audio in `RECORDING_DIR`, which defaults to `apps/api/.recordings` in local development. Use a private, persistent directory on the API host. Keep it outside public web folders and exclude it from backups. No listener or library link serves the audio. Allow about 115 MB per recorded hour, plus space for simultaneous meetings and retries.

The API removes its copy once the rebuilt bilingual captions are saved, when the host saves a manual replacement or deletes the talk, or when the 24-hour retry window after the session ends expires. The API checks for expired files while running and on startup. If the service is offline at the deadline, cleanup runs when it restarts. This policy applies to the app's own files. Check your provider settings separately.

## Run for a group

Use an HTTPS web origin that phones can reach. The microphone needs a secure browser context or localhost. Run one persistent Bun API process behind HTTPS with WebSocket upgrades enabled. The API orders captions and tracks listeners in that process.

- Set `WEB_ORIGIN` on the API to the web origin, such as `https://captions.example.org`.
- Set `NEXT_PUBLIC_API_URL` on the web app to the API origin, such as `https://api.example.org`, before building. Use an origin without a path. Configure the web origin in Clerk.
- Set `TURSO_DATABASE_URL` to a `libsql://` database and set `TURSO_AUTH_TOKEN` on the API. Without a URL, the API creates `apps/api/local.db`. It creates tables on startup. The first startup with multilingual support migrates existing English/Spanish captions to original and translated text in one transaction. Back up the database before upgrading. Older API versions expect the previous column names.
- Leave demo mode off. Run `bun run build` and `bun run start`. The default ports are 3000 for Next.js and 3001 for Bun.
- Rehearse with a bilingual listener in the room. Check names, specialized terms, and the delay before using captions in a meeting.

## Deploy on Railway

The pilot uses a dynamic Railway Website named `recording-angel-org` for [recordingangel.org](https://recordingangel.org) and a Bun service named `recording-angel-api`. Use the repository root as the build context for both. Set these variables in Railway before deploying.

| Service | Variables                                                                                                                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web     | `RAILWAY_DOCKERFILE_PATH=apps/web/Dockerfile`, `PORT=3000`, `NEXT_PUBLIC_API_URL` with the API origin, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` |
| API     | `RAILWAY_DOCKERFILE_PATH=apps/api/Dockerfile`, `PORT=3001`, `WEB_ORIGIN` with the web origin, `CLERK_SECRET_KEY`, `GROK_API_KEY`                               |

Mount a persistent volume at `/data` on the API. Its container defaults to `TURSO_DATABASE_URL=file:/data/angel.db`. The container stores temporary audio in `/data/.recordings`. Keep the volume even with hosted Turso. Use a single API replica and keep the cleanup process running. Deploy the API and web app together so hosts see the recording notice before they start.

Every push to `main`, including a merged pull request, starts the [deployment workflow](.github/workflows/deploy.yml). Merge between meetings because restarting the API disconnects listeners and interrupts uploads. After type checks and tests, GitHub Actions builds the Android APK alongside the Railway deployment. The deployment job deploys the API, checks `/health`, then deploys the web app and checks `/library`. Both services build from the repository root. Rebuild the web service whenever a `NEXT_PUBLIC_` variable changes.

Restrict the GitHub `production` environment to the `main` branch. Store a Railway project token scoped to this project's production environment there as `RAILWAY_TOKEN`. Keep application secrets in Railway. Leave Railway's GitHub autodeploys off to avoid duplicate releases. To retry a failed deployment, rerun the workflow for the latest commit on `main`.

The original `recording-angel` service serves only [the static redirect](deploy/redirect/_redirects) for `www` and older Railway links. Deploy that Website from `deploy/redirect` without environment secrets. The API accepts the canonical origin `https://recordingangel.org`. Keep the two Railway routing records and their ownership TXT records in Spaceship.

The [Railway Free plan](https://docs.railway.com/pricing/free-plan) puts idle services to sleep and stops them when the monthly allowance runs out. Start a rehearsal before the meeting to wake both services. Check usage limits and [xAI pricing](https://docs.grok.com/developers/pricing) for speech and text separately. For a public rollout, use a production Clerk instance and restrict who can host if you are covering their usage.

## How captions work

The host sends mono 16 kHz audio to the API over an authenticated WebSocket. Recording includes silence and quiet speech. **Pause** stops the microphone. **Resume** continues the same recording. The browser holds up to 15 seconds of unacknowledged audio in memory. On reconnect it resumes at the last byte the API saved. Closing the tab, a long outage or an interrupted microphone can still cause gaps.

The web recorder shows the spoken language on the left and the translation on the right. The columns scroll together. Each phrase keeps its own row, even if a later translation finishes first. A blue caret marks the current draft. **Expand captions** gives both languages more room.

Each room has one live Grok speech stream. The recorder displays each draft as soon as it arrives. The API gives an unfinished confirmed chunk up to 650 ms to join the next phrase. It saves confirmed speech and streams the translation into that row. If a longer phrase comes back unchanged or unusually short, the API retries it once without the previous context. This can incur an extra translation charge. If translation fails, the recorder marks the gap beside the original. Only completed translations are saved.

Scroll up to read earlier lines and select **Jump to latest** to follow the speaker again. Reduced motion skips word pacing and scroll animation. If live recognition fails, the API can still save audio for the second pass. Listeners who reconnect receive up to 50 recent captions, including active previews and the current draft.

For older clip sessions, keep `GROQ_API_KEY` on the API. With only this key configured, new sessions also use the previous [Groq Whisper](https://console.groq.com/docs/speech-to-text) clip workflow. This mode skips silence, uses Groq for translation, waits for bilingual caption pairs and stores no audio. It does not run a second pass. Older sessions continue in their original mode.

Sessions expire after 20 minutes without audio or a status change, or after three hours total. The live link closes at the end of the session. SQLite keeps the bilingual text until the host deletes the talk.

Each host can have three active sessions. Each started ten seconds of recorded audio, including silence, counts as one unit. A legacy clip also counts as one unit. The API allows 1,800 units per host per UTC day and 12,000 across the service. Translation, the second transcription pass and formatting incur additional charges. Set a separate budget with each provider.

## Verify changes

For live text and translation changes, run `bun run check:streaming` after installing Chromium. It measures delivery through the local API and checks rendering, corrections, reconnects and scroll position in the browser. See [Verifying live captions](docs/streaming.md) for the timing limits, research and a rehearsal checklist.

```sh
bun run typecheck
bun run test
bun run build
bunx playwright install chromium
bun run test:e2e
```

If Chromium is already installed, skip the download and set `CHROMIUM_PATH` to the executable. Stop other processes on ports 3000 and 3001 before starting the browser tests. The tests start their own demo, decode the QR image, and exercise guest access, reconnection, meeting controls, microphone cleanup, the dashboard, and editing. The API tests use local SQLite, signed test tokens, and local substitutes for Clerk's key service, Groq, and xAI. They do not use paid services.

To test a running demo, set `DEMO_URL` to its web origin. The browser tests expect both services in demo mode.
