# PictoPhrase — Guess the Phrase from Pictures

A minigame website where players guess phrases and idioms from photo clues listed in a local `.csv` or `.txt` file. Photos are free Creative Commons images found through [Openverse](https://openverse.org).

## Quick Start

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000) in your browser.

> No third-party npm packages are required — everything runs on built-in Node.js modules and vanilla HTML/CSS/JS.

On startup the server downloads every photo the deck needs into `photo-cache/`, so players get them instantly (and the game keeps working if the internet is slow).

## Phrase File Formats

### Option 1: `phrases.csv` (Default)
Loaded automatically on startup.

```csv
phrase,pictures,hint,category,difficulty,words
Brainstorm,photo:brain model|photo:thunderstorm lightning,Think together to generate lots of new ideas,Compound,Easy,brain|storm
By heart,photo:love heart#4,Memorized completely word for word,Idiom,Easy,heart
```

- **pictures** — one entry per clue, separated with `|`:
  - `photo:<search words>` finds a stock photo. Add `#2`, `#3`… to use a later search result if the first doesn't fit.
  - A direct image URL (`https://…/picture.jpg`) or a file you put in the project folder.
  - A Getty Images link or ID (`getty:120099975`).
- **words** (optional) — what each picture shows, revealed by the in-game "What is it?" button.
- **difficulty** — `Easy` / `Medium` / `Hard`; controls how many starter letters are given.

To change a photo: edit its search words, then delete its entry from `stock-cache.json` (or delete `stock-cache.json` and `photo-cache/` to refresh everything) and restart.

### Option 2: `.txt` File (`phrases.sample.txt`)
Drag and drop a `.txt` or `.csv` file onto the page to play it. TXT files are pipe- or tab-delimited, with `;` between pictures:

```txt
# phrase | pic1; pic2 | hint | category | difficulty | words
Break the ice | photo:broken plate; photo:ice cubes | Start a friendly conversation | Idiom | Easy | break; ice
```

## Running Tests

```bash
npm test
```

## Deploying to GitHub Pages

GitHub Pages only serves static files, so the site is built into `dist/` without the Node server:

```bash
npm run build
```

The build downloads any missing photos, resolves Getty embeds, and copies only what the deck uses. In static mode the page reads `stock-cache.json` and `getty-cache.json` instead of calling the server.

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds, and publishes `dist/`. One-time setup: in the repository's **Settings → Pages**, set **Source** to **GitHub Actions**.

After adding phrases, run `npm run build` locally (or just `npm start`) and commit the new files in `photo-cache/` along with `stock-cache.json`, so the published site uses the same photos you checked.
