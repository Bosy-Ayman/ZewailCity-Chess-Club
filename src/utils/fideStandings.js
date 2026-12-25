// The tie-break names and codes the page shows, matching the codes the server computes
// (server/fide/tiebreaks.js). Kept in one place so the standings header, the CSV export
// and the organiser's picker cannot drift apart.

export const TIEBREAK_LABELS = {
  DE: 'Direct Encounter',
  BH: 'Buchholz',
  'BH-C1': 'Buchholz Cut-1',
  'BH-C2': 'Buchholz Cut-2',
  'BH-M1': 'Buchholz Median-1',
  'BH-M2': 'Buchholz Median-2',
  FB: 'Fore Buchholz',
  AOB: "Average of Opponents' Buchholz",
  SB: 'Sonneborn-Berger',
  'SB-C1': 'Sonneborn-Berger Cut-1',
  PS: 'Progressive Score',
  'PS-C1': 'Progressive Score Cut-1',
  KS: 'Koya System',
  WIN: 'Number of Wins',
  WON: 'Number of Games Won',
  BPG: 'Number of Games Played with Black',
  BWG: 'Number of Games Won with Black',
  STD: 'Standard Points',
  REP: 'Rounds one Elected to Play',
  TPN: 'Tournament Pairing Number',
  RTNG: 'Rating',
  ARO: 'Average Rating of Opponents',
  'ARO-C1': 'Average Rating of Opponents Cut-1',
  TPR: 'Tournament Performance Rating',
  PTP: 'Perfect Tournament Performance',
  APRO: 'Average Tournament Performance Rating of Opponents',
  APPO: 'Average Perfect Tournament Performance of Opponents',
};

// Short forms for the standings header, where space is tight.
export const TIEBREAK_SHORT = {
  DE: 'DE',
  BH: 'BH',
  'BH-C1': 'BH-1',
  'BH-C2': 'BH-2',
  'BH-M1': 'BH-M1',
  'BH-M2': 'BH-M2',
  FB: 'FB',
  AOB: 'AOB',
  SB: 'SB',
  'SB-C1': 'SB-1',
  PS: 'PS',
  'PS-C1': 'PS-1',
  KS: 'KS',
  WIN: 'WIN',
  WON: 'WON',
  BPG: 'BPG',
  BWG: 'BWG',
  STD: 'STD',
  REP: 'REP',
  TPN: 'TPN',
  RTNG: 'RTG',
  ARO: 'ARO',
  'ARO-C1': 'ARO-1',
  TPR: 'TPR',
  PTP: 'PTP',
  APRO: 'APRO',
  APPO: 'APPO',
};

// What the organiser can pick, in the order the regulations list them.
export const TIEBREAK_CHOICES = [
  ['DE', 'Direct Encounter'],
  ['BH-C1', 'Buchholz Cut-1'],
  ['BH', 'Buchholz'],
  ['BH-C2', 'Buchholz Cut-2'],
  ['BH-M1', 'Buchholz Median-1'],
  ['SB', 'Sonneborn-Berger'],
  ['PS', 'Progressive Score'],
  ['WIN', 'Number of Wins'],
  ['WON', 'Number of Games Won'],
  ['STD', 'Standard Points'],
  ['BPG', 'Games played with Black'],
  ['BWG', 'Games won with Black'],
  ['FB', 'Fore Buchholz'],
  ['AOB', "Average of Opponents' Buchholz"],
  ['REP', 'Rounds one Elected to Play'],
  ['KS', 'Koya System'],
  ['TPN', 'Tournament Pairing Number'],
];

// The performance and rating tie-breaks only exist while every player is rated, so they
// are offered separately and the server skips them with a warning when someone is not.
export const TIEBREAK_CHOICES_RATED = [
  ['ARO', 'Average Rating of Opponents'],
  ['TPR', 'Tournament Performance Rating'],
  ['PTP', 'Perfect Tournament Performance'],
];

const DEFAULT_ORDER = ['DE', 'BH-C1', 'SB'];

export const tieBreakOrderOf = (tournament) => {
  const order = Array.isArray(tournament?.tieBreakOrder) ? tournament.tieBreakOrder : [];
  const cleaned = order
    .map((code) => String(code || '').trim().toUpperCase())
    .filter((code, index, all) => code && all.indexOf(code) === index);
  return cleaned.length ? cleaned : DEFAULT_ORDER;
};

// The value to print in a tie-break column. Direct Encounter is a ranking, not a number,
// so it shows a dash; a team row carries its values under different names.
export const tieBreakCellValue = (row, code) => {
  if (!row) return '—';
  if (row.tiebreaks && row.tiebreaks[code] != null) {
    return code === 'DE' ? '—' : row.tiebreaks[code];
  }
  const fallbacks = {
    BH: row.buchholz,
    'BH-C1': row.buchholzCut1,
    'BH-C2': row.buchholzCut2,
    SB: row.sonnebornBerger,
    DE: row.directEncounter,
    WIN: row.wins,
    TPN: row.pairingNumber,
  };
  if (code === 'DE') return '—';
  const value = fallbacks[code];
  return value == null ? '—' : value;
};

// Merge the server's standings into the rows the page already builds. The server owns the
// score, the tie-break values and the order; the page keeps the per-round grid it drew.
export const applyServerStandings = (localRows, serverStandings) => {
  if (!Array.isArray(localRows) || !localRows.length) return localRows;
  if (!serverStandings || !Array.isArray(serverStandings.rows) || !serverStandings.rows.length) {
    return localRows;
  }
  const key = (name) => String(name || '').trim().toLowerCase();
  const serverByName = new Map(serverStandings.rows.map((row) => [key(row.name), row]));
  const merged = localRows.map((row) => {
    const server = serverByName.get(key(row.name));
    if (!server) return row;
    return {
      ...row,
      points: server.points,
      tiebreaks: server.tiebreaks,
      buchholz: server.tiebreaks?.BH,
      buchholzCut1: server.tiebreaks?.['BH-C1'],
      sonnebornBerger: server.tiebreaks?.SB,
      place: server.place,
      tied: server.tied,
      tpn: server.tpn,
    };
  });
  // The server also knows about players the page's local build may have dropped (a name
  // that only appears in a match row); they join the table rather than vanish.
  const localNames = new Set(localRows.map((row) => key(row.name)));
  serverStandings.rows.forEach((server) => {
    if (localNames.has(key(server.name))) return;
    merged.push({
      name: server.name,
      rating: server.rating,
      points: server.points,
      wins: 0,
      draws: 0,
      losses: 0,
      played: 0,
      byes: 0,
      roundResults: {},
      tiebreaks: server.tiebreaks,
      place: server.place,
      tied: server.tied,
      tpn: server.tpn,
    });
  });
  return merged.sort((a, b) => {
    const placeA = a.place != null ? a.place : Number.MAX_SAFE_INTEGER;
    const placeB = b.place != null ? b.place : Number.MAX_SAFE_INTEGER;
    return placeA - placeB;
  });
};
