/** Exact MT5-style names locked for this Kenya alerts-only build. */

export const SYMBOLS = [
  { name: "Volatility 5 Index", family: "standard", vol: 5, tick: "2s", apiCode: null, tvSymbol: "VOLATILITY_5_INDEX", minSize: 0.05, publishedMinSpread: 1.629, demoStart: 7200 },
  { name: "Volatility 10 Index", family: "standard", vol: 10, tick: "2s", apiCode: "R_10", minSize: 0.5, publishedMinSpread: 0.188, demoStart: 9800 },
  { name: "Volatility 15 Index", family: "standard", vol: 15, tick: "2s", apiCode: null, tvSymbol: "VOLATILITY_15_INDEX", minSize: 0.1, publishedMinSpread: 4.781, demoStart: 14500 },
  { name: "Volatility 25 Index", family: "standard", vol: 25, tick: "2s", apiCode: "R_25", minSize: 0.5, publishedMinSpread: 0.331, demoStart: 3100 },
  { name: "Volatility 30 Index", family: "standard", vol: 30, tick: "2s", apiCode: null, tvSymbol: "VOLATILITY_30_INDEX", minSize: 0.05, publishedMinSpread: 10.025, demoStart: 18800 },
  { name: "Volatility 50 Index", family: "standard", vol: 50, tick: "2s", apiCode: "R_50", minSize: 4, publishedMinSpread: 0.0264, demoStart: 280 },
  { name: "Volatility 75 Index", family: "standard", vol: 75, tick: "2s", apiCode: "R_75", minSize: 0.01, publishedMinSpread: 15.78, demoStart: 43200 },
  { name: "Volatility 90 Index", family: "standard", vol: 90, tick: "2s", apiCode: null, tvSymbol: "VOLATILITY_90_INDEX", minSize: 0.05, publishedMinSpread: 56.71, demoStart: 51200 },
  { name: "Volatility 100 Index", family: "standard", vol: 100, tick: "2s", apiCode: "R_100", minSize: 1, publishedMinSpread: 0.27, demoStart: 1450 },
  { name: "Volatility 5 (1s) Index", family: "1s", vol: 5, tick: "1s", apiCode: null, tvSymbol: "VOLATILITY_5_1S_INDEX", minSize: 0.05, publishedMinSpread: 1.82, demoStart: 8100 },
  { name: "Volatility 10 (1s) Index", family: "1s", vol: 10, tick: "1s", apiCode: "1HZ10V", minSize: 0.5, publishedMinSpread: 0.38, demoStart: 10200 },
  { name: "Volatility 15 (1s) Index", family: "1s", vol: 15, tick: "1s", apiCode: "1HZ15V", minSize: 0.2, publishedMinSpread: 0.919, demoStart: 15600 },
  { name: "Volatility 25 (1s) Index", family: "1s", vol: 25, tick: "1s", apiCode: "1HZ25V", minSize: 0.005, publishedMinSpread: 70.05, demoStart: 890000 },
  { name: "Volatility 30 (1s) Index", family: "1s", vol: 30, tick: "1s", apiCode: "1HZ30V", minSize: 0.2, publishedMinSpread: 0.674, demoStart: 17400 },
  { name: "Volatility 50 (1s) Index", family: "1s", vol: 50, tick: "1s", apiCode: "1HZ50V", minSize: 0.005, publishedMinSpread: 51.75, demoStart: 265000 },
  { name: "Volatility 75 (1s) Index", family: "1s", vol: 75, tick: "1s", apiCode: "1HZ75V", minSize: 0.05, publishedMinSpread: 1.22, demoStart: 46800 },
  { name: "Volatility 90 (1s) Index", family: "1s", vol: 90, tick: "1s", apiCode: "1HZ90V", minSize: 0.1, publishedMinSpread: 12.138, demoStart: 53400 },
  { name: "Volatility 100 (1s) Index", family: "1s", vol: 100, tick: "1s", apiCode: "1HZ100V", minSize: 1, publishedMinSpread: 0.56, demoStart: 2070 },
  { name: "Volatility 150 (1s) Index", family: "1s", vol: 150, tick: "1s", apiCode: null, tvSymbol: "VOLATILITY_150_1S_INDEX", minSize: 1, publishedMinSpread: 0.07, demoStart: 640 },
  { name: "Volatility 250 (1s) Index", family: "1s", vol: 250, tick: "1s", apiCode: null, tvSymbol: "VOLATILITY_250_1S_INDEX", minSize: 10, publishedMinSpread: 0.00183, demoStart: 1850 },
  { name: "High Frequency Vol 10 Index", family: "high-frequency", vol: 10, tick: "unconfirmed", apiCode: null, tvSymbol: "HIGH_FREQUENCY_VOL_10_INDEX", minSize: 0.1, publishedMinSpread: 2.31, demoStart: 9600 },
  { name: "High Frequency Vol 25 Index", family: "high-frequency", vol: 25, tick: "unconfirmed", apiCode: null, tvSymbol: "HIGH_FREQUENCY_VOL_25_INDEX", minSize: 0.1, publishedMinSpread: 8.29, demoStart: 12400 },
  { name: "High Frequency Vol 50 Index", family: "high-frequency", vol: 50, tick: "unconfirmed", apiCode: null, tvSymbol: "HIGH_FREQUENCY_VOL_50_INDEX", minSize: 0.05, publishedMinSpread: 17.38, demoStart: 22100 },
  { name: "High Frequency Vol 75 Index", family: "high-frequency", vol: 75, tick: "unconfirmed", apiCode: null, tvSymbol: "HIGH_FREQUENCY_VOL_75_INDEX", minSize: 0.05, publishedMinSpread: 10.53, demoStart: 35600 },
  { name: "High Frequency Vol 100 Index", family: "high-frequency", vol: 100, tick: "unconfirmed", apiCode: null, tvSymbol: "HIGH_FREQUENCY_VOL_100_INDEX", minSize: 0.05, publishedMinSpread: 12.91, demoStart: 48900 },
];

export const SYMBOL_BY_NAME = new Map(SYMBOLS.map((s) => [s.name, s]));

export const LIVE_FEED_URL = "wss://api.derivws.com/trading/v1/options/ws/public";

export const FEED_NOTES = {
  live:
    "Live Deriv public Options WebSocket prices. These are not quotes from a Kenya MT5 login. Kenya MT5 availability is unconfirmed.",
  chart:
    "TradingView quote for the Deriv chart. The public Deriv options feed does not list this name. This is not a Kenya MT5 login.",
  demo:
    "Demo feed. This name is absent from the public Deriv price feed available to this app, and no MT5 credentials are configured.",
  demoFallback:
    "Demo fallback. The live public feed did not return usable candles for this symbol.",
  unavailable:
    "Quote unavailable. The Deriv chart quote did not load. No demo price is shown.",
};
