# Wealth Projection

An all-purpose FIRE and wealth projection tool. Instead of one big compound-interest
calculator, every account compounds on its own terms. Then they're stacked together,
and retirement drawdown is simulated across them.

No build step and no dependencies. It's plain HTML, CSS and JS, so it runs from any static host (or just open `index.html`).

## Pages

- **Projection** (the default): the chart, as large as the screen allows, with the year readout beside
  it and the headline numbers, retirement summary and FIRE types underneath.
- **Your plan** (`#plan`): everything you enter. Overview and account details on one side; you,
  income and home on the other. Back and Forward move between the two pages.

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
| Change payments later | Up to 6 changes by age: from 35 pay £600 a month, from 55 pay 0 (stops). Yearly rises carry on from each new amount. A blank amount is ignored |
| Accessible from age | Locked until then (pension 57, LISA 60). Drawdown skips it until it unlocks |
| Early exit penalty % | Lost if you cash out before the access age, unless it's for a home (LISA: 25%) |
| Spend from this in retirement | Untick for things you won't sell |
| Cash out at age / amount / share % | Take all of it (closes the account), a set amount, or a share (e.g. 50%) at an age, e.g. using the LISA for a house. A part cash-out leaves the rest invested |
| Towards home | Cashed-out money becomes the house deposit, or pays down the mortgage if you already own |

### ISA and pension allowances

The Overview checks each person's payments against the UK allowances, year by year (payment rises included),
and says which account and from what age:

- **£20,000 a year across all ISAs** (Cash, Stocks & Shares and Lifetime ISAs together). Each person has their own,
  so a couple gets £40,000 between them.
- **£4,000 a year into a Lifetime ISA**, which can only be opened before 40.
- **£12,000 a year into cash ISAs** for under-65s, from 6 April 2027.
- **£60,000 a year into pensions** (the annual allowance; carry forward and the high-earner taper aren't modelled).

The account cards show the same warnings. A switch under them, **Over the ISA limits**, has three settings:

- **Warn me** (the default): pay in what you entered and list the years it's over.
- **Cap at the limit**: ISA payments stop at the allowances each year, per person. Accounts higher up the Overview
  are filled first, a Lifetime ISA also stops at £4,000 and cash ISAs at £12,000 (from April 2027, under 65). The
  amount held back isn't invested anywhere; the panel says how much it is, so you can add a general investment
  account for it. Pensions are never capped, only warned about.
- **Ignore**: no checks at all.

Years run from today, not from 6 April, so the checks are a close guide rather than exact tax years.

### Workplace pensions as a % of salary

A workplace pension's payments can be **£ a month** (everything going in) or **% of salary**: what you pay, what your
employer pays, how you pay in (**relief at source**, **net pay** or **salary sacrifice**) and whether it's worked out on
**qualifying earnings** (£6,240 to £50,270, the auto-enrolment default) or all your salary. The card then shows what it
costs you from take-home, the tax relief, the employer's share and the total going in, and the payments rise with your pay.

It needs your salary before tax (Income). Leave it blank and it's estimated from take-home pay, which is taken to be after
tax and pension, as on a payslip. The card also says:

- if **salary sacrifice** would save money for the same amount going in (mostly National Insurance), including the
  £2,000 a year cap on NI-free sacrifice from April 2029, with links to GOV.UK and MoneyHelper;
- if you're a **higher-rate taxpayer** and can claim more relief through Self Assessment (relief at source, and SIPPs).

Tax figures are rough: 2026/27 rates for England, Wales and Northern Ireland, worked out yearly. Scotland's bands,
student loans, tax codes and benefits in kind aren't included, and the app says so wherever it shows them.

### Home & mortgage

Optional. The panel leads with the three numbers that matter: **house price**, **deposit** and
**monthly payment**, then the mortgage, the age you're mortgage-free and the interest paid.

- **I'm buying one**: buying age, price in today's money (rising with house prices until then), the
  accounts that pay the deposit (tick them, then choose all of each, a %, or a set amount; they're cashed out when you buy, and a Lifetime ISA is
  allowed even though it's otherwise locked), plus any cash from elsewhere.
  Buy **at an age**, or **when I can afford it**: the earliest age where the deposit money (after
  any buying costs) reaches your target % of the price (10% by default) and the mortgage is within
  what lenders lend (4.5× salary before tax by default, both salaries for a couple). The buying age
  and the deposit cash-outs move to it as your plan changes. Each ticked account has a slider for
  how much of it to use (5% to all of it).
  Optionally **include buying costs**: Stamp Duty (England and NI rates from April 2025, with
  first-time buyer relief up to £500,000) plus solicitor, survey and mortgage fees (£3,000 by default,
  in today's money). They're paid from the deposit money, so the deposit and mortgage reflect them.
- **I own one now**: value now and mortgage left.
- **Mortgage**: either set the term (the payment is worked out), or enter the monthly payment you
  already pay (the term is however long it takes). Overpayments shorten it, either for the whole
  mortgage or just the first few years (e.g. £200 a month for the first 5 years).

Payments come from salary while working and from savings once retired, so an outstanding mortgage
pushes your retirement later. Home equity counts towards net worth but not the FIRE number.

### Overview & groups

The Overview panel lists every account with its balance, monthly payment, growth and projected value
at retirement. From there you can:

- **Reorder** by dragging the ⋮⋮ handle (or ↑ ↓ on touch screens). The order is the drawdown order.
- **Group** accounts (e.g. Investing, House, Safety net): name, colour, collapse and reorder groups;
  drag accounts between them or pick the group on the account's card. Groups show subtotals, and the
  chart and table can be switched to show one band per group.
- **Recolour** any account or group from 8 fixed, colour-blind-checked colours. Picking one that's in
  use swaps the two. **Mix colours** (in the Overview and above the chart) re-deals them with some colour
  theory: it tries every arrangement and scores it on the closest pair of neighbouring bands (and, less, the
  closest pair overall, so a few accounts get colours spread around the wheel). Distance is in OKLab, for normal
  vision and simulated protanopia, deuteranopia and tritanopia (Machado 2009), each pair by its worst case. It
  picks at random among arrangements within 8% of the best, never the current one (`mixSlots` in `js/groups.js`).
  The palette's light-theme hex values are copied there for scoring, so keep them in step with `--series-1…8`.
- Click a name to open that account's detail card. Cards collapse to a one-line summary.

Groups keep money order simple: group 1's accounts are spent first, then group 2's, and so on, with
anything not in a group last.

### Mortgage on the chart

With a home included, the mortgage is drawn as a hatched band **below zero**, so the debt shrinks
visibly as you pay it off. Everything above zero is net worth: investments plus home equity.
Home equity and the mortgage have separate switches above the chart, so you can show either,
both or neither. With equity off, the bands above zero are just your investments.

## Not modelled (yet)

Tax on withdrawals, market volatility / sequence risk, other debts (car, student loan), remortgaging at a new rate.

## FIRE types

The FIRE types panel shows the common flavours of financial independence side by side. For each:
what you need (today's money), how far along you are now, the age you'd reach it if you keep saving,
and the earliest age you could stop.

| Type | What it means | Default |
|---|---|---|
| No FIRE | Normal retirement: work until State Pension age, then see your pot, the safe income it gives (with the State Pension) and whether it covers your spending | State Pension age (67) |
| Lean FIRE | A bare-bones budget | 70% of your spending |
| FIRE | Your normal spending | your spending |
| Chubby FIRE | Comfortable, with room for treats | 150% |
| Fat FIRE | Lavish | 200% |
| Barista FIRE | Part-time work covers some spending until an age, so you need less saved. "Part-time from" is the earliest you could switch | £12,000/yr until 67 |
| Coast FIRE | Stop saving: growth alone reaches your FIRE number by your coast age; work only covers today's bills. "Coasting from" is the earliest you could stop paying in | coast to 60 |

No FIRE is listed first, in the panel and the walkthrough. When what you've already invested is enough to coast
(growth alone gets you to your FIRE number by your coast age), Coast FIRE is marked **Good fit**, and the walkthrough
moves it up to second place. At 80% or more it says how close you are.

All of it is adjustable under **Adjust**. Tick any type to draw it on the chart as a labelled dashed
line (Coast FIRE is a rising curve: what you'd need at each age to coast). Targets count investments
only, never your home.

## Retirement (drawdown)

Under the headline tiles, the **Retirement** strip follows your money after you stop working, in
today's money: net worth when you stop, what you draw each year on average (and what pensions and
other income add), the lowest point, and what's left at the end of the plan (investments and net
worth including your home), or when money runs short. A **short spell** (money you can reach runs dry
before a pension or Lifetime ISA opens, then it lasts) is shown as e.g. *short 51–57*, and only those years
are shaded on the chart; **runs out** is kept for money that doesn't last to the end of the plan.
Spending comes out of each account's growth first and then what was paid in, so the chart's
*Paid in vs growth* shading keeps showing your deposits for as long as they're really there.
**Stop working** can also be set to
**At State Pension age** for a normal, no-FIRE retirement.

## Chart

- **Bars** (the default) or **Area**: stacked by account, group or person, one bar per year.
- **Zoom into some years**: drag the ends of the bar under the chart (or drag its middle to slide,
  click it to jump), or drag across the chart itself with the mouse. The money axis rescales to the
  years shown. **All years** or a double-click on the chart shows everything again. The handles are
  sliders too: ← → a year, Shift for 5. The zoom lasts for the visit; it isn't saved.
- **Full screen** button (Esc to leave). It has **Projection** and **Your plan** buttons, and an **Investing**
  dial: slide it to invest more or less of your take-home pay (both of you, for a couple). Every £ a month payment
  and later change scales by the same factor, so the mix between accounts stays the same, and ISA payments stop
  at the allowances (unless the checks are set to Ignore). % of salary pensions aren't changed. It's a what-if
  until you press **Use these amounts**; leaving full screen or **Reset** drops it. With no take-home pay entered
  it works as a % of what you pay in now.
- Arrow keys work across the app: ← → on switches, ↑ ↓ between Overview rows (Alt+↑ ↓ moves an
  account), ↑ ↓ through tick-box lists.
- The panel beside the chart (below it on narrow screens, at a fixed height so hovering never moves the
  page) shows a breakdown of one year, so it never covers the chart. It rests on your retirement year; hover (or focus the chart and use ← →, Shift for
  5 years, Home / End) to see any other year:
  calendar year, working or retired, each account's value and share, the change on the year before,
  progress towards your FIRE target, which other targets you've passed, and withdrawals or shortfalls.
  The band under the pointer is highlighted.

## Income by year

A second chart under the projection, one bar per year of age (the year from that birthday), in today's or future
money like the main chart, and zoomed with it:

- **Take-home pay** while working (one band each for a couple).
- **State Pension & other income** once retired, in full, and **From savings**: what's withdrawn (including any
  mortgage payments).
- A dashed **Spending** line for the retired years (spending plus mortgage), so short years stand out; they're
  shaded as on the main chart.
- The readout beside it shows, for working years, what's saved from pay, the mortgage and what's left to live on;
  for retired years, spending, any income beyond it (the plan doesn't save it), and any shortfall.

## How long the money lasts

**Money lasts until age** (the end of the plan), or tick **Forever**: the plan runs to 110 and, as well as never
running short, your savings (in today's money) mustn't be smaller at 110 than 10 years before. "As early as the money
allows" then finds the earliest age that lasts for good, which is usually a few years later than to 95.

## Walkthrough

**Walk me through** opens a full-screen, one-question-per-page guide, like a short quiz:

1. **You**: age, and how long the money should last (to an age, or forever)
2. **Income**: take-home pay, how your pay grows (career presets such as *Tech & software* or
   *Steady / public sector*, or your own rate), and whether your savings rise with it
3. **Spending**: what you'll spend once you stop, and other income later (State Pension…)
4. **Accounts**: which ones you have, then a page for each
5. **Home**: buying (when, price, what pays the deposit, the mortgage) or owned (value, what's left, payment)
6. **Goal**: Lean, FIRE, Chubby, Fat, Barista or Coast, with the details each needs
7. **Stop working**: as early as possible, at an age, or not sure yet

Finishing opens the **full-screen chart** with your goal summarised across the top.
**Change my answers** (there, or "Go through your plan instead" on the first page) loads your
current plan into the walkthrough to edit; anything it doesn't ask about (fees, groups, colours,
names) is kept.

The dots along the top are the questions: click one, drag along the line, or focus it and use ← →
to jump back and forth. Keyboard: Enter continues, A, B, C pick, arrow keys move between answers
(and flick through questions when nothing is selected).

## Couples

Switch **You** to **As a couple** (or answer "Me and my partner" in the walkthrough) to plan for two:

- Names (optional), your partner's age, their own State Pension or other income, and their own
  take-home pay and pay growth.
- Every account has an owner: you, your partner, or **joint** (savings and investments; ISAs and
  pensions are always one person's). An account's ages (stop paying in, accessible from, cash out)
  are its owner's ages, so your partner's pension opens at *their* 57 and their LISA pays the
  deposit at *their* age when you buy.
- Spending, the home and when you stop working are for the household, in your ages. The chart shows
  both ages along the bottom, the hover and table show both, and **People** splits the chart by person.

## Income

Take-home pay and how it grows (rough guides: average ~3%, steady 2.5%, trades 4% while qualifying,
tech 7% for 8 years, professional 6% for 12 years, then 3%; or no real rises, or your own rate).
With **Savings rise with my pay**, every account's monthly payment grows in step with your pay. The
panel shows your savings rate and what's left each month after saving (and any mortgage).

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
Plans saved before the ISA switch existed keep their setting (**Ignore these limits** becomes **Ignore**).

## Versions and What's new

The version is set in one place, `<meta name="app-version">` in `index.html`, and shown next to the name in the
toolbar (`v1.2`). It links to `changes.html`, the What's new page, and says **New** to returning visitors until
they've opened it (the last version seen is kept in localStorage as `wealthprojection:seen-version`).
For a release: bump the meta tag, the `v1.2` text beside it and `package.json`, and add a section at the
top of `changes.html`.
Your plan is never sent anywhere. The only thing that leaves the browser is feedback you choose to send.

## Feedback

The **Feedback** button in the toolbar opens a small form: Bug, Idea or Other, a message, and an
optional email for a reply. It posts only what's typed there (plus which page you were on) to the
feedback API in `feedback-api/`, at `https://feedback.whittleadams.com`. The endpoint is set by the
`<meta name="feedback-endpoint">` tag in `index.html`.

### Feedback API and admin page

`feedback-api/server.js` is one file with no dependencies (Node's built-in `http` and `sqlite`),
deployed with Kamal next to the other apps on srv-01, with the database on the `wealth_feedback_data` volume.

- `https://feedback.whittleadams.com/admin`: sign in with the admin username and password to read feedback, filter
  by Unread / Bugs / Ideas / Other, mark read, delete, or export everything as JSON.
- Feedback older than 12 months is deleted automatically (`RETENTION_DAYS`), and the admin page can search by email or
  message to answer privacy requests.
- Safety: only the Wealth Projection site may post (CORS), 5 posts per IP per 10 minutes and 300 a
  day in total, a hidden honeypot field for bots, size and format checks on every field, and no IP
  addresses stored. The admin side has a timing-safe username and password check, a 5-minute lockout after 5 wrong tries
  (20 an hour across everyone), a 12-hour `HttpOnly`, `Secure`, `SameSite=Strict` session cookie,
  an Origin check on every action, and a no-script CSP. Messages are always shown escaped.

First deploy:

```sh
cd feedback-api
printf '%s' yourname > config/admin_user.key         # your admin username (gitignored); case doesn't matter
openssl rand -base64 24 > config/admin_password.key   # your admin password (gitignored); 12+ characters
kamal setup                                         # later: kamal deploy
```

To change the username or password, edit `config/admin_user.key` or `config/admin_password.key`, commit any code changes (Kamal builds from the last commit), and run `kamal deploy`. `kamal logs` follows the log.

## Legal and privacy

- `privacy.html`: the UK GDPR privacy notice (plan stays in the browser; feedback, visitor stats and server logs, with
  lawful basis, retention and rights).
- `changes.html`: What's new, newest first (see Versions).
- `terms.html`: terms of use, the "not financial advice / not FCA regulated" disclaimer, and the accessibility statement.
- The app's footer carries a short disclaimer and links to both; the feedback form links to the privacy notice.
- `LICENSE`: all rights reserved, plus the font and icon licences.
- Feedback is deleted automatically after `RETENTION_DAYS` (365) days. The admin page's search finds someone's
  feedback by email or message, for privacy requests.

If something changes what's collected (a new form, a third-party script, cookies), update `privacy.html` and its date.

## Hosting

Deployed with [quickhost](https://github.com/NiceWorkLad/quickhost). Settings live in `.quickhost.yml`.

```sh
quickhost deploy NiceWorkLad/WealthProjection   # → https://wealth-projection.whittleadams.com
```

`auto: true` means the server's updater redeploys whenever `main` gets new commits
(run `quickhost auto start` once if the updater isn't installed yet).

## Development

```sh
npm test          # node --test: engine, tax, groups and feedback API tests
python3 -m http.server   # or just open index.html
```

- `js/engine.js`: pure projection maths (works in Node and the browser)
- `js/tax.js`: rough UK income tax, NI, pension relief and the ISA / pension allowance checks (pure, tested)
- `js/icons.js`: the few Lucide icons used, embedded
- `fonts/`: Atkinson Hyperlegible (SIL OFL) and the Lucide licence (ISC)
- `js/wizard.js`: the step-by-step walkthrough
- `js/groups.js`: ordering, grouping and colour-swap helpers (pure, tested)
- `js/chart.js`: SVG stacked bar / area chart with a debt band below zero and the year readout panel
- `js/app.js`: UI state, inputs, persistence
- `js/feedback.js`: the feedback dialog
- `feedback-api/`: the feedback service and its admin page (Node, SQLite, Kamal)
