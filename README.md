# econgame

Take the chair of Westoria’s central bank in this single-player browser simulation. You take office in 2000 with ten years of economic history to draw on. Each quarter, you decide what borrowing should cost while households, businesses, markets, and five foreign economies respond on their own schedules.

![Westoria’s Economy dashboard in Q1 2000, with five years of charts for interest rates, inflation, unemployment, output, stocks, and bond yields.](docs/screenshots/economy.png)

In the run above, consumer prices are falling and unemployment is 6.8%, yet the stock market is up sharply over the past year. Which signal would you act on?

## Run locally

With Node.js and npm installed, run these commands from the project directory.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Choose a name and a signature strength for your chair. The seed sets the starting economy. Enter `42` to inherit the one pictured here.

## Play a quarter

1. **Read the economy.** Compare the latest inflation and unemployment figures with market expectations. GDP arrives quarterly. The **Households** and **Sectors** tabs show who is feeling the pressure, and **Foreign** lets you inspect a trading partner’s economy.
2. **Set policy.** Set the short-term interest rate in **Policy**, or use a narrower tool such as the mortgage lending cap. Every Q1, review the **Rate Path** and confirm or revise the moves you expect to make. Bond markets take that guidance into account.
3. **Advance time.** Choose **Next Quarter** to watch 13 weeks unfold, or **Skip** to see the same quarter’s outcome immediately. The game autosaves in your browser after each quarter. Use **saves** to keep a named copy before trying a different policy.

![The Policy panel with a quarter-point rate increase queued alongside bank reserve, lending, balance sheet, and foreign exchange controls.](docs/screenshots/policy.png)

## Stay for another term

Every five years, you can stand for the board’s confirmation vote or step aside. Win the vote and you choose a trait for your next term. If the challenger takes office, you play on as the new chair and inherit the economy you helped shape.

![The 2005 reappointment screen comparing the sitting chair’s economic record and signature strength with the challenger’s, alongside the options to stand or step aside.](docs/screenshots/reappointment.png)

## Development

The weekly simulation lives in `src/sim/`. The React interface uses Zustand for game state, ECharts for charts, and IndexedDB for saves. The game runs entirely in the browser.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the Vitest suite |
| `npm run build` | Type-check and build the app into `dist/` |
| `npm run preview` | Serve the production build locally |

For the trade-offs behind each policy tool, read the [policy guide](POLICY.md). For the weekly simulation, data releases, and save format, see the [architecture guide](docs/ARCHITECTURE.md).
