# Wealth Projection

An all-purpose FIRE and wealth projection tool. Instead of one big compound-interest
calculator, every account compounds on its own terms. Then they're stacked together,
and retirement drawdown is simulated across them.

No build step and no dependencies. It's plain HTML, CSS and JS, so it runs from any static host (or just open `index.html`).

## What it models

Each account has:

| Field | What it does |
|---|---|
| Balance, monthly in | Starting money and regular contributions |
| Growth % / yr | Nominal annual return, compounded monthly |
| Fees % / yr | Taken off the growth rate |
| Raise contributions % / yr | Contributions step up each year (pay rises) |
| Bonus / match % | Added on top of contributions, e.g. LISA 25% bonus, pension tax relief, employer match |
| …on max per year | Cap on contributions that earn the bonus (LISA: £4,000) |
| Stop paying in at age | e.g. LISA contributions end at 50 |
| Accessible from age | Locked until then (pension 57, LISA 60). Drawdown skips it until it unlocks |
| Early exit penalty % | Lost if you cash out before the access age, unless it's for a home (LISA: 25%) |
| Spend from this in retirement | Untick for things you won't sell |
| Cash out at age / amount | Take all of it (closes the account) or a set amount at an age, e.g. using the LISA for a house |
| Towards home | Cashed-out money becomes the house deposit, or pays down the mortgage if you already own |

### Home & mortgage

Optional. Either you own it now (value + mortgage left) or you buy at an age, at a price given in
today's money that grows with house prices until then. The deposit is every account cashed out
"towards home" by then, plus any extra cash. The mortgage is a standard repayment mortgage
(rate, term, monthly overpayments). Payments come from salary while working and from savings once
retired, so an outstanding mortgage pushes your retirement later. Home equity counts towards net
worth and shows as its own band on the chart, but it isn't counted towards the FIRE number.

Presets fill in sensible UK defaults: S&S ISA, Lifetime ISA, workplace pension, SIPP, GIA,
cash, crypto, property equity, and custom. Everything is editable.

Global settings: current age, plan-until age, retirement spending (today's money), safe
withdrawal rate, inflation, other income such as the State Pension from a given age.

## What it tells you

- **FIRE number**: spending ÷ SWR, and the age your total wealth reaches it.
- **Earliest you can stop**: the earliest age where, stopping contributions and withdrawing
  your (inflation-adjusted) spending, the money never runs short before your plan-until age.
  Locked accounts and other income are taken into account. This is usually a more useful answer than the FIRE number
  when a lot of your money sits in pensions.
- Or pick a **fixed** age and see whether it works, and where it runs short (a bridging gap before pensions unlock is flagged).
- A stacked chart per account (today's or future money) with a hover breakdown, plus a year-by-year table.

Drawdown takes from accounts **top to bottom** of the list, skipping anything locked, so the order is your withdrawal strategy.

### Overview & groups

The Overview panel lists every account with its balance, monthly payment, growth and projected value
at retirement. From there you can:

- **Reorder** by dragging the ⋮⋮ handle (or ↑ ↓ on touch screens). The order is the drawdown order.
- **Group** accounts (e.g. Investing, House, Safety net): name, colour, collapse and reorder groups;
  drag accounts between them or pick the group on the account's card. Groups show subtotals, and the
  chart and table can be switched to show one band per group.
- **Recolour** any account or group from 8 fixed, colour-blind-checked colours. Picking one that's in
  use swaps the two.
- Click a name to open that account's detail card. Cards collapse to a one-line summary.

Groups keep money order simple: group 1's accounts are spent first, then group 2's, and so on, with
anything not in a group last.

### Mortgage on the chart

With a home included, the mortgage is drawn as a hatched band **below zero**, so the debt shrinks
visibly as you pay it off. Everything above zero is net worth: investments plus home equity.
Home equity and the mortgage have separate switches above the chart, so you can show either,
both or neither. With equity off, the bands above zero are just your investments.

## Not modelled (yet)

Tax on withdrawals, market volatility / sequence risk, ISA/pension annual allowances, other debts (car, student loan), remortgaging at a new rate.

## Demo and clearing

The first time you open it, a made-up **demo plan** is shown, marked with a striped DEMO band.
Change anything and it becomes your plan. **Load demo** brings the example back (it asks first if
you have your own plan), and **Clear** wipes everything for a clean start (also asks first).

## Look

Styled to match [Service Sheets](https://github.com/NiceWorkLad/ServiceSheets): a white toolbar over a
grey desk, square corners, ink-outlined buttons, small uppercase labels and one red accent, set in
Atkinson Hyperlegible. Light and dark follow the system setting. Chart colours are the only other
colours: they're checked for colour-blind separation.

## Data

Saved in your browser's localStorage. Use **Export** / **Import** to move it between devices as JSON.
Nothing is sent anywhere.

## Hosting

Deployed with [quickhost](https://github.com/NiceWorkLad/quickhost). Settings live in `.quickhost.yml`.

```sh
quickhost deploy NiceWorkLad/WealthProjection   # → https://wealth-projection.whittleadams.com
```

`auto: true` means the server's updater redeploys whenever `main` gets new commits
(run `quickhost auto start` once if the updater isn't installed yet).

## Development

```sh
npm test          # node --test, engine unit tests
python3 -m http.server   # or just open index.html
```

- `js/engine.js`: pure projection maths (works in Node and the browser)
- `js/icons.js`: the few Lucide icons used, embedded
- `fonts/`: Atkinson Hyperlegible (SIL OFL) and the Lucide licence (ISC)
- `js/groups.js`: ordering, grouping and colour-swap helpers (pure, tested)
- `js/chart.js`: SVG stacked area chart with a debt band below zero
- `js/app.js`: UI state, inputs, persistence
