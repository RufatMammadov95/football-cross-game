# Rebuild the player list from match appearances

The current `players.json` was built from transfer records. Transfer rows are incomplete as a record of who actually played for a club. The appearance-based build uses player-club links from league matches instead.

## Get the source files

Download the dataset ZIP linked from [dcaribou/transfermarkt-datasets](https://github.com/dcaribou/transfermarkt-datasets). Extract `appearances.csv.gz` (or `appearances.csv`), `players.csv`, and `clubs.csv` into `src/main/resources/data-import/`, replacing the existing `players.csv` and `clubs.csv` so all IDs come from the same snapshot.

The dataset project's README currently says updates are paused and its files are current to 6 July 2026. Check the actual date coverage printed by the builder before relying on it as a complete 1995–present history.

## Generate the compact website data

From the repository root, run:

```sh
node scripts/build-player-data.js
```

The builder keeps appearances dated from 1 January 1995 onward in the five domestic league competitions (`GB1`, `ES1`, `IT1`, `L1`, `FR1`), resolves players and clubs by ID, and writes `src/main/resources/static/data/players.json`. It prints the actual earliest/latest dates found and records them in the output. The `appearances.csv` currently in this workspace begins at **2012-08-10**, so this source does not cover 1995–2012 even though the builder can include those years when they are present in a source file.

The website also merges `src/main/resources/static/data/player-corrections.json` over the generated list. Keep verified corrections there so rebuilding the main data does not erase them.
