import { SignalStore } from "./engine/store.js";

let mode = null;
let browserStore = null;
let browserStart = null;

async function readJson(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function ensureBrowserStore() {
  if (!browserStore) {
    browserStore = new SignalStore({ persist: false });
    browserStart = browserStore.start().catch((error) => {
      browserStore.liveError = error.message || String(error);
    });
  }
  return browserStore;
}

async function resolveMode() {
  if (mode) return mode;
  const snapshot = await readJson("/api/snapshot");
  mode = snapshot && Array.isArray(snapshot.symbols) ? "api" : "browser";
  if (mode === "browser") ensureBrowserStore();
  return mode;
}

export async function loadDeskSnapshot() {
  const current = await resolveMode();
  if (current === "api") {
    const snapshot = await readJson("/api/snapshot");
    if (snapshot && Array.isArray(snapshot.symbols)) return snapshot;
    mode = "browser";
  }
  return ensureBrowserStore().snapshot();
}

export async function loadDeskDetail(name) {
  const current = await resolveMode();
  if (current === "api") {
    const detail = await readJson(`/api/symbols/${encodeURIComponent(name)}`);
    if (detail && detail.name) return detail;
    mode = "browser";
  }
  const store = ensureBrowserStore();
  store.watch(name);
  return store.detail(name);
}

export async function openDeskStream(symbol, handlers) {
  const current = await resolveMode();
  if (current === "api") {
    const source = new EventSource(`/api/stream?symbol=${encodeURIComponent(symbol)}`);
    let settled = false;
    const fallback = async () => {
      if (settled) return;
      settled = true;
      source.close();
      mode = "browser";
      handlers.onClose?.();
      const browser = await openDeskStream(symbol, handlers);
      handlers.onReplace?.(browser);
    };
    source.addEventListener("state", (event) => {
      settled = true;
      handlers.onState(JSON.parse(event.data));
    });
    source.addEventListener("tick", (event) => {
      handlers.onTick(JSON.parse(event.data));
    });
    source.addEventListener("error", () => {
      if (!settled) fallback();
    });
    return {
      close() {
        settled = true;
        source.close();
      },
    };
  }

  const store = ensureBrowserStore();
  store.watch(symbol);
  const pushState = () => {
    const detail = store.detail(symbol);
    if (detail) handlers.onState(detail);
  };
  pushState();
  const stop = store.onUpdate((event) => {
    if (event.name !== symbol) return;
    if (event.kind === "tick") handlers.onTick(event.payload);
    else handlers.onState(event.payload);
  });
  const poll = setInterval(pushState, 2000);
  return {
    close() {
      stop();
      clearInterval(poll);
    },
  };
}
