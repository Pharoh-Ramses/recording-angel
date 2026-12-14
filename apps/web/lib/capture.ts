import { frameSamples, wavRate } from "./audio";

type Options = {
  onFrame: (frame: Float32Array) => void;
  onError: (message: string) => void;
};

export async function startCapture({ onFrame, onError }: Options) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    throw new Error("Microphone access requires HTTPS and a browser with AudioWorklet support.");
  }

  // Web Audio resamples the input continuously, including across worklet frame boundaries.
  const context = new AudioContext({ sampleRate: wavRate });
  let stream: MediaStream | undefined;
  try {
    if (context.sampleRate !== wavRate) throw new Error("The microphone does not support 16 kHz audio.");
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
      processorOptions: { frameSamples },
    });
    let stopping: Promise<void> | undefined;
    let drained: (() => void) | undefined;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
      if (data === null) return drained?.();
      try {
        onFrame(data);
      } catch {
        fail("Could not process microphone audio.");
      }
    };

    const finish = async () => {
      track.onended = null;
      context.onstatechange = null;
      node.onprocessorerror = null;
      tracks.forEach((track) => track.stop());
      // An interrupted audio thread may never acknowledge the final partial frame.
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          onError("The microphone stopped before the last audio could be saved.");
          resolve();
        }, 400);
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
    return { stop };
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    await context.close();
    throw error;
  }
}
