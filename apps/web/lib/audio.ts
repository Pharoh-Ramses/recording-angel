export const wavRate = 16000;

export function wav(samples: Float32Array): Blob {
  const bytes = samples.length * 2;
  const data = new DataView(new ArrayBuffer(44 + bytes));
  const header = new Uint8Array(data.buffer);
  const ascii = new TextEncoder();
  header.set(ascii.encode("RIFF"));
  data.setUint32(4, 36 + bytes, true);
  header.set(ascii.encode("WAVEfmt "), 8);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, wavRate, true);
  data.setUint32(28, wavRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  header.set(ascii.encode("data"), 36);
  data.setUint32(40, bytes, true);
  samples.forEach((value, i) => {
    const sample = Math.max(-1, Math.min(1, value));
    data.setInt16(44 + 2 * i, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  });
  return new Blob([data.buffer], { type: "audio/wav" });
}

export function createSegmenter(rate: number, emit: (samples: Float32Array<ArrayBuffer>) => void) {
  const preRoll = Math.round(rate * 0.24);
  const buffer = new Float32Array(10 * rate);
  let length = 0;
  let lastVoice = 0;

  function keepTail() {
    const start = Math.max(0, length - preRoll);
    buffer.copyWithin(0, start, length);
    length -= start;
  }

  function flush() {
    if (lastVoice) emit(buffer.slice(0, length));
    lastVoice = 0;
    keepTail();
  }

  function push(frame: Float32Array) {
    const rms = Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / frame.length);
    if (length + frame.length > buffer.length) flush();
    buffer.set(frame, length);
    length += frame.length;
    if (rms >= 0.008) lastVoice = length;
    if (!lastVoice) keepTail();
    else if (length === buffer.length || (length >= 4 * rate && length - lastVoice >= 0.36 * rate)) {
      flush();
    }
    return Math.min(1, Math.sqrt(rms * 5));
  }

  return { push, flush };
}
