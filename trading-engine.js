const DEFAULT_CONTRACT_SIZES = {
  "XAU/USD": 100,
  "BTC/USD": 1
};

class TradingEngine {
  constructor({
    positionSize = 0.01,
    startingBalance = 1000,
    leverage = 500,
    contractSizes = DEFAULT_CONTRACT_SIZES
  } = {}) {
    this.positionSize = positionSize;
    this.startingBalance = startingBalance;
    this.leverage = leverage;
    this.contractSizes = { ...DEFAULT_CONTRACT_SIZES, ...contractSizes };
    this.orders = [];
    this.deals = [];
    this.history = [];
    this.positions = [];
    this.nextTicket = 100000;
    this.lastProcessedDatetime = {};
  }

  processCandles(candles, symbol) {
    const chronological = [...candles].reverse();
    const lastProcessed = this.lastProcessedDatetime[symbol];

    for (let i = 1; i < chronological.length; i += 1) {
      const previous = chronological[i - 1];
      const candle = chronological[i];
      if (!candle.datetime || (lastProcessed && candle.datetime <= lastProcessed)) continue;

      if (candle.close > previous.close) {
        this.openOrReverse(candle, symbol, "buy");
      } else if (candle.close < previous.close) {
        this.openOrReverse(candle, symbol, "sell");
      }

      this.lastProcessedDatetime[symbol] = candle.datetime;
    }

    this.markToMarket(symbol, chronological.at(-1)?.close);
    return this.snapshot();
  }

  openOrReverse(candle, symbol, side) {
    const opposing = this.positions.find(
      (position) => position.symbol === symbol && position.side !== side
    );
    if (opposing) this.closePosition(opposing, candle, "reversal");

    const existing = this.positions.find(
      (position) => position.symbol === symbol && position.side === side
    );
    if (existing) return;

    const ticket = ++this.nextTicket;
    const contractSize = this.contractSizes[symbol];
    const position = {
      ticket,
      symbol,
      side,
      volume: this.positionSize,
      contractSize,
      openPrice: candle.close,
      markPrice: candle.close,
      margin: this.calculateMargin(candle.close, this.positionSize, contractSize),
      openedAt: candle.datetime,
      profit: 0
    };
    this.positions.push(position);
    this.orders.push({
      ticket,
      symbol,
      side,
      volume: this.positionSize,
      price: candle.close,
      datetime: candle.datetime,
      status: "filled"
    });
    this.history.push({
      type: "order",
      ticket,
      symbol,
      side,
      volume: this.positionSize,
      price: candle.close,
      datetime: candle.datetime
    });
  }

  closePosition(position, candle, reason) {
    const direction = position.side === "buy" ? 1 : -1;
    const profit = this.roundMoney(
      (candle.close - position.openPrice) *
        direction *
        position.volume *
        position.contractSize
    );
    const closedDeal = {
      ticket: position.ticket,
      symbol: position.symbol,
      side: position.side,
      volume: position.volume,
      openPrice: position.openPrice,
      closePrice: candle.close,
      profit,
      datetime: candle.datetime,
      reason
    };
    this.deals.push(closedDeal);
    this.history.push({ type: "position", ...closedDeal });
    this.history.push({ type: "deal", ...closedDeal });
    this.positions = this.positions.filter((item) => item.ticket !== position.ticket);
  }

  markToMarket(symbol, price) {
    if (!Number.isFinite(price)) return;
    for (const position of this.positions) {
      if (position.symbol !== symbol) continue;
      const direction = position.side === "buy" ? 1 : -1;
      position.markPrice = price;
      position.profit = this.roundMoney(
        (price - position.openPrice) *
          direction *
          position.volume *
          position.contractSize
      );
      position.margin = this.calculateMargin(price, position.volume, position.contractSize);
    }
  }

  calculateMargin(price, volume, contractSize) {
    return this.roundMoney((price * volume * contractSize) / this.leverage);
  }

  roundMoney(value) {
    return Number(value.toFixed(2));
  }

  snapshot() {
    const realizedProfit = this.deals.reduce((sum, deal) => sum + deal.profit, 0);
    const floatingProfit = this.positions.reduce((sum, position) => sum + position.profit, 0);
    const balance = this.roundMoney(this.startingBalance + realizedProfit);
    const equity = this.roundMoney(balance + floatingProfit);
    const margin = this.roundMoney(
      this.positions.reduce((sum, position) => sum + position.margin, 0)
    );

    return {
      positionSize: this.positionSize,
      leverage: this.leverage,
      contractSizes: this.contractSizes,
      positions: this.positions,
      orders: this.orders,
      deals: this.deals,
      history: this.history,
      lastProcessedDatetime: this.lastProcessedDatetime,
      account: {
        currency: "USD",
        startingBalance: this.startingBalance,
        balance,
        equity,
        margin,
        freeMargin: this.roundMoney(equity - margin),
        marginLevel: margin > 0 ? this.roundMoney((equity / margin) * 100) : null,
        realizedProfit: this.roundMoney(realizedProfit),
        floatingProfit: this.roundMoney(floatingProfit)
      }
    };
  }
}

module.exports = TradingEngine;
