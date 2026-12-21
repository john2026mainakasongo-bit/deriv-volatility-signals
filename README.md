# Deriv Volatility signals

Alerts-only dashboard for the 25 published Deriv MT5 Volatility index names. Scope is Kenya. The desk never places, modifies, or closes orders.

This is an educational price-rule display. It is not financial advice. It does not show win rates, profit claims, or trade instructions.

## Run

```bash
npm install
npm start
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The trading view is at [http://127.0.0.1:8787/#/trade](http://127.0.0.1:8787/#/trade).

```bash
npm test
```

## What the desk shows

- All 25 symbol names, exact MT5-style spelling
- Signal status: watching, triggered, expired, invalidated, skipped
- Chart context on bias M15, setup M5, and trigger M1
- A compact trading view where the chart is the main surface. Watching and triggered setups show entry, stop, and invalidation. Skipped symbols show the skip reason.
- Stop and invalidation written before a triggered alert
- Type A pullback continuation and Type B range rejection on closed candles
- Unclear M15 bias is skipped

## Live versus demo

No MT5 login or Deriv account credentials are configured.

- **Live public feed:** names that the public Deriv Options WebSocket returns without credentials. These quotes are not a Kenya MT5 Market Watch export. Kenya account availability remains unconfirmed.
- **Demo feed:** names absent from that public feed. The UI labels those rows as demo.
- If a live request fails, that symbol switches to a labeled demo fallback.

The classic host `ws.derivws.com` is not used. From the build environment it returned HTTP 530.

The server keeps one Deriv public WebSocket. The trading view follows the open symbol on a live stream and updates the latest candle instead of reloading the chart on every tick.

## Rules

Default timeframes are bias M15, setup M5, and trigger M1. Only closed candles count. Signals are labeled as price-rule events.
