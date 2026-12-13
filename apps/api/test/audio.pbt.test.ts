import { expect } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { createSegmenter, wav } from "../../web/lib/audio";
import { readWav } from "../src/audio";
import { HttpError, readBody } from "../src/http";

propTest(
  "wav() output for any non-empty sample array round-trips through readWav()",
  property(
    gen.array(
      gen.oneOf(gen.float64({ min: -2, max: 2 }), gen.constantFrom(-Infinity, Infinity, NaN, -1, -0, 0, 1)),
      { minLength: 1, maxLength: 64 },
    ),
    async (values) => {
      const samples = Float32Array.from(values);
      const blob = wav(samples);
      const request = new Request("http://localhost/audio", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: blob,
      });
      const bytes = await readWav(request);
      expect(bytes.length).toBe(44 + samples.length * 2);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getUint32(40, true)).toBe(samples.length * 2);
    },
  ),
);

propTest(
  "readWav rejects malformed or mutated WAV bytes cleanly with HttpError",
  property(
    gen.array(gen.int({ min: 0, max: 255 }), { minLength: 0, maxLength: 120 }),
    gen.constantFrom("audio/wav", "AUDIO/WAV; charset=utf-8", "application/octet-stream", ""),
    async (raw, contentType) => {
      const bytes = Uint8Array.from(raw);
      const request = new Request("http://localhost/audio", {
        method: "POST",
        headers: contentType ? { "Content-Type": contentType } : {},
        body: bytes,
      });
      try {
        const parsed = await readWav(request);
        expect(contentType.toLowerCase().startsWith("audio/wav")).toBe(true);
        expect(parsed.length).toBeGreaterThanOrEqual(46);
      } catch (err) {
        expect(err).toBeInstanceOf(HttpError);
        expect([400, 413, 415]).toContain((err as HttpError).status);
      }
    },
  ),
);

propTest(
  "readWav handles mutated valid WAV headers and arbitrary extra chunks without crashing",
  property(
    gen.int({ min: 1, max: 16 }),
    gen.int({ min: 0, max: 12 }),
    gen.int({ min: 0, max: 60 }),
    gen.int({ min: 0, max: 255 }),
    gen.bool(),
    async (sampleCount, extraSize, mutateOffset, mutateValue, corrupt) => {
      const base = new Uint8Array(await wav(new Float32Array(sampleCount)).arrayBuffer());
      // Splice an extra JUNK chunk between fmt and data to exercise chunk walking.
      const pad = extraSize % 2;
      const junk = new Uint8Array(8 + extraSize + pad);
      junk.set(new TextEncoder().encode("JUNK"), 0);
      new DataView(junk.buffer).setUint32(4, extraSize, true);
      const combined = new Uint8Array(base.length + junk.length);
      combined.set(base.subarray(0, 36), 0);
      combined.set(junk, 36);
      combined.set(base.subarray(36), 36 + junk.length);
      new DataView(combined.buffer).setUint32(4, combined.length - 8, true);

      if (corrupt && mutateOffset < combined.length) {
        combined[mutateOffset] = mutateValue;
      }

      const request = new Request("http://localhost/audio", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: combined,
      });
      try {
        const parsed = await readWav(request);
        expect(parsed.length).toBe(combined.length);
      } catch (err) {
        expect(corrupt).toBe(true);
        expect(err).toBeInstanceOf(HttpError);
        expect([400, 413]).toContain((err as HttpError).status);
      }
    },
  ),
);

propTest(
  "readBody enforces maxBytes across arbitrary stream chunk splits",
  property(
    gen.array(gen.array(gen.int({ min: 0, max: 255 }), { minLength: 0, maxLength: 8 }), {
      minLength: 0,
      maxLength: 8,
    }),
    gen.int({ min: 0, max: 20 }),
    async (chunks, maxBytes) => {
      const expected = chunks.flat();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
          controller.close();
        },
      });
      const request = new Request("http://localhost/body", { method: "POST", body: stream });
      if (expected.length > maxBytes) {
        let caught: unknown;
        try {
          await readBody(request, maxBytes);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(HttpError);
        expect((caught as HttpError).status).toBe(413);
      } else {
        const bytes = await readBody(request, maxBytes);
        expect(Array.from(bytes)).toEqual(expected);
      }
    },
  ),
);

propTest(
  "createSegmenter bounds chunk sizes, preserves speech, skips silence, and returns finite levels",
  property(
    gen.constantFrom(100, 200, 16000),
    gen.array(
      gen.oneOf(
        gen.record({
          kind: gen.constantFrom("frame" as const),
          len: gen.int({ min: 0, max: 12 }),
          amp: gen.constantFrom(0, 0.001, 0.008, 0.25, 1),
        }),
        gen.record({
          kind: gen.constantFrom("flush" as const),
        }),
      ),
      { minLength: 1, maxLength: 60 },
    ),
    (rate, ops) => {
      const unit = Math.max(1, Math.round(rate / 25));
      const emitted: Float32Array[] = [];
      const seg = createSegmenter(rate, (samples) => emitted.push(samples));
      let sawVoice = false;

      for (const op of ops) {
        if (op.kind === "flush") {
          const before = emitted.length;
          seg.flush();
          // Second immediate flush must emit nothing.
          const after = emitted.length;
          seg.flush();
          expect(emitted.length).toBe(after);
          if (!sawVoice) expect(after).toBe(before);
        } else {
          const samples = new Float32Array(op.len * unit).fill(op.amp);
          if (samples.length > 0 && op.amp >= 0.008) sawVoice = true;
          const level = seg.push(samples);
          expect(Number.isFinite(level)).toBe(true);
          expect(level).toBeGreaterThanOrEqual(0);
          expect(level).toBeLessThanOrEqual(1);
        }
      }
      seg.flush();

      for (const chunk of emitted) {
        expect(chunk.length).toBeGreaterThan(0);
        expect(chunk.length).toBeLessThanOrEqual(10 * rate);
      }
      if (!sawVoice) {
        expect(emitted).toHaveLength(0);
      } else {
        expect(emitted.length).toBeGreaterThan(0);
      }
    },
  ).example([100, [{ kind: "frame", len: 0, amp: 0 }]]),
);
