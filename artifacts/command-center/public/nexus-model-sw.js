// Only the public Vosk model bytes pass through this worker. No audio or chat
// content is intercepted, cached, or sent anywhere.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request;
  const endpoint = new URL("api/nexus/speech-model", self.registration.scope);
  if (request.method !== "GET" || request.headers.has("Range") || request.url !== endpoint.href) return;
  event.respondWith(downloadModel(request));
});

async function downloadModel(request) {
  const head = await fetch(request.url, { method: "HEAD", credentials: "include", cache: "no-store" });
  if (!head.ok) return new Response("Local recognition model unavailable", { status: head.status });
  const size = Number(head.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size <= 0) return new Response("Invalid recognition model size", { status: 502 });
  const controller = new AbortController();
  let offset = 0;
  const stream = new ReadableStream({
    async pull(output) {
      try {
        const end = Math.min(offset + 1024 * 1024, size) - 1;
        const headers = { Range: `bytes=${offset}-${end}` };
        const modified = head.headers.get("last-modified");
        if (modified) headers["If-Range"] = modified;
        const part = await fetch(request.url, {
          credentials: "include", cache: "no-store", headers,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        });
        if (part.status !== 206 || part.headers.get("content-range") !== `bytes ${offset}-${end}/${size}`) {
          throw new Error(`Recognition model chunk failed (HTTP ${part.status})`);
        }
        if (head.headers.get("etag") && part.headers.get("etag") !== head.headers.get("etag")) {
          throw new Error("Recognition model changed during download. Please retry.");
        }
        const bytes = new Uint8Array(await part.arrayBuffer());
        if (bytes.length !== end - offset + 1) throw new Error("Incomplete recognition model chunk");
        output.enqueue(bytes);
        offset = end + 1;
        if (offset === size) output.close();
      } catch (error) {
        controller.abort();
        output.error(error);
      }
    },
    cancel() { controller.abort(); },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/gzip", "Content-Length": String(size), "Cache-Control": "no-store" },
  });
}
