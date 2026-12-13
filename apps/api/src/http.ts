export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function mediaType(request: Request) {
  return request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
}

export async function readBody(request: Request, maxBytes: number) {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new HttpError(413, "Request body is too large.");
  }
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 10_000);
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, "Request body is too large.");
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (timedOut) {
      throw new HttpError(408, "Request body timed out.");
    }
    return bytes.subarray(0, offset);
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
}
