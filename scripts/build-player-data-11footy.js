#!/usr/bin/env node

// Build the compact site dataset from 11footy match appearances.
// Expected files in src/main/resources/data-import:
// match_players.csv, matches.csv, teams.csv, players1.csv (players.csv is also accepted).

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.resolve(__dirname, '..');
const IMPORT_DIR = path.join(ROOT, 'src/main/resources/data-import');
const OUTPUT_FILE = path.join(ROOT, 'src/main/resources/static/data/players.json');
const FIRST_DATE = '2001-01-01';
const LEAGUES = new Set(['PL', 'LL', 'BL', 'SA', 'L1']);

const TARGET_CLUBS = new Map([
  ['Arsenal', 'Arsenal'], ['Chelsea', 'Chelsea'], ['Liverpool', 'Liverpool'],
  ['Manchester City', 'Manchester City'], ['Manchester United', 'Manchester United'],
  ['Real Madrid', 'Real Madrid'], ['Barcelona', 'Barcelona'],
  ['Atlético Madrid', 'Atletico Madrid'], ['Atletico Madrid', 'Atletico Madrid'],
  ['Sevilla', 'Sevilla'], ['Valencia', 'Valencia'],
  ['AC Milan', 'AC Milan'], ['Internazionale', 'Inter'], ['Inter', 'Inter'],
  ['Juventus', 'Juventus'], ['Napoli', 'Napoli'], ['AS Roma', 'AS Roma'],
  ['Lazio', 'Lazio'], ['Bayern Munich', 'Bayern Munich'],
  ['Borussia Dortmund', 'Borussia Dortmund'], ['Bayer Leverkusen', 'Bayer Leverkusen'],
  ['RB Leipzig', 'RB Leipzig'], ['VfB Stuttgart', 'Stuttgart'],
  ['Paris Saint-Germain', 'PSG'], ['Marseille', 'Marseille'], ['Lyon', 'Lyon'],
  ['AS Monaco', 'Monaco'], ['Lille', 'Lille'],
]);

function parseCsvRow(line) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { value += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { values.push(value); value = ''; }
    else value += char;
  }
  values.push(value.replace(/\r$/, ''));
  return values;
}

async function readCsv(file, onRow) {
  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  let headers;
  for await (let line of lines) {
    if (!headers) { headers = parseCsvRow(line.replace(/^\uFEFF/, '')); continue; }
    if (!line) continue;
    const cells = parseCsvRow(line);
    const row = Object.create(null);
    headers.forEach((header, index) => { row[header] = cells[index] || ''; });
    onRow(row);
  }
}

async function loadCsv(file) {
  const rows = [];
  await readCsv(file, row => rows.push(row));
  return rows;
}

function normalizeName(value) {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function nationCode(value) {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function requiredFile(name) {
  const file = path.join(IMPORT_DIR, name);
  if (!fs.existsSync(file)) throw new Error(`Missing ${name} in src/main/resources/data-import.`);
  return file;
}

async function main() {
  const matchPlayersFile = requiredFile('match_players.csv');
  const matchesFile = requiredFile('matches.csv');
  const teamsFile = requiredFile('teams.csv');
  const playersFile = fs.existsSync(path.join(IMPORT_DIR, 'players1.csv'))
    ? path.join(IMPORT_DIR, 'players1.csv') : requiredFile('players.csv');

  const [teams, players, transfermarktPlayers] = await Promise.all([
    loadCsv(teamsFile), loadCsv(playersFile), loadCsv(requiredFile('players.csv')),
  ]);
  const sourcePlayerNames = new Map(players.map(player => [player.player_id, player.name]));
  const teamById = new Map();
  const targetTeamById = new Map();
  const nationalTeamById = new Map();
  for (const team of teams) {
    teamById.set(team.team_id, team);
    const targetName = team.kind === 'club' ? TARGET_CLUBS.get(team.name) : null;
    if (targetName) targetTeamById.set(team.team_id, targetName);
    if (team.kind === 'nation') nationalTeamById.set(team.team_id, team.country || team.name);
  }

  // Nationality is not part of the 11footy players table. Enrich by normalized name
  // from the Transfermarkt player profile CSV already present in this workspace.
  const nationalityByName = new Map();
  for (const player of transfermarktPlayers) {
    const key = normalizeName(player.name);
    if (key && player.country_of_citizenship && !nationalityByName.has(key)) {
      nationalityByName.set(key, player.country_of_citizenship.trim());
    }
  }

  const matchIds = new Set();
  const nationalTeamsByMatch = new Map();
  let firstMatchDate = null;
  let lastMatchDate = null;
  await readCsv(matchesFile, match => {
    if (LEAGUES.has(match.competition_code) && match.local_date >= FIRST_DATE && match.status === 'played') {
      matchIds.add(match.match_id);
      if (!firstMatchDate || match.local_date < firstMatchDate) firstMatchDate = match.local_date;
      if (!lastMatchDate || match.local_date > lastMatchDate) lastMatchDate = match.local_date;
    }
    const homeNation = nationalTeamById.get(match.home_team_id);
    const awayNation = nationalTeamById.get(match.away_team_id);
    if (homeNation || awayNation) {
      nationalTeamsByMatch.set(match.match_id, new Map([
        ...(homeNation ? [[match.home_team_id, homeNation]] : []),
        ...(awayNation ? [[match.away_team_id, awayNation]] : []),
      ]));
    }
  });

  const playerClubs = new Map();
  const internationalCountryByPlayer = new Map();
  let appearanceCount = 0;
  await readCsv(matchPlayersFile, appearance => {
    if (Number(appearance.minutes_played) <= 0) return;
    const internationalCountry = nationalTeamsByMatch.get(appearance.match_id)?.get(appearance.team_id);
    if (internationalCountry) internationalCountryByPlayer.set(appearance.player_id, internationalCountry);
    if (!matchIds.has(appearance.match_id)) return;
    const clubName = targetTeamById.get(appearance.team_id);
    const playerName = sourcePlayerNames.get(appearance.player_id);
    if (!clubName || !playerName) return;
    appearanceCount += 1;
    if (!playerClubs.has(appearance.player_id)) {
      playerClubs.set(appearance.player_id, { name: playerName, clubs: new Set() });
    }
    playerClubs.get(appearance.player_id).clubs.add(clubName);
  });

  const outputPlayers = [];
  const nations = new Map();
  for (const [playerId, player] of playerClubs) {
    const country = nationalityByName.get(normalizeName(player.name))
      || internationalCountryByPlayer.get(playerId) || '';
    const nation = nationCode(country);
    if (country && nation) nations.set(nation, country);
    outputPlayers.push({ name: player.name, nation, clubs: [...player.clubs].sort() });
  }
  outputPlayers.sort((a, b) => a.name.localeCompare(b.name));

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify({
    source: '11footy match appearances; credit: 11footy (CC BY-NC 4.0)',
    coverage: { from: firstMatchDate, to: lastMatchDate, filteredFrom: FIRST_DATE },
    players: outputPlayers,
    nations: [...nations].map(([code, label]) => ({ code, label })).sort((a, b) => a.label.localeCompare(b.label)),
  }));
  console.log(`Top-five league match dates: ${firstMatchDate || 'unknown'} to ${lastMatchDate || 'unknown'}`);
  console.log(`Read ${appearanceCount} appearances; wrote ${outputPlayers.length} players to ${OUTPUT_FILE}`);
  console.log(`Matched ${targetTeamById.size} configured clubs in teams.csv.`);
  console.log(`Mapped nationality for ${outputPlayers.filter(player => player.nation).length} players.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
