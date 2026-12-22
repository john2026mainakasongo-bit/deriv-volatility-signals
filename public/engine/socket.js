const NodeWebSocket =
  typeof process !== "undefined" && process.versions?.node ? (await import("ws")).default : null;

export const SOCKET_OPEN = 1;
export const SOCKET_CONNECTING = 0;

export function openSocket(url, headers) {
  const raw = NodeWebSocket ? new NodeWebSocket(url, headers ? { headers } : undefined) : new WebSocket(url);
  return {
    get readyState() {
      return raw.readyState;
    },
    send(data) {
      raw.send(data);
    },
    close() {
      raw.close();
    },
    on(event, handler) {
      if (typeof raw.on === "function") {
        raw.on(event, handler);
        return;
      }
      raw.addEventListener(event, (ev) => {
        if (event === "message") {
          const data = ev.data;
          if (typeof Blob !== "undefined" && data instanceof Blob) {
            data.text().then((text) => handler(text));
            return;
          }
          if (data instanceof ArrayBuffer) {
            handler(new TextDecoder().decode(data));
            return;
          }
          handler(typeof data === "string" ? data : String(data));
          return;
        }
        if (event === "error") handler(ev.error || new Error("WebSocket error"));
        else handler(ev);
      });
    },
  };
}
