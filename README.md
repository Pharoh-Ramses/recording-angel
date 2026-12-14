# Recording Angel

Share live meeting captions with one link, a QR code or an eight-character code. A host signs in with Clerk and chooses the spoken language and one translation. Anyone can read either language or both without an account.

Choose any two of Arabic, Chinese, English, French, German, Hindi, Italian, Japanese, Korean, Portuguese, Spanish and Vietnamese. Listener controls follow the selected caption language. The home screen, host tools and dashboard are available in English and Spanish.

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

1. Get keys for one [Clerk application](https://dashboard.clerk.com/) and a [Groq project](https://console.groq.com/keys). For a private pilot, limit who can sign up to host through Clerk. Listeners stay public.
2. Create the local files below if they do not exist. Keep existing keys.
3. Add each value to its file. Use the same Clerk secret in both workspaces. Never prefix a secret with `NEXT_PUBLIC_`.

| File                                         | Values                                                  |
| -------------------------------------------- | ------------------------------------------------------- |
| [apps/web/.env.local](apps/web/.env.example) | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` |
| [apps/api/.env.local](apps/api/.env.example) | `CLERK_SECRET_KEY`, `GROQ_API_KEY`                      |

4. Run `bun run dev` and open [localhost:3000](http://localhost:3000).
5. Choose **Start a session** and sign in or create an account. Choose the spoken language and the language to translate into. You can leave the meeting name blank to use the current date and time.
6. Get the speaker's permission. Select **Go live** and allow microphone access. Place the microphone near the speaker or use the sound system as the default input.
7. Watch the waveform for microphone input. **Speech detected** means the audio crossed the recording threshold. **Transcribing** means the service is processing a clip.
8. Share the link with the intended audience. The listener count shows connected listener tabs, including the host’s own listener preview if open. The host panel itself is excluded. Keep the host tab open and the device awake. After a reload in the same tab, choose **Start a session**, then **Return to** and **Resume**.
9. Select **End session** to close the live link. Choose **View transcript** to read the saved transcript.

## Review a transcript

Open **Dashboard** to find meetings you hosted or saved. Filter by **Hosted** or **Saved**, or search meeting names, post titles and summaries in either language.

After a session ends, the host can select **Edit transcript**. Use the two language tabs to correct each version. Leave a blank line between paragraphs. **Save changes** updates both versions for everyone who has access. A second editor must reload if someone saved a newer version.

Listeners who sign in and select **Save transcript** during a session keep read access. Only the host can create or revoke a read-only link after the session ends. Revoking a link leaves saved readers' access intact. **Delete transcript** removes the post, original captions, and reader access, and disables the link.

## Enable automatic formatting

Set `GROK_API_KEY` to your xAI API key in `apps/api/.env.local` or on the Railway API service. Keep `GROQ_API_KEY` for live captions and translation. Keep both keys off the web service. Restart the API before starting a new session.

When a new session ends or expires, the API sends the numbered source captions to [Grok 4.3](https://docs.grok.com/developers/models/grok-4.3) through the xAI Responses API with low reasoning effort and `store: false`. The model returns titles and summaries in both languages and a list of paragraph breaks. The API builds the paragraphs from the original caption pairs. It skips empty sessions and never sends historical talks for automatic formatting.

Without a key, or if formatting fails, the host can still read and edit the transcript. After a failed request, the host can choose **Retry formatting** once per minute until a post is saved. The API processes one talk at a time and resumes interrupted work on restart. A restart during a request can incur a second charge.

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
| API     | `RAILWAY_DOCKERFILE_PATH=apps/api/Dockerfile`, `PORT=3001`, `WEB_ORIGIN` with the web origin, `CLERK_SECRET_KEY`, `GROQ_API_KEY`                               |

Mount a persistent volume at `/data` on the API. Its container defaults to `TURSO_DATABASE_URL=file:/data/angel.db`. For hosted Turso, omit the volume and set the remote URL and token described above. Keep a single API replica. Set `GROK_API_KEY` on the API to enable automatic formatting.

Every push to `main`, including a merged pull request, starts [Deploy to Railway](.github/workflows/deploy.yml). Merge between meetings because restarting the API disconnects listeners and interrupts uploads. GitHub Actions runs type checks and tests, deploys the API, checks `/health`, then deploys the web app and checks `/library`. Both services build from the repository root. Rebuild the web service whenever a `NEXT_PUBLIC_` variable changes.

Restrict the GitHub `production` environment to the `main` branch. Store a Railway project token scoped to this project's production environment there as `RAILWAY_TOKEN`. Keep application secrets in Railway. Leave Railway's GitHub autodeploys off to avoid duplicate releases. To retry a failed deployment, rerun the workflow for the latest commit on `main`.

The original `recording-angel` service serves only [the static redirect](deploy/redirect/_redirects) for `www` and older Railway links. Deploy that Website from `deploy/redirect` without environment secrets. The API accepts the canonical origin `https://recordingangel.org`. Keep the two Railway routing records and their ownership TXT records in Spaceship.

The [Railway Free plan](https://docs.railway.com/pricing/free-plan) puts idle services to sleep and stops them when the monthly allowance runs out. Start a rehearsal before the meeting to wake both services. Check the [Groq project limits](https://console.groq.com/settings/limits) separately. For a public rollout, use a production Clerk instance and restrict who can host if you are covering their usage.

## How captions work

The browser splits microphone input at pauses after four seconds, or after ten seconds of continuous speech. It skips silence and sends mono 16 kHz WAV clips to the API. The service uses [Groq Whisper Large V3 Turbo](https://console.groq.com/docs/speech-to-text) for transcription and [GPT-OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) on Groq for translation. It sends the same pair of captions to every listener. The server's Groq account pays once per clip regardless of the audience size. Processing and network time add to the clip length.

The app sends audio and text to Groq. It does not save audio files. Listeners who reconnect receive the last 50 caption pairs. Sessions expire after 20 minutes without an upload or status change, or after three hours total. The live code stops serving captions on end or expiry. SQLite keeps the full bilingual recording and its post until the host deletes the talk.

The default limits are three active sessions per host, 1,800 clip requests per host per UTC day, and 12,000 across the service. These guards limit request counts. Set a separate budget with your provider.

## Verify changes

```sh
bun run typecheck
bun run test
bun run build
bunx playwright install chromium
bun run test:e2e
```

If Chromium is already installed, skip the download and set `CHROMIUM_PATH` to the executable. Stop other processes on ports 3000 and 3001 before starting the browser tests. The tests start their own demo, decode the QR image, and exercise guest access, reconnection, meeting controls, microphone cleanup, the dashboard, and editing. The API tests use local SQLite, signed test tokens, and local substitutes for Clerk's key service, Groq, and xAI. They do not use paid services.

To test a running demo, set `DEMO_URL` to its web origin. The browser tests expect both services in demo mode.
