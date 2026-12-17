# Cardinals Prospect Battle

A Redbird Farmhands game ([@RedbirdFarmhand](https://x.com/RedbirdFarmhand)).

Two managers, two phones. Take turns drafting Cardinals prospects from the 2024–2026 farm system. On each turn you see **6 random prospects** and draft one, until both rosters are full: **C, IF, IF, OF, OF, SP, RP, RP**. Then you play 9 innings **live**. Between half-innings you watch your pitcher's **stamina bar** and decide when to go to the bullpen. The result goes on a **global leaderboard**.

- Online rooms with a 4-letter code or invite link
- **Play the Bot**: Rookie (drafts at random), Pro (scouts with some error), All-Star (always takes the best-rated player). The bot manages its own bullpen. Bot games don't count on the leaderboard.
- Optional pick clock (30/45/60/90s). If time runs out, you get a random pick from your 6.
- Optional "hide ratings" mode: draft on scouting info (stat line, age, level, pedigree), and the overalls are revealed at the game
- Live inning-by-inning line score, scoring plays, MVP, box score
- Stamina and bullpen calls: every pitcher has a stamina rating (STA). Each batter faced drains it, and below 40% the pitcher gets noticeably worse. When your pitcher drops under 60% stamina or just gave up 3+ runs, the game pauses for 8 seconds so you can keep him or bring in a reliever. Otherwise it keeps rolling. Pulled pitchers can't come back. Tick "Let the computer manage my bullpen" to skip the calls. A missed call is made automatically.
- Rematch button, share-your-result text, leaderboard with recent battles
- No npm dependencies

## Ratings

`npm run rate` gives every prospect an **overall (45–97)** from 2024–2026 only:

- **Performance:** OPS for hitters, K-BB% and ERA for pitchers. Adjusted for level, and pulled toward average when the sample is small.
- **Highest level reached**
- **Age vs. level:** young for the level is a plus.
- **Draft pedigree** and your **Top-30 rank**, if you add one in `data/overrides.json`

Hitters also get CON / POW / EYE / SPD, and pitchers get STUFF / CTRL / RUNS / STAMINA. Stamina comes from innings per appearance: about 5 IP per start ≈ 90, a one-inning reliever ≈ 50. The sim uses these: power drives home runs, eye vs. control drives walks, and stuff vs. contact drives strikeouts.

Open `data/ratings.csv` in Excel or Google Sheets to review every rating. To change one, add it to `data/overrides.json`:

```json
"ratings": {
  "Player Name": 88,
  "Other Player": { "ovr": 80, "pow": 95 },
  "Some Pitcher": { "sta": 70 }
}
```

Then run `npm run rate` again.

How much the ratings matter in the sim (tested over 20,000 games): a team 3–5 OVR points better wins about **60%** of the time, and a team 15+ points better wins about **84%**. Draft well, but upsets happen.

## Admin page

Go to **/admin.html** on your site (e.g. `prospect-battle.vercel.app/admin.html`). From there you can:

- search any prospect and change their **OVR or sub-ratings, including stamina (STAM)** (changes go live within ~30 seconds)
- **Reset** a player back to the calculated rating
- untick **In draft** to pull a player out of the draft pool (released, traded, injured)
- remove a manager from the **leaderboard**
- **Download backup** of all your edits

**Set your password once:** in Vercel, open the project and go to **Settings → Environment Variables**. Add a variable named `ADMIN_PASSWORD` with a password of your choice, save, then **Redeploy**. Locally (`npm run dev`) the password is `localadmin`.

Admin edits live in the database and sit on top of the calculated ratings, so they survive the weekly ratings refresh. Ten wrong passwords lock the admin page for 15 minutes.

## Run it on your computer

```powershell
npm run fetch     # pull 2024–2026 Cardinals affiliate players (a few minutes)
npm run rate      # build ratings -> data/battle-players.json + data/ratings.csv
npm run dev       # http://localhost:3000, with a built-in test database
```

To play both sides locally, open the site in a normal window and a private/incognito window.

The repo ships with **fictional sample players** until you run `fetch` and `rate`.

## Deploy (GitHub → Vercel → database)

1. **GitHub:** create a new repo (e.g. `prospect-battle`) and upload everything in this folder.
2. **Vercel:** go to vercel.com/new, import the repo, keep the defaults, and click **Deploy**. The site loads, but battles won't work until step 3.
3. **Database (free):** in the Vercel project, open the **Storage** tab → **Create Database** → **Upstash for Redis** → choose the **Free** plan → **Create**. Then **Connect** it to this project.
4. **Redeploy:** go to **Deployments** → **⋯** on the latest one → **Redeploy**. This picks up the database connection.

That's it. Rooms and the leaderboard now work for everyone.

### Free-tier limits

- **Upstash free:** 500K database commands/month. One battle uses about 240 (measured), so roughly 2,000 battles a month. Idle tabs slow down and then stop checking on their own.
- **Vercel Hobby:** free for non-commercial projects.

### Weekly ratings refresh

`.github/workflows/refresh-data.yml` re-fetches and re-rates every Monday from April to September. You can also run it by hand from the **Actions** tab. Allow it to push under **Settings → Actions → General → Workflow permissions → Read and write**.

## Files

| Path | What it is |
|---|---|
| `public/` | The website: `index.html`, `styles.css`, `js/app.js` |
| `api/room.js` | Create / join / view / pick / rematch |
| `api/leaderboard.js` | Records and recent battles |
| `api/admin.js` + `public/admin.html` | Your admin page |
| `lib/game.js` | Draft rules, rosters, auto-pick, leaderboard updates |
| `lib/sim.js` | The game simulation |
| `lib/store.js` | Database: Upstash on Vercel, in-memory locally |
| `scripts/fetch-players.mjs` | MLB Stats API pull |
| `scripts/rate-players.mjs` | Ratings formula |
| `scripts/config.mjs` | Seasons, age cutoff, minimum PA/IP |
| `data/overrides.json` | Your Top-30 ranks, rating overrides, add/remove players |

## Notes

- Fan-made and non-commercial. Don't use MLB or Cardinals logos. The MLB Stats API allows personal, non-commercial use.
- Manager names aren't accounts: anyone can type any name. Battles where both managers use the same name aren't counted.
