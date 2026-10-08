/**
 * Playwright addInitScript fixture. Test-only: never imported by the app.
 * Install before navigation; call __voiceFixture.feed(base64Wav) AFTER the
 * console reaches listening/recording so model-download timing cannot eat audio.
 * Only the microphone source is replaced. Vosk, inference, TTS and RMS are real.
 */
(() => {
  const NativeContext = window.AudioContext;
  const contexts = [], tracks = [], sources = [], workers = [], events = [];
  const urls = new Set(), elements = [];
  let input, rejectPlays = 0;
  window.AudioContext = class extends NativeContext {
    constructor(...args) { super(...args); contexts.push(this); }
  };
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) { super(...args); workers.push(this); this.fixtureStopped = false; this.fixtureStopRequested = false; }
    postMessage(message, ...args) {
      // Vosk frees its model and calls self.close() inside the worker.
      // A posted request is observable; worker self-close is not.
      if (message?.action === "terminate") this.fixtureStopRequested = true;
      return super.postMessage(message, ...args);
    }
    terminate() { this.fixtureStopped = true; return super.terminate(); }
  };
  const createURL = URL.createObjectURL.bind(URL), revokeURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = blob => { const url = createURL(blob); urls.add(url); return url; };
  URL.revokeObjectURL = url => { urls.delete(url); return revokeURL(url); };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!elements.includes(this)) elements.push(this);
    if (rejectPlays > 0) {
      rejectPlays--;
      return Promise.reject(new DOMException("Fixture autoplay denial", "NotAllowedError"));
    }
    return play.call(this);
  };
  Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
    configurable: true,
    value: async () => {
      // Separate source context so closing the application's context alone
      // cannot disguise a missing MediaStreamTrack.stop().
      const ctx = new NativeContext();
      await ctx.resume();
      const destination = ctx.createMediaStreamDestination();
      input = { ctx, destination };
      for (const track of destination.stream.getTracks()) {
        tracks.push(track);
        const stop = track.stop.bind(track);
        track.stop = () => { stop(); void ctx.close(); };
      }
      return destination.stream;
    },
  });
  window.addEventListener("nexus:voice-state", e => {
    events.push({ ...e.detail, at: performance.now() });
  });
  window.__voiceFixture = {
    events,
    blockNextPlays(n = 1) { rejectPlays = n; },
    async feed(base64) {
      if (!input || input.ctx.state === "closed") throw new Error("Start listening before feeding audio");
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const buffer = await input.ctx.decodeAudioData(bytes.buffer);
      const source = input.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(input.destination);
      sources.push(source);
      source.start();
      return buffer.duration;
    },
    hidden() {
      // Headless tabs do not reliably change Page Visibility. Dispatch the
      // browser event against an explicit hidden getter, not a component hook.
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    visible() {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    snapshot() {
      return {
        liveTracks: tracks.filter(t => t.readyState === "live").length,
        openContexts: contexts.filter(c => c.state !== "closed").length,
        liveWorkers: workers.filter(w => !w.fixtureStopped).length,
        workerStopRequests: workers.filter(w => w.fixtureStopRequested).length,
        playing: elements.filter(a => !a.paused && !a.ended).length,
        blobUrls: urls.size,
        inputPeak: Math.max(0, ...events.filter(e => ["recording", "listening"].includes(e.state)).map(e => e.level)),
        outputPeak: Math.max(0, ...events.filter(e => e.state === "speaking").map(e => e.level)),
      };
    },
    resetEvents() { events.length = 0; },
  };
})();
