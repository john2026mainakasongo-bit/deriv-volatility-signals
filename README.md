# Deriv Volatility signals

Alerts-only dashboard for the 25 published Deriv MT5 Volatility index names. Scope is Kenya. The desk never places, modifies, or closes orders.

This is an educational price-rule display. It is not financial advice. It does not show win rates, profit claims, or trade instructions.

## Run

```bash
npm install
npm run build
npm start
```

`npm start` serves the desk with Next.js. The local Node desk is still available with `npm run start:node` on [http://127.0.0.1:8787](http://127.0.0.1:8787). The trading view is at `/#/trade`.

If `/api/snapshot` is missing, the same alerts engine runs in the browser and fills the symbol list from that in-page desk. Chart-only names use the Deriv chart quotes. A browser cannot open the TradingView chart socket directly. The Next.js server and the Node desk both serve `/api/chart/status`, `/api/chart/candles`, and `/api/chart/quotes`. `/api/chart/status` answers without opening the chart socket. Candle and quote failures return JSON, so the desk can show the real error. The Node desk also relays `/api/chart-feed`. The browser desk uses those routes when they answer. A host that serves only the `public/` files has no chart quote route, so those rows say the quote is unavailable. The desk does not substitute a demo price. The desk still never places orders.

```bash
npm test
```

## What the desk shows

- All 25 symbol names, exact MT5-style spelling
- Signal status: watching, triggered, expired, invalidated, skipped
- Chart context on bias M15, setup M5, and trigger M1, plus the other candle timeframes the public feeds return: M2, M3, M10, M30, H1, H2, H4, H8, and D1
- Continuous closed-candle analysis on all 25 symbols, including when no chart is open. The desk labels this as a deterministic rules engine. No external model is used.
- Timeframe agreement or conflict, fake-move flags, and weak follow-through after a published entry
- Stored analysis records for each symbol and each strategy: snapshot, decision, reasons, and later outcome
- A compact trading view where the chart is the main surface. Every chart timeframe, including Bias M15, Setup M5, and Trigger M1, sits in one strip. Wheel or pinch zooms, drag pans, and hover shows the candle price. Watching and triggered setups show entry, stop, invalidation, and take profit. A dashed setup path runs from the latest candle toward the take profit. That path is a setup guide, not a forecast. Skipped symbols show the skip reason.
- If another symbol triggers while a different chart is open, a small popup names that symbol. Clicking it opens that chart.
- The alert log records each published setup and its later outcome: target, stop, invalidation, or expiry. The history is not a win rate.
- A published watching setup stays open until the trigger closes, six setup candles pass, or price trades through invalidation or the written stop. Leaving the location zone does not withdraw the entry.
- Stop and invalidation written before a triggered alert
- Type A pullback continuation and Type B range rejection on closed candles
- Unclear M15 bias is skipped
- An entry is published only when the closed-candle checklist passes. A new alert waits for readable H1 candles. If M5 or H1 points against the setup, or a fake-move flag points against it, the desk skips and does not force an entry. A triggered alert also needs a usable spread. The trading view shows each checklist gate. This is not a forecast and not a claim of accuracy.

## Live versus demo

No MT5 login or Deriv account credentials are configured.

- **Live public feed:** names that the public Deriv Options WebSocket returns without credentials. These quotes are not a Kenya MT5 Market Watch export. Kenya account availability remains unconfirmed.
- **Deriv chart quote:** names the public options feed rejects, including Volatility 5 Index. Those prices come from TradingView’s Deriv chart symbols. The UI labels them as TradingView Deriv chart quotes, not an MT5 login.
- **Demo feed:** used only for a name that has neither a public options symbol nor a Deriv chart symbol.
- If a Deriv chart quote fails, that symbol says the quote is unavailable. The desk does not substitute the demo price scale.
- If a live public-feed request fails, that symbol can still switch to a labeled demo fallback.

The classic host `ws.derivws.com` is not used. From the build environment it returned HTTP 530.

The server keeps one Deriv public WebSocket. The trading view follows the open symbol on a live stream and updates the latest candle instead of reloading the chart on every tick.

## Rules

Default entry timeframes are bias M15, setup M5, and trigger M1. H1 must be readable and must not point against a new setup. Analysis also reads the other available candle timeframes. A lower-timeframe pullback can disagree with the bias without forcing an entry. Only closed candles count. Signals are labeled as price-rule events. Analysis is educational, not financial advice, and not a forecast. The desk never places, modifies, or closes orders.
