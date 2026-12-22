# President Oaks live caption trial

**Keep Grok for now.** Low-latency AssemblyAI tied Grok on English word errors and came within 0.1 seconds on median Spanish timing. Grok was faster on the slowest 5% of shared Spanish landmarks (2.98 vs 5.65 seconds at P95). With only 23 landmarks, that percentile is the second-slowest observation, not a reliable forecast for other speakers.

**Test phrase grouping next.** Grok produced eight one- or two-word segments, versus none for AssemblyAI. Around 2:35, Grok split the Church name after “Jesus,” and the Spanish repeated part of the name. Low-latency AssemblyAI kept the sentence together and avoided that repetition with the same translator. Both produced awkward repetitions around the temple doors. Both AssemblyAI runs changed the series title *Dedicate* to *dedicated*. None reproduced the official Spanish title *Dedicación* correctly. These are spot checks, not a blinded quality rating.

Try keeping English drafts immediate while combining very short fragments for Spanish, especially around dates and names. Replay this sample and a noisy meeting before changing providers. Recheck Soniox after resolving its [HTTP 402 balance or usage-limit error](https://soniox.com/docs/stt/api-reference/websocket-api).

Source: [Closing Remarks, October 2026](https://www.churchofjesuschrist.org/study/general-conference/2026/10/510oaks?lang=eng) · [Official captions](https://binary-lookup.churchofjesuschrist.org/v1/assets/dtt1negoqk5uavxeprxqaetxaju74xeg96uapyi2/default/default.vtt) · [Spanish text](https://www.churchofjesuschrist.org/study/general-conference/2026/10/510oaks?lang=spa)

The comparison lab received the full 185.62-second English MP3 as mono 16 kHz PCM at real-time speed in 120 ms frames. Grok and AssemblyAI used Grok 4.3 for Spanish. Groq used its existing clip translator (GPT-OSS 120B). The second AssemblyAI replay set `mode=min_latency` and `max_turn_silence=640` ms. Soniox v6 rejected both sessions with HTTP 402 before processing audio.

## English transcript accuracy

Minimum word edits against the 294-word closed-caption reference, ignoring case and punctuation and standardizing dates, selected number forms and the website. The published article omits six words from those captions. This measures the live source, before any post-meeting rebuild.

|Pipeline|Substitutions|Deletions|Insertions|Word error rate|
|---|---:|---:|---:|---:|
|Grok 2.0|1|0|1|0.68%|
|Groq Whisper Turbo|1|51|0|17.69%|
|AssemblyAI 3.7 default|2|0|0|0.68%|
|AssemblyAI 3.7 low latency|2|0|0|0.68%|

Groq failed six clip requests, so its error rate includes gaps in delivery. The lab does not distinguish recognition failures from translation failures for those clips. A year read as 1843 instead of the published 1893 counts as a mismatch; this does not establish which date the speaker actually said.

## Start of speech and segmentation

Seconds from the first audible input (approximately 1.035 s into the recording). First text includes partial words. First Spanish requires at least three words. Short segments have one or two whitespace-separated words. Groq only returns text when its translation is ready.

|Pipeline|First text|First confirmed|First Spanish|Source segments|Short segments|
|---|---:|---:|---:|---:|---:|
|Grok 2.0|0.56|2.65|3.29|51|8|
|Groq Whisper Turbo|9.13|9.13|9.13|25|0|
|AssemblyAI 3.7 default|0.81|29.02|29.73|17|0|
|AssemblyAI 3.7 low latency|0.81|3.15|3.84|32|0|

## Timing by caption

Seconds after each official caption end, at the local WebSocket client. This includes provider processing and networking, but excludes production storage, listener ordering and browser rendering. Caption boundaries approximate speech timing. A negative value means text arrived before the official cue ended. Each summary uses only rows matched across all four runs, with the nearest-rank 95th percentile. These are within-talk measurements from one recording, not population estimates.

### Stable English including drafts

Earliest point when the normalized English prefix through the matched cue-final word stopped changing. Groq only sends complete clips.

|Cue|Cue end (s)|Grok 2.0|Groq Whisper Turbo|AssemblyAI 3.7 default|AssemblyAI 3.7 low latency|
|---:|---:|---:|---:|---:|---:|
|1|3.17|0.44|7.00|-0.12|-0.12|
|2|7.40|0.20|2.76|0.21|0.56|
|3|13.34|0.28|0.76|0.50|0.38|
|4|19.42|0.19|2.10|0.20|0.43|
|5|23.39|0.22|6.79|0.30|0.06|
|6|29.29|0.43|0.88|0.52|0.52|
|7|36.33|0.27|1.21|5.35|-0.17|
|8|41.37|0.23|0.72|0.31|0.32|
|9|46.18|0.36|0.50|0.43|0.31|
|10|50.88|-0.26|0.92|2.81|2.80|
|11|52.68|0.81|3.19|1.00|1.00|
|12|57.05|0.54|4.16|4.67|0.71|
|13|62.26|0.34|5.74|0.43|-0.02|
|14|70.10|0.51|2.77|0.50|0.51|
|15|77.44|0.17|0.66|0.62|0.24|
|16|80.71|-0.10|4.54|9.46|9.46|
|17|89.49|0.13|0.68|0.68|0.68|
|18|99.23|0.37|1.11|0.78|0.43|
|19|104.44|0.21|5.57|0.68|0.24|
|20|109.01|0.62|0.99|-0.24|-0.12|
|21|115.65|-0.04|0.64|-0.51|0.32|
|23|122.95|0.51|2.93|1.53|0.86|
|24|127.19|0.42|5.54|0.41|0.29|
|26|138.07|0.50|6.36|0.22|0.46|
|31|162.19|0.41|3.78|0.45|0.46|
|32|165.16|0.45|0.81|0.60|0.48|
|33|170.60|0.01|1.86|0.80|0.56|
|34|175.27|0.45|3.93|2.26|0.94|
|35|178.21|0.52|0.99|0.40|0.28|
|Median|29 cues|0.36|2.10|0.50|0.43|
|P95|29 cues|0.62|6.79|5.35|2.80|

### Confirmed English

Arrival of the committed text through that word. Unmatched final words are omitted.

|Cue|Cue end (s)|Grok 2.0|Groq Whisper Turbo|AssemblyAI 3.7 default|AssemblyAI 3.7 low latency|
|---:|---:|---:|---:|---:|---:|
|1|3.17|0.52|7.00|26.89|1.01|
|2|7.40|2.42|2.76|22.65|2.63|
|3|13.34|0.92|0.76|16.71|0.98|
|4|19.42|2.06|2.10|10.64|4.64|
|5|23.39|0.35|6.79|6.67|0.67|
|6|29.29|1.28|0.88|0.76|0.87|
|7|36.33|0.73|1.21|5.72|0.86|
|8|41.37|0.48|0.72|0.68|0.67|
|9|46.18|0.36|0.50|0.55|0.67|
|10|50.88|0.70|0.92|2.81|2.80|
|11|52.68|0.81|3.19|1.00|1.00|
|12|57.05|0.88|4.16|10.43|1.13|
|13|62.26|1.93|5.74|5.22|5.22|
|14|70.10|0.82|2.77|7.96|2.71|
|15|77.44|1.01|0.66|0.62|0.61|
|16|80.71|4.39|4.54|9.46|9.46|
|17|89.49|0.49|0.68|0.68|0.68|
|18|99.23|0.82|1.11|0.78|0.78|
|19|104.44|1.07|5.57|11.77|6.62|
|20|109.01|2.46|0.99|7.20|2.05|
|21|115.65|0.61|0.64|0.56|0.56|
|23|122.95|0.51|2.93|1.53|0.86|
|24|127.19|0.97|5.54|1.62|0.97|
|26|138.07|0.50|6.36|0.58|0.70|
|31|162.19|0.63|3.78|0.57|0.57|
|32|165.16|7.27|0.81|13.80|3.49|
|33|170.60|1.83|1.86|8.37|1.76|
|34|175.27|0.51|3.93|3.69|0.94|
|35|178.21|0.57|0.99|0.76|0.76|
|Median|29 cues|0.82|2.10|3.69|0.97|
|P95|29 cues|4.39|6.79|22.65|6.62|

### Spanish landmarks

Approximate translation timing: when the Spanish prefix through a corresponding term became stable. Word order and paraphrasing can shift these times. Only manually checked, shared landmarks are included. This is not a translation quality score.

|Cue|Cue end (s)|Grok 2.0|Groq Whisper Turbo|AssemblyAI 3.7 default|AssemblyAI 3.7 low latency|
|---:|---:|---:|---:|---:|---:|
|1|3.17|1.16|7.00|27.66|1.71|
|2|7.40|2.98|2.76|23.42|3.14|
|3|13.34|1.51|0.76|17.72|1.55|
|4|19.42|2.78|2.10|11.76|5.23|
|5|23.39|0.89|6.79|7.94|1.33|
|6|29.29|1.79|0.88|2.17|1.59|
|7|36.33|1.29|1.21|6.26|1.65|
|8|41.37|1.58|0.72|1.44|1.23|
|9|46.18|1.03|0.50|1.15|1.49|
|11|52.68|1.47|3.19|1.74|1.68|
|12|57.05|1.34|4.16|11.09|1.75|
|13|62.26|2.45|5.74|5.94|5.65|
|15|77.44|2.33|0.66|1.32|1.20|
|17|89.49|0.98|0.68|1.30|1.30|
|18|99.23|1.53|1.11|1.58|1.29|
|19|104.44|1.63|5.57|12.29|7.29|
|23|122.95|1.00|2.93|2.32|1.56|
|26|138.07|1.01|6.36|1.24|1.37|
|31|162.19|1.19|3.78|1.41|1.13|
|32|165.16|7.64|0.81|14.70|4.05|
|33|170.60|2.43|1.86|9.26|2.33|
|34|175.27|1.06|3.93|4.58|1.55|
|35|178.21|1.08|0.99|1.69|1.34|
|Median|23 cues|1.47|2.10|4.58|1.56|
|P95|23 cues|2.98|6.79|23.42|5.65|
