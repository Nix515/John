# Northstar XAU/USD and BTC/USD Trading

Express backend and frontend for live Twelve Data XAU/USD and BTC/USD 1-minute
candles and a uniform-size virtual trading engine. Other quote-list symbols
remain simulated.

## Local setup

1. Create a Twelve Data account and rotate the API key that was previously used
   in source code.
2. Create `.env` or set a shell variable:

   ```bash
   TWELVE_DATA_API_KEY=your_new_key npm start
   ```

   Windows PowerShell:

   ```powershell
   $env:TWELVE_DATA_API_KEY="your_new_key"
   npm start
   ```

3. Open `http://localhost:3000`.

## Tests

```bash
npm test
```

## Production deployment

The application is a Node server, not a static page. GitHub Pages alone cannot
run the Express API or trading engine.

### Render (recommended)

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint** and connect the repository, or create
   a Web Service with Node runtime, build command `npm ci`, and start command
   `npm start`.
3. Set `TWELVE_DATA_API_KEY` to a rotated Twelve Data key. Set
   `NODE_ENV=production`; the cache and polling defaults are already suitable.
4. Deploy and verify `https://<render-service>.onrender.com/api/health`,
   `/api/markets`, `/api/xau`, and `/api/btc`.
5. Add `astrosoftware.nl` as a custom domain to this same Render service and
   follow Render's DNS instructions. The frontend calls `/api/xau` on its own
   origin, so the frontend and API should be served by this Express app.

The included `render.yaml` can create this service with one Blueprints deploy.
Do not host just `index.html` on GitHub Pages: GitHub Pages cannot serve the
Express API. If you choose a separate frontend host, you must configure its
`xau-api-base` meta value to the exact deployed backend URL and allow that
origin in `server.js`.

### Docker

```bash
docker build -t northstar-xau .
docker run --rm -p 3000:3000 \
  -e TWELVE_DATA_API_KEY=your_new_key \
  -e NODE_ENV=production \
  northstar-xau
```

### Live market feed and virtual account

The backend fetches `XAU/USD` and `BTC/USD` separately from Twelve Data using
1-minute candles. It keeps the newest candle for live chart/mark-to-market data
and sends only completed candles to the bot. The bot compares completed candle
closes independently for each symbol and opens or reverses a 0.01-lot virtual
position on a direction change.

The default USD simulation assumptions are a $1,000 starting balance, 1:500
leverage, 100 oz per XAU lot, and 1 BTC per BTC lot. Required margin is
calculated as market price × lot size × contract size ÷ leverage. These are
configurable with `STARTING_BALANCE`, `MARGIN_LEVERAGE`, `XAU_CONTRACT_SIZE`,
`BTC_CONTRACT_SIZE`, and `POSITION_SIZE`. They are simulator defaults, not a
claim about any specific broker's contract or leverage rules.

The API routes `/api/markets`, `/api/xau`, `/api/btc`, and `/api/trading/log`
serve live prices and virtual account activity. The app updates the quote list,
chart, open-position P&L, realized balance, equity, margin, free margin, and
trade history from the backend snapshot.

The server requests:

`https://api.twelvedata.com/time_series?apikey=...&interval=1min&symbol=XAU/USD`

and the same endpoint with `symbol=BTC/USD`.

The key must be supplied through `TWELVE_DATA_API_KEY`; it must not be committed
to source control.

### Production notes

- Virtual orders, deals, positions, and history for both instruments are stored
  in process memory.
- Restarting or deploying replaces that state.
- For durable accounts/history, add PostgreSQL or Redis and persist snapshots.
- The `/api/health` endpoint is intended for platform health checks.
