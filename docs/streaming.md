# Verifying live captions

Run the following command at the repository root after `bun install`. Leave ports 3000 and 3001 free for the test demo. The check uses Playwright Chromium or falls back to `/usr/bin/chromium`. To select another executable, set `CHROMIUM_PATH`.

```sh
bun run check:streaming
```

The check exits nonzero on a failed assertion. It uses generated audio, local WebSocket and HTTP servers, in-memory SQLite and Chromium. It needs no meeting recordings, accounts or paid provider calls.

## What to look for

| Check                      | Expected behavior                                                                                                                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locked chunk to listener   | The usual unfinished-chunk wait is 250 ms. English → Spanish can wait another 1,400 ms for a short fragment or a split name when a draft continuation is visible. A second lock or an utterance final releases it immediately. The ordinary local replay allows 600 ms including scheduling, storage and socket delivery. |
| Complete words to listener | A local translation server sends complete words and part of the next word, then waits. A listener must get the complete words within 500 ms while the provider response is still open. The database target must still be empty.                                                                                           |
| Corrections and failures   | A brief source retreat followed by an extension does not erase the line. A failed translation withdraws its preview. A second request can finish ahead of a stalled first request and updates its own caption.                                                                                                            |
| Recorder                   | With the browser clock stopped, the full draft appears immediately. Source and target stay on the same row at desktop and phone widths. A delayed database write leaves new speech visible as a draft until each saved phrase replaces its part.                                                                          |
| Listener order             | Later translations wait up to 900 ms for earlier ones. Late finals fill their original rows without replaying previews.                                                                                                                                                                                                   |
| Listener pacing            | The first word of the active translation appears immediately. Once released in order, a translation can wait up to 480 ms for earlier words to finish appearing. Its own reveal takes up to 320 ms for a streaming update or 600 ms for a complete caption.                                                               |
| Reading position           | Confirmation reuses the draft paragraph. The browser eases short downward moves over 140 ms. Scrolling up interrupts following. A late translation above the reader moves the anchored paragraph by less than two pixels. Reduced motion skips pacing and scroll animation.                                               |

The two printed timings measure from an injected provider event to a local listener. They exclude speech recognition, model generation, internet latency and display painting. The browser tests exercise the display separately. The thresholds are regression checks with scheduling headroom.

Web and mobile listeners keep only the latest update for each waiting translation. The API runs up to four translations per room concurrently, gives each active translation 12 seconds and stops sending updates when a line leaves its 50-caption window. Pausing or ending shows all completed lines and discards previews. The recorder and the source text in bilingual mode continue to update immediately as each source phrase arrives. Audio is forwarded after writing but before disk sync; acknowledgements still wait for sync.

For English → Spanish, a completed translation of an unfinished phrase can also prevent repetition. If the next response starts with the entire preceding Spanish fragment (at least three words), the translator withholds that prefix until it sees a new word. It keeps a full repeat if there is no continuation or the English itself repeats at the boundary. It never waits for an earlier translation request to complete. See the [October conference comparison](../reports/Conference%20caption%20competition.md) for the evaluation.

For a source with at least five words containing letters, the live translator retries an exact copy ignoring case, or a response that has at most a third of both the original length and word count. The retry uses the phrase alone within the original 12-second deadline. A second suspect result produces a gap. These checks can miss omissions or flag legitimate short translations. The recorder uses the live field `translationFailed` to distinguish a gap from work in progress, even after the room warning clears.

To see the sequence, run `bun run demo` and open a bilingual listener. The first sample comes as a pair. Later samples show a source draft, confirmed text, a translation preview and its completion. Scroll back, wait for an update, then choose **Jump to latest**. Pause and resume while words are appearing. Try an English–Japanese pair to check word boundaries without spaces.

## Design evidence

[Wispr Flow describes a 700 ms budget](https://wisprflow.ai/post/technical-challenges) from the end of speech through transcription and formatting. [Its dictation interface waits for context](https://wisprflow.ai/post/designing-a-natural-and-useful-voice-interface) before inserting text. Meeting listeners need feedback throughout a long utterance. Here, the useful principle is to measure each stage separately and avoid waiting for unrelated work.

[Google Research studied caption flicker](https://www.research.google/blog/modeling-and-improving-text-stability-in-live-captions/) and found that stabilizing existing text and smoothing motion improved reading comfort. [Amazon Transcribe explains how it limits revisions](https://docs.aws.amazon.com/transcribe/latest/dg/streaming-partial-results.html) to the tail of an utterance. Recording Angel keeps confirmed words in place, gives interim revisions that would erase words a 120 ms window to settle, and accepts genuine corrections. The tests check visible prefixes, paragraph identity and scroll position. They do not reproduce Google's video-based flicker metric.

[Grok speech recognition](https://docs.grok.com/developers/model-capabilities/audio/speech-to-text) distinguishes interim guesses, locked chunks and stitched utterances. The app asks for 400 ms of silence before an utterance final. Translation starts after a confirmed source write, with up to two requests per room and the preceding source text as context. This avoids repeatedly translating changing guesses. The shorter wait can split a longer thought into more translation requests. Check idioms, names, numbers and clause boundaries with a bilingual listener before a live rollout.

[Grok text streaming](https://docs.grok.com/developers/model-capabilities/text/streaming) delivers text deltas over server-sent events. The API holds the open word, uses language-aware boundaries for Japanese and Chinese, and coalesces updates after the first preview. Live socket events and snapshots carry the optional `caption.translationDraft`. A new source caption can also carry the remaining `draft`. Clients replace a caption by ID. A completed response replaces the preview, and an interrupted one removes it. Only validated final translations go into storage.

## Checking a real session

Use consented speech and two devices on the intended network. Include pauses, a run of continuous speech, a self-correction, a name and a number. For each utterance, note when speech starts, when the first source word appears, when the phrase ends, and when the first and last translated words appear. Check the median and slowest cases separately, count erased words and repeated phrases, and compare meaning with a bilingual reader. Repeat with the same material after changing a timing setting. Keep measurements free of transcript text.
