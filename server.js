const express = require("express");
const path = require("path");
const TradingEngine = require("./trading-engine");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.TWELVE_DATA_API_KEY;
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 30_000);
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 60_000);
const POSITION_SIZE = Number(process.env.POSITION_SIZE || 0.01);
const STARTING_BALANCE = Number(process.env.STARTING_BALANCE || 1000);
const LEVERAGE = Number(process.env.MARGIN_LEVERAGE || 500);
const CONTRACT_SIZES = {
  "XAU/USD": Number(process.env.XAU_CONTRACT_SIZE || 100),
  "BTC/USD": Number(process.env.BTC_CONTRACT_SIZE || 1)
};
const SYMBOLS = {
  XAUUSD: "XAU/USD",
  BTCUSD: "BTC/USD"
};

if (!API_KEY) {
  console.error("TWELVE_DATA_API_KEY is required.");
  process.exit(1);
}
if (![POSITION_SIZE, STARTING_BALANCE, LEVERAGE, ...Object.values(CONTRACT_SIZES)]
  .every((value) => Number.isFinite(value) && value > 0)) {
  console.error("Trading and margin environment values must be positive numbers.");
  process.exit(1);
}

const engine = new TradingEngine({
  positionSize: POSITION_SIZE,
  startingBalance: STARTING_BALANCE,
  leverage: LEVERAGE,
  contractSizes: CONTRACT_SIZES
});
const marketCache = {};
const inFlightRequests = {};
const lastFetchErrors = {};

async function fetchMarketData(key) {
  const symbol = SYMBOLS[key];
  if (marketCache[key] && Date.now() < marketCache[key].expiresAt) {
    return marketCache[key].data;
  }
  if (inFlightRequests[key]) return inFlightRequests[key];

  inFlightRequests[key] = (async () => {
    const url = new URL("https://api.twelvedata.com/time_series");
    url.search = new URLSearchParams({
      apikey: API_KEY,
      interval: "1min",
      symbol
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Twelve Data returned HTTP ${response.status}`);

    const payload = await response.json();
    if (payload.status === "error" || payload.code) {
      throw new Error(payload.message || "Twelve Data request failed");
    }
    if (!Array.isArray(payload.values)) {
      throw new Error("Twelve Data returned no time-series values");
    }

    const candles = payload.values
      .map((value) => {
        const open = Number(value.open);
        const high = Number(value.high);
        const low = Number(value.low);
        const close = Number(value.close);
        if (!value.datetime || ![open, high, low, close].every(Number.isFinite)) return null;
        return { datetime: value.datetime, open, high, low, close };
      })
      .filter(Boolean);

    const latest = candles[0] || null;
    const completedCandles = candles.slice(1);
    engine.processCandles(completedCandles, symbol);
    if (latest) engine.markToMarket(symbol, latest.close);

    const data = {
      symbol,
      interval: "1min",
      currency: "USD",
      meta: payload.meta || null,
      candles,
      latest,
      lastCompletedCandle: completedCandles[0] || null,
      tradingDate: latest ? latest.datetime.slice(0, 10) : null,
      trading: engine.snapshot(),
      serverTime: new Date().toISOString()
    };
    marketCache[key] = { data, expiresAt: Date.now() + CACHE_TTL_MS };
    delete lastFetchErrors[key];
    return data;
  })();

  try {
    return await inFlightRequests[key];
  } catch (error) {
    lastFetchErrors[key] = error.message;
    if (marketCache[key]) {
      return { ...marketCache[key].data, stale: true, error: error.message };
    }
    throw error;
  } finally {
    delete inFlightRequests[key];
  }
}

async function fetchAllMarkets() {
  const entries = await Promise.all(
    Object.keys(SYMBOLS).map(async (key) => {
      try {
        return [key, await fetchMarketData(key)];
      } catch (error) {
        return [key, { error: error.message }];
      }
    })
  );
  return Object.fromEntries(entries);
}

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "32kb" }));
app.use("/api", (request, response, next) => {
  response.set("Cache-Control", "no-store");
  const origin = request.headers.origin;
  if (
    !origin ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    origin === "https://astrosoftware.nl" ||
    origin === "https://www.astrosoftware.nl"
  ) {
    response.set("Access-Control-Allow-Origin", origin || "*");
  }
  response.set("Vary", "Origin");
  response.set("Access-Control-Allow-Headers", "Content-Type");
  response.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (request.method === "OPTIONS") return response.sendStatus(204);
  next();
});

app.get("/", (_request, response) => {
  response.sendFile(path.join(__dirname, "index.html"));
});

app.get("/api/markets", async (_request, response) => {
  const markets = await fetchAllMarkets();
  response.json({
    markets,
    trading: engine.snapshot(),
    serverTime: new Date().toISOString()
  });
});

for (const [key, route] of [["XAUUSD", "xau"], ["BTCUSD", "btc"]]) {
  app.get(`/api/${route}`, async (_request, response) => {
    const data = await fetchMarketData(key).catch((error) => ({ error: error.message }));
    if (data.error) {
      return response.status(502).json({
        error: `Unable to fetch ${SYMBOLS[key]} data`,
        details: data.error
      });
    }
    response.json(data);
  });
}

app.get("/api/trading/log", async (_request, response) => {
  await fetchAllMarkets();
  response.json(engine.snapshot());
});

app.get("/api/health", (_request, response) => {
  response.json({
    status: "ok",
    environment: process.env.NODE_ENV || "development",
    symbols: Object.keys(SYMBOLS),
    cacheAgeSeconds: Object.fromEntries(
      Object.entries(marketCache).map(([key, value]) => [
        key,
        Math.max(0, Math.round((value.expiresAt - Date.now()) / 1000))
      ])
    ),
    lastFetchErrors
  });
});

const pollTimer = setInterval(() => {
  fetchAllMarkets().catch((error) => {
    console.error("Market data polling failed.", error);
  });
}, POLL_INTERVAL_MS);
pollTimer.unref();

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`XAU/USD and BTC/USD server listening on port ${PORT}`);
  fetchAllMarkets().catch((error) => {
    console.error("Initial market data fetch failed.", error);
  });
});

function shutdown(signal) {
  console.log(`${signal} received; closing server.`);
  clearInterval(pollTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
