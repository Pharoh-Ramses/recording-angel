import { createSegmenter, wav, wavRate } from "./audio";

type Options = {
  onChunk: (wav: Blob) => void;
  onError: (message: string) => void;
  onLevel: (level: number) => void;
};

async function encode(samples: Float32Array<ArrayBuffer>, rate: number) {
  if (rate === wavRate) return wav(samples);
  const output = new OfflineAudioContext(
    1,
    Math.max(1, Math.round((samples.length * wavRate) / rate)),
    wavRate,
  );
  const source = output.createBufferSource();
  source.buffer = output.createBuffer(1, samples.length, rate);
  source.buffer.copyToChannel(samples, 0);
  source.connect(output.destination);
  source.start();
  const audio = await output.startRendering();
  return wav(audio.getChannelData(0));
}

export async function startCapture({ onChunk, onError, onLevel }: Options) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    throw new Error("Microphone access requires HTTPS and a browser with AudioWorklet support.");
  }

  const context = new AudioContext();
  let stream: MediaStream | undefined;
  try {
    await context.resume();
    await context.audioWorklet.addModule("/capture-worklet.js");
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const tracks = stream.getTracks();
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== "live") throw new Error("Microphone unavailable.");

    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, "capture", {
      channelCount: 1,
      channelCountMode: "explicit",
      numberOfOutputs: 0,
    });
    let stopping: Promise<void> | undefined;
    let pending = Promise.resolve();
    const segments = createSegmenter(context.sampleRate, (samples) => {
      pending = pending
        .then(() => encode(samples, context.sampleRate))
        .then((chunk) => {
          onChunk(chunk);
        })
        .catch(() => fail("Could not process microphone audio."));
    });

    let drained: (() => void) | undefined;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
      if (data === null) return drained?.();
      try {
        onLevel(segments.push(data));
      } catch {
        fail("Could not process microphone audio.");
      }
    };

    const finish = async () => {
      track.onended = null;
      context.onstatechange = null;
      node.onprocessorerror = null;
      window.removeEventListener("pagehide", stop);
      tracks.forEach((track) => track.stop());
      // An interrupted audio thread may never acknowledge the final partial frame.
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 400);
        drained = () => {
          clearTimeout(timeout);
          resolve();
        };
        node.port.postMessage("stop");
      });
      node.port.close();
      source.disconnect();
      node.disconnect();
      if (context.state !== "closed") await context.close();
      segments.flush();
      await pending;
      onLevel(0);
    };

    function stop() {
      return (stopping ??= finish());
    }

    function fail(message: string) {
      void stop();
      onError(message);
    }

    track.onended = () => fail("The microphone disconnected.");
    node.onprocessorerror = () => fail("The microphone processor stopped.");
    context.onstatechange = () => {
      if (context.state !== "running") fail("Microphone capture was interrupted.");
    };
    source.connect(node);
    window.addEventListener("pagehide", stop);
    return { stop };
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    await context.close();
    throw error;
  }
}
