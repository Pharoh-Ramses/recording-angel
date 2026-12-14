export const wavRate = 16000;
export const frameSamples = wavRate * 0.12;
export const maxFrames = Math.floor((15 * wavRate) / frameSamples);
const voiceThreshold = 0.008;
const displayLevel = (rms: number) => Math.min(1, Math.sqrt(rms * 5));
export const voiceLevel = displayLevel(voiceThreshold);

export function frameLevel(frame: Float32Array) {
  const energy = frame.reduce((sum, x) => sum + (Number.isFinite(x) ? x * x : 0), 0);
  return frame.length ? displayLevel(Math.sqrt(energy / frame.length)) : 0;
}

export function pcm16(samples: Float32Array) {
  const data = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((value, i) => {
    const sample = Math.max(-1, Math.min(1, value));
    data.setInt16(2 * i, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  });
  return new Uint8Array(data.buffer);
}

export function wav(samples: Float32Array): Blob {
  const bytes = samples.length * 2;
  const data = new DataView(new ArrayBuffer(44));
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
  return new Blob([header, pcm16(samples)], { type: "audio/wav" });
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
    if (!frame.length) return 0;
    const level = frameLevel(frame);
    let offset = 0;
    while (offset < frame.length) {
      if (length + (frame.length - offset) > buffer.length && length > preRoll) flush();
      const chunk = frame.subarray(offset, offset + Math.min(buffer.length - length, frame.length - offset));
      buffer.set(chunk, length);
      length += chunk.length;
      offset += chunk.length;
      if (level >= voiceLevel) lastVoice = length;
      if (!lastVoice) keepTail();
      else if (
        length === buffer.length ||
        (offset === frame.length && length >= 4 * rate && length - lastVoice >= 0.36 * rate)
      ) {
        flush();
      }
    }
    return level;
  }

  return { push, flush };
}
