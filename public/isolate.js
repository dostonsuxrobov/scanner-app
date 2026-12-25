// Lets the site use several processor cores. Browsers only allow that on pages
// sent with two special headers, which this site's hosting can't send. So a
// service worker (this same file) adds them on the way in. That takes effect
// from the next load on: a first visit reloads once, right at the start.
if (typeof window === "undefined") {
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", (event) => {
    const { request } = event;
    if (new URL(request.url).origin !== self.location.origin) return;
    if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
    event.respondWith(
      fetch(request).then((response) => {
        if (response.status === 0) return response;
        const headers = new Headers(response.headers);
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        headers.set("Cross-Origin-Resource-Policy", "same-origin");
        const bodiless = [204, 205, 304].includes(response.status);
        return new Response(bodiless ? null : response.body, { status: response.status, statusText: response.statusText, headers });
      }),
    );
  });
} else if (!window.crossOriginIsolated && window.isSecureContext && "serviceWorker" in navigator) {
  const KEY = "isolate-reloaded";
  let busy = false; // never reload under someone's hands
  for (const type of ["pointerdown", "keydown", "dragenter"]) addEventListener(type, () => (busy = true), { once: true, capture: true });
  const reload = () => {
    try {
      if (busy || performance.now() > 8000 || sessionStorage.getItem(KEY)) return;
      sessionStorage.setItem(KEY, "1"); // once, even if it doesn't help
    } catch {
      return; // storage is off: it couldn't be told whether this is a loop
    }
    location.reload();
  };
  navigator.serviceWorker.addEventListener("controllerchange", reload);
  navigator.serviceWorker.register(document.currentScript.src).catch(() => {});
}
