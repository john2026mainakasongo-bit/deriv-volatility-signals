import { WebSocket, WebSocketServer } from "ws";

const TV_URL = "wss://data.tradingview.com/socket.io/websocket";
const RELAY_PATH = "/api/chart-feed";

function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function attachChartRelay(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== RELAY_PATH) {
      socket.destroy();
      return;
    }
    if (!sameOrigin(req)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      const upstream = new WebSocket(TV_URL, {
        headers: { Origin: "https://www.tradingview.com" },
      });
      const pending = [];
      const closeBoth = () => {
        try {
          client.close();
        } catch {
          // The browser socket may already be closed.
        }
        try {
          upstream.close();
        } catch {
          // The chart socket may already be closed.
        }
      };
      upstream.on("open", () => {
        for (const message of pending) upstream.send(message);
        pending.length = 0;
      });
      client.on("message", (data) => {
        if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
        else pending.push(data);
      });
      upstream.on("message", (data) => {
        if (client.readyState === WebSocket.OPEN) client.send(data);
      });
      client.on("close", closeBoth);
      upstream.on("close", closeBoth);
      client.on("error", closeBoth);
      upstream.on("error", closeBoth);
    });
  });
}
