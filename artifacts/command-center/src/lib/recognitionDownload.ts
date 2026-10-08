/** Keep Vosk's stable URL/cache key while bypassing oversized server responses. */
export async function prepareRecognitionDownload(): Promise<void> {
  if (!("serviceWorker" in navigator)) {
    throw new Error("This browser cannot prepare the local speech model download. Use an up-to-date browser in a normal, non-private window.");
  }
  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  const script = new URL("nexus-model-sw.js", base).href;
  const existing = await navigator.serviceWorker.getRegistration(base.href);
  if (existing?.active && existing.active.scriptURL !== script) {
    throw new Error("Another offline service controls this app. Local recognition download could not be prepared safely.");
  }
  await navigator.serviceWorker.register(script, { scope: base.pathname, updateViaCache: "none" });
  if (navigator.serviceWorker.controller?.scriptURL === script) return;
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      if (navigator.serviceWorker.controller?.scriptURL !== script) return;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", finish);
      resolve();
    };
    const timer = setTimeout(() => {
      navigator.serviceWorker.removeEventListener("controllerchange", finish);
      reject(new Error("Local model download preparation timed out. Allow service workers/site storage and reload."));
    }, 15000);
    navigator.serviceWorker.addEventListener("controllerchange", finish);
    finish();
  });
}
