class CaptureProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.frame = new Float32Array(processorOptions.frameSamples);
    this.silence = new Float32Array(128);
    this.used = 0;
    this.port.onmessage = () => {
      this.done = true;
      if (this.used) this.port.postMessage(this.frame.subarray(0, this.used));
      this.port.postMessage(null);
    };
  }

  process(inputs) {
    if (this.done) return false;
    const mono = inputs[0][0] ?? this.silence;
    for (let i = 0; i < mono.length; i++) {
      this.frame[this.used++] = mono[i];
      if (this.used === this.frame.length) {
        this.port.postMessage(this.frame);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("capture", CaptureProcessor);
