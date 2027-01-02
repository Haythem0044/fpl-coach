# FPL Coach

**Finds the best Fantasy Premier League squad, captain and transfers, and shows why.**

![A team planned over five gameweeks, with chips, transfers and the Bench Boost lineup](docs/screenshot.png)

## What it does

- **Best squad**: the strongest 15 players for £100m over the next 1, 3 or 5 gameweeks
- **Build around my picks**: choose any number of players and a budget, and get 20 different teams, ranked from strongest to weakest, completed by the solver, for the most points, the most danger or the safest choice
- **My team**: enter a team ID to get the lineup and captain of every coming gameweek, a week-by-week plan (transfers, bench, captain), replacements if a player is injured, players in form, and the best week for each chip (Free Hit, Bench Boost, Triple Captain, Wildcard)
- **Ask the coach**: a chat in any language, tuned for Spanish and Tunisian Arabic in Latin letters, that can use the app itself (read the user's team, search players, compare them, plan transfers and chips, build teams)
- **Matches**: results of every gameweek and the matches still to play, with kick-off in your time zone
- **Why**: click a player to see where the points come from (playing time, goals, assists, clean sheets, defensive actions, bonus) and the prediction for each match

## How it works

```
Official FPL data -> expected points per player and match -> integer linear program -> squad, lineup, captain
```

1. **Prediction** (`public/js/projection.js`). Expected points are the sum of each action's value times its probability. Rates per 90 minutes are shrunk towards the position average, so one goal in 20 minutes does not make a star. Team strength comes from real scores, and clean sheets from a Poisson model.
2. **Planning** (`public/js/planner.js`). Chips are placed in the week where they add the most points, then `public/js/season.js` decides which transfer to make and when: five gameweeks are solved together, and unused free transfers are saved.
3. **Optimization** (`public/js/optimizer.js`). The FPL rules (budget, positions, 3 players per club, number of transfers) are written as linear constraints. [HiGHS](https://highs.dev), compiled to WebAssembly, returns the exact optimum in the browser, in about 0.3 seconds.

### The chat

The AI never computes points. It chooses a tool (function calling), the browser runs it with the real data and the solver, and the AI explains the result:

```
question -> server (holds the API key) -> LLM -> "call plan_team" -> browser computes and updates the page -> LLM -> answer
```

The AI only reads the app's data. It cannot change anything alone: the code asks the user for an OK before each change. Urgent things (injured player, deadline in less than 24 hours, chip about to expire) are found by plain rules, and the user decides.

`server/chat.js` holds the rules and the tool list, `public/js/coach-tools.js` runs them. The model is GPT-OSS 120B on the free tier of Groq.

## Does it work?

`npm run exam` goes back in time: for every gameweek it predicts with the data available before it, then compares with the real points. Season 2025/26, gameweeks 6 to 38:

| Method | Real points of its top 20 players | Real points of its captain |
|---|---|---|
| **FPL Coach** | **4.57** | **6.52** |
| Form only | 3.83 | 5.06 |
| Points per game only | 3.84 | 5.79 |

One setting (the weight of recent form) was chosen on this same season. On the first 10 gameweeks of 2026/27, which were not used to choose it, the order is the same.

`npm run exam:season` plays a whole season with real points, no chips. Average of six runs (2024/25 and 2025/26, starting at gameweeks 6, 12 and 18), points per week: never change 54.6, one plan for five weeks 58.3, week by week 60.5. The cost of a transfer was tuned on these same seasons, so expect a smaller gain.

Limits: past injuries are not in the history, so the exam cannot use them. Predictions are averages, and one match can always surprise.

## Run it locally

Node.js 22.9 or later.

```bash
git clone https://github.com/Haythem0044/fpl-coach.git
cd fpl-coach
npm install
npm run dev
```

Then open **http://localhost:3002**. The chat needs a free key from console.groq.com in `.env` (`GROQ_API_KEY=...`). Everything else works without a key.

## Roadmap

- [x] Best squad, lineup and captain
- [x] Transfers for an existing team
- [x] Backtest on a full season
- [x] AI chat that can use the app
- [ ] Machine learning model for the prediction (Python)
- [x] Chips: Wildcard, Free Hit, Bench Boost, Triple Captain

## Author

**Haythem Fridhi**, self-taught full-stack developer based in Bilbao, Spain. GitHub: [@Haythem0044](https://github.com/Haythem0044)

## Credits

Data: Fantasy Premier League, and [vaastav/Fantasy-Premier-League](https://github.com/vaastav/Fantasy-Premier-League) for past seasons. Solver: [highs-js](https://github.com/lovasoa/highs-js), MIT. Font: Sofia Sans, SIL Open Font License. Not affiliated with the Premier League.
