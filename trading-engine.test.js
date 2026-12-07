const test = require("node:test");
const assert = require("node:assert/strict");
const TradingEngine = require("./trading-engine");

test("trades gold and bitcoin independently with live-size P&L and margin", () => {
  const engine = new TradingEngine({
    positionSize: 0.01,
    startingBalance: 1000,
    leverage: 500,
    contractSizes: { "XAU/USD": 100, "BTC/USD": 1 }
  });

  engine.processCandles([
    { datetime: "2026-12-07 10:03:00", close: 4003 },
    { datetime: "2026-12-07 10:02:00", close: 4002 },
    { datetime: "2026-12-07 10:01:00", close: 4001 }
  ], "XAU/USD");
  assert.equal(engine.snapshot().positions[0].side, "buy");
  assert.equal(engine.snapshot().positions[0].volume, 0.01);
  assert.equal(engine.snapshot().positions[0].profit, 1);
  assert.equal(engine.snapshot().positions[0].margin, 8.01);

  engine.processCandles([
    { datetime: "2026-12-07 10:04:00", close: 4000 },
    { datetime: "2026-12-07 10:03:00", close: 4003 },
    { datetime: "2026-12-07 10:02:00", close: 4002 },
    { datetime: "2026-12-07 10:01:00", close: 4001 }
  ], "XAU/USD");

  engine.processCandles([
    { datetime: "2026-12-07 10:03:00", close: 20000 },
    { datetime: "2026-12-07 10:02:00", close: 19900 },
    { datetime: "2026-12-07 10:01:00", close: 19800 }
  ], "BTC/USD");

  const snapshot = engine.snapshot();
  assert.equal(snapshot.deals[0].symbol, "XAU/USD");
  assert.equal(snapshot.deals[0].profit, -2);
  assert.deepEqual(snapshot.positions.map((position) => position.symbol).sort(), ["BTC/USD", "XAU/USD"]);
  assert.equal(snapshot.positions.find((position) => position.symbol === "BTC/USD").profit, 1);
  assert.equal(snapshot.account.balance, 998);
  assert.equal(snapshot.account.equity, 999);
  assert.equal(snapshot.account.margin, 8.4);
  assert.equal(snapshot.account.freeMargin, 990.6);

  const orderCount = snapshot.orders.length;
  engine.processCandles([
    { datetime: "2026-12-07 10:03:00", close: 20000 },
    { datetime: "2026-12-07 10:02:00", close: 19900 },
    { datetime: "2026-12-07 10:01:00", close: 19800 }
  ], "BTC/USD");
  assert.equal(engine.snapshot().orders.length, orderCount);
});
