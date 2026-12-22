# Which English phrases should wait for Spanish?

**Use a short, selective wait and an exact-match check for repeated Spanish.** In 26 minutes of October 2026 conference speech the selected method let 444 of 464 source segments go through without an extra wait. It joined nine pairs and removed five clear instances of the translator repeating the entire preceding fragment. No English draft is held back.

The change is for live English → Spanish. It cannot repair a wrong name or date already present in English. It trades a longer delay on a small number of phrases for fewer misleading captions. If delay is the only consideration, the repeat check alone is preferable.

## Competition

Three independent implementations used punctuation, speaker cadence and grammar respectively. A fourth waited when a draft continuation was visible. The selective version required **both** visible following words and either a short unfinished fragment (up to three words) or a likely split proper name. It kept the existing 250 ms ordinary wait and allowed up to 1,400 ms extra, ending early on the next lock or speech final. It never translates speculative words.

The repeat check looks only at a finalized, unfinished Spanish fragment of at least three words. It suppresses an exact word-for-word echo at the start of the next translation, ignoring case and punctuation, and requires a new word after it. It skips the check when English overlaps at the boundary, when the two English phrases start with the same word or when the previous line is not ready. The same logic covers streaming previews.

| Method                                    | Translation segments | One or two words | Mean extra wait per original segment | Segments delayed |
| ----------------------------------------- | -------------------: | ---------------: | -----------------------------------: | ---------------: |
| Current pipeline / repeat check alone     |                  464 |               33 |                                 0 ms |                0 |
| Punctuation and phrase endings            |                  442 |               24 |                               275 ms |              129 |
| Adaptive speaker cadence                  |                  445 |               25 |                               230 ms |               75 |
| English grammar rules                     |                  454 |               28 |                                93 ms |               37 |
| Any visible continuation                  |                  451 |               28 |                               178 ms |               68 |
| **Selective continuation + repeat check** |              **455** |           **28** |                            **50 ms** |           **20** |

The wait column measures grouping alone, including timeouts, not network or end-to-end listener latency. All 464 source inputs were preserved in order for each replay. The selective rule waited 20 times, successfully joined nine times and timed out 11 times. Its average across _only the delayed segments_ was about 1.2 seconds. A new sentence or unrelated chunk can still arrive after the deadline.

## Blind evaluation

Two AI reviewers independently graded 87 distinct Spanish alternatives in 38 passages where at least two finalists differed. Identical outputs were presented once per passage, with randomized labels. Reviewers saw the English and preceding context, not provider settings. Ratings: 0 faithful, 1 minor awkwardness, 2 material error such as invented repetition or omission, 3 major loss. The reviewers were instructed not to penalize a faithful rendition of an English recognition error.

| Method                       | Material errors, reviewer 1 / 2 | Better than baseline, 1 / 2 | Worse, 1 / 2 |
| ---------------------------- | ------------------------------: | --------------------------: | -----------: |
| Existing pipeline            |                         16 / 15 |                           — |            — |
| Repeat check alone           |                         12 / 11 |                       4 / 4 |        0 / 0 |
| Punctuation                  |                           9 / 8 |                     14 / 12 |        1 / 2 |
| Adaptive cadence             |                          10 / 9 |                     13 / 11 |        0 / 0 |
| Grammar                      |                         12 / 10 |                       8 / 7 |        0 / 0 |
| **Selective + repeat check** |                       **8 / 7** |                 **12 / 10** |    **0 / 0** |

These are counts on changed passages, **not** a population error rate. The selective method had the fewest material errors in this round. Punctuation had the lowest total severity score but also caused some regressions. As a fairness check, applying the same echo removal to every method improved other contenders too. On 37 passages for which all resulting texts already had blind ratings, punctuation + repeat check had 6 / 5 material errors and adaptive + repeat check had 7 / 6, versus 8 / 7 for selective. Both slower methods added more than four times the mean wait. The 38th passage had a previously unrated variant and was excluded from that comparison.

Two more experiments changed the translation instruction alone or provided the last available Spanish line and unconfirmed English context. They occasionally improved phrasing but also introduced omissions or repetition. On 41 changed passages from the last four speakers, a separate blind reviewer rated the instruction change better 10 times and worse six times, and bilingual context better seven times and worse five times. The selected strategy improved one and tied 40 in that comparison. It made no joins on those last four talks; the improvement was the echo check. This is weak evidence for the generality of the grouping rule.

## Fresh live A/B check

For Oaks, Chibota and Bednar, a second real-time run sent the same live xAI recognition events to the original 250 ms pipeline and the implemented selective pipeline. Each side made independent translation requests. All 746 English words matched in order across the two sides. The new version used 106 translation requests versus 111, with no failed translations on either side. The five joins included the split Church name. A literal rendering of “temple doors of the Salt Lake Temple” still sounded repetitive in Spanish.

| Time from original source commit to first Spanish preview or final | Original | Selected |
| ------------------------------------------------------------------ | -------: | -------: |
| Median                                                             |   487 ms |   515 ms |
| 95th percentile                                                    |   735 ms | 1,363 ms |

For grouped text, both original segments share the first response of the combined request. This measures when translation starts to arrive, not when every word has appeared or when the listener finishes reading. The median paired change was +41 ms. The most delayed original segment waited 1.68 seconds longer for a response. This check includes API latency but excludes client rendering, listener ordering and database writes. The three talks were chosen for previously observed issues and are not an independent quality test.

## Examples

- **Oaks:** joining the continuation of the Church name avoided restarting the Spanish name mid-sentence. A separate echo check removed a repeated phrase about the temple doors. The historical year discrepancy remained upstream in English.
- **Chibota:** two consecutive translations restarted the phrase for “rather than” and the introduction to the good Samaritan. The exact-match check removed both repeats.
- **Bednar:** the translation repeated the clause about a passport not guaranteeing entry. Its continuation arrived more than three seconds later; a modest grouping timer could not join it, but the repeat check worked.
- **Caussé:** the check removed an echoed opening about a telephone call. This was the only change in the last four recordings.

## Sample and method

Source: [October 2026 general conference](https://www.churchofjesuschrist.org/study/general-conference/2026/10?lang=eng). Time ranges are seconds in each Church English MP3, not video playback positions. The sample covers all four sessions. It contains one complete address and 12 excerpts, not the whole conference.

| Stage       | Talk                                                                                                                |   Audio range |
| ----------- | ------------------------------------------------------------------------------------------------------------------- | ------------: |
| Development | [Dallin H. Oaks](https://www.churchofjesuschrist.org/study/general-conference/2026/10/510oaks?lang=eng)             |      0–185.62 |
| Development | [Tamara W. Runia](https://www.churchofjesuschrist.org/study/general-conference/2026/10/13runia?lang=eng)            |      0–124.88 |
| Development | [Christian C. Chigbundu](https://www.churchofjesuschrist.org/study/general-conference/2026/10/23chigbundu?lang=eng) |  79.30–194.90 |
| Development | [Rosemary K. Chibota](https://www.churchofjesuschrist.org/study/general-conference/2026/10/42chibota?lang=eng)      |      0–112.59 |
| Development | [Dieter F. Uchtdorf](https://www.churchofjesuschrist.org/study/general-conference/2026/10/51uchtdorf?lang=eng)      | 144.44–256.88 |
| Validation  | [Gerrit W. Gong](https://www.churchofjesuschrist.org/study/general-conference/2026/10/12gong?lang=eng)              | 161.07–276.58 |
| Validation  | [Patrick Kearon](https://www.churchofjesuschrist.org/study/general-conference/2026/10/27kearon?lang=eng)            |      0–113.45 |
| Validation  | [David A. Bednar](https://www.churchofjesuschrist.org/study/general-conference/2026/10/54bednar?lang=eng)           |  87.63–202.25 |
| Validation  | [Edward Dube](https://www.churchofjesuschrist.org/study/general-conference/2026/10/45dube?lang=eng)                 |      0–108.87 |
| Final check | [Gérald Caussé](https://www.churchofjesuschrist.org/study/general-conference/2026/10/14causse?lang=eng)             |      0–116.64 |
| Final check | [Henry B. Eyring](https://www.churchofjesuschrist.org/study/general-conference/2026/10/41eyring?lang=eng)           | 140.76–254.41 |
| Final check | [Dale G. Renlund](https://www.churchofjesuschrist.org/study/general-conference/2026/10/21renlund?lang=eng)          |  93.22–208.08 |
| Final check | [Gary E. Stevenson](https://www.churchofjesuschrist.org/study/general-conference/2026/10/57stevenson?lang=eng)      |      0–115.94 |

We streamed 16 kHz mono audio at real-time speed in 120 ms frames through Grok Voice Transcribe 2.0, reusing the earlier [Oaks recording trace](Oaks%20trial%20timings.md). The traces contained 3,242 whitespace-separated English tokens. Each candidate received the same timestamped commits; grouping used a 20 ms simulation clock. Grok 4.3 translated the real candidate segments with the preceding three segments as context. Identical requests were cached so that a new sampling of the same phrase would not favor one segmenter. Timing of prior Spanish availability was modeled from measured request completion times. These replays isolate grouping: the production implementation can also accept provider corrections before it commits. Clean conference audio and AI graders are limitations; a noisy room and bilingual human review are the next checks.

## Research behind the experiments

- [DiSeg](https://aclanthology.org/2023.findings-acl.485/) studies the quality/latency tradeoff in simultaneous speech translation. It motivated testing bounded rather than unlimited context.
- [Bilingual history in streaming translation](https://aclanthology.org/2022.acl-long.480/) and [overreliance on translated history](https://aclanthology.org/2024.acl-short.66/) motivated the previous-Spanish experiment and checking for copied errors.
- [Stream-level evaluation](https://aclanthology.org/2021.findings-emnlp.58/) motivated comparing aligned passages across different segmentations instead of scoring each isolated request.
- [xAI speech recognition](https://docs.grok.com/developers/model-capabilities/audio/speech-to-text) describes the distinction between provisional and finalized recognition. Drafts signal a potential continuation but do not become confirmed text merely because the timer fires.
