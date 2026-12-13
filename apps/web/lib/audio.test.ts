import { expect, test } from "bun:test";
import { createSegmenter, wav } from "./audio";

test("one self-contained little-endian PCM16 WAV clips both extremes", async () => {
  const blob = wav(Float32Array.of(-2, -0.5, 0, 0.5, 2));
  expect(blob.type).toBe("audio/wav");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(bytes.slice(8, 16))).toBe("WAVEfmt ");
  expect(new TextDecoder().decode(bytes.slice(36, 40))).toBe("data");
  const view = new DataView(bytes.buffer);
  expect(view.getUint32(4, true)).toBe(blob.size - 8);
  expect(view.getUint16(20, true)).toBe(1);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint16(34, true)).toBe(16);
  expect(view.getUint32(40, true)).toBe(10);
  expect([44, 46, 48, 50, 52].map((i) => view.getInt16(i, true))).toEqual([-32768, -16384, 0, 16384, 32767]);
});

test("skip idle silence, preserve quiet onsets and split on a pause after four seconds", () => {
  const chunks: Float32Array[] = [];
  const recorder = createSegmenter(44100, (samples) => chunks.push(samples));
  const quiet = new Float32Array(1764).fill(0.001);
  const loud = new Float32Array(1764).fill(0.25);
  for (let i = 0; i < 500; i++) recorder.push(quiet);
  recorder.flush();
  expect(chunks).toHaveLength(0);
  for (let i = 0; i < 100; i++) recorder.push(loud);
  expect(chunks).toHaveLength(0);
  for (let i = 0; i < 10; i++) recorder.push(quiet);
  expect(chunks).toHaveLength(1);
  expect(chunks[0]?.[0]).toBeCloseTo(0.001, 5);
  expect(chunks[0]?.length).toBeLessThan(44100 * 5);
});

test("cap speech at ten seconds and keep its tail across the cut, flushing once", () => {
  const chunks: Float32Array[] = [];
  const recorder = createSegmenter(48000, (samples) => chunks.push(samples));
  const voice = new Float32Array(1920).fill(0.5);
  for (let i = 0; i < 250; i++) recorder.push(voice);
  expect(chunks[0]?.length).toBe(480000);
  recorder.push(Float32Array.of(-0.5));
  recorder.flush();
  recorder.flush();
  expect(chunks).toHaveLength(2);
  expect(chunks[1]?.[0]).toBe(0.5);
  expect(chunks[1]?.at(-1)).toBe(-0.5);
});

test("handle empty frames and oversized frames without NaN levels or buffer overflows", () => {
  const chunks: Float32Array[] = [];
  const recorder = createSegmenter(100, (samples) => chunks.push(samples));
  expect(recorder.push(new Float32Array(0))).toBe(0);
  const level = recorder.push(new Float32Array(1200).fill(0.5));
  expect(Number.isFinite(level)).toBe(true);
  expect(level).toBeGreaterThan(0);
  recorder.flush();
  expect(chunks.length).toBeGreaterThanOrEqual(2);
  for (const chunk of chunks) {
    expect(chunk.length).toBeGreaterThan(0);
    expect(chunk.length).toBeLessThanOrEqual(1000);
  }
});
