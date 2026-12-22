// Estimated division for a CCL team.
//
// Chess.com orders a season's divisions by team strength, so a team's division can be guessed by
// looking at where its top-four average would have sat in a past season's ordered list. The list
// below is the one Bosy pasted from Chess.com's Fall 2026 CCL playoffs: division number, the
// team's rating, and the team that held it. It is a reference for an estimate, never a promise -
// the real division depends on who else registers and on Chess.com's own seeding.

const CCL_DIVISION_REFERENCE = {
  season: 'Fall 2026',
  stage: 'playoffs',
  source: 'Chess.com Fall 2026 Collegiate Chess League playoff divisions, strongest first',
  teams: [
    { division: 1, rating: 3071, team: 'University of Missouri - Mizzou' },
    { division: 2, rating: 2877, team: 'Saint Louis University (B)' },
    { division: 3, rating: 2614, team: 'Kharkiv National University of Radio Electronics' },
    { division: 4, rating: 2492, team: 'American University of Armenia' },
    { division: 5, rating: 2435, team: 'Jadavpur University (B)' },
    { division: 6, rating: 2279, team: 'Far Eastern University (C)' },
    { division: 7, rating: 2191, team: 'University of Southampton' },
    { division: 8, rating: 2191, team: 'COEP Technological University' },
    { division: 9, rating: 2127, team: 'Far Eastern University (D)' },
    { division: 10, rating: 2083, team: 'University of Economics Prague (B)' },
    { division: 11, rating: 1999, team: 'Khulna University of Engineering And Technology' },
    { division: 12, rating: 1882, team: 'Far Eastern University (E)' },
    { division: 13, rating: 1843, team: 'Nnamdi Azikiwe University (B)' },
    { division: 14, rating: 1764, team: 'Bilkent University (C)' },
    { division: 15, rating: 1715, team: "Saint John's University" },
    { division: 16, rating: 1681, team: 'Zewail City of Science and Technology' },
    { division: 17, rating: 1583, team: 'Madras Medical College' },
    { division: 18, rating: 1516, team: 'Oklahoma State University' },
    { division: 19, rating: 1442, team: 'Vellore Institute of Technology (H)' },
    { division: 20, rating: 1328, team: 'John Brown University' },
    { division: 21, rating: 1306, team: 'University of Ottawa (B)' },
    { division: 22, rating: 1150, team: 'Sri Dev Suman Uttarakhand Vishwavidyalaya' },
    { division: 23, rating: 1133, team: 'University of British Columbia (D)' },
    { division: 24, rating: 979, team: 'Bilkent University (E)' },
    { division: 25, rating: 845, team: 'Ohio University, Athens' },
    { division: 26, rating: 694, team: 'Haldia Institute of Technology (D)' },
    { division: 27, rating: 464, team: 'University of Rajasthan' }
  ]
};

// The estimate is the division whose team was closest in rating to this team's average. A tie
// goes to the stronger side, because a higher rating never lands you in a lower division.
// The table a season is estimated against: the one on the season record when it has one, so a
// later season is measured against the season before it rather than against Fall 2026 forever.
const tableFor = (reference) => {
  const teams = Array.isArray(reference?.teams) ? reference.teams.filter((entry) => entry && Number.isFinite(Number(entry.rating))) : [];
  return teams.length ? teams : CCL_DIVISION_REFERENCE.teams;
};

const estimateDivision = (average, reference) => {
  const value = Number(average);
  if (!Number.isFinite(value) || value <= 0) return null;
  let best = null;
  tableFor(reference).forEach((entry) => {
    const gap = Math.abs(entry.rating - value);
    if (!best || gap < best.gap || (gap === best.gap && entry.division < best.division)) {
      best = { ...entry, gap };
    }
  });
  if (!best) return null;
  return {
    division: best.division,
    referenceRating: best.rating,
    referenceTeam: best.team,
    gap: best.gap,
    referenceSeason: reference?.season || CCL_DIVISION_REFERENCE.season
  };
};

// The estimate from a season's own cap list: the first row is the Open division, then each
// division's ceiling, strongest first. A team belongs in the weakest division whose ceiling still
// admits its average; above the top ceiling it is the Open division. The number of rows is whatever
// that season published, so nothing here counts on a particular length.
const estimateDivisionFromCaps = (average, caps, seasonName = '') => {
  const value = Number(average);
  if (!Number.isFinite(value) || value <= 0) return null;
  const rows = (Array.isArray(caps) ? caps : []).filter((row) => row && (row.cap === null || row.cap === undefined || Number.isFinite(Number(row.cap))));
  if (!rows.length) return null;
  let chosen = null;
  rows.forEach((row, index) => {
    const cap = row.cap === null || row.cap === undefined ? null : Number(row.cap);
    if (cap === null) return;
    if (cap >= value && (!chosen || cap < chosen.cap)) {
      chosen = { cap, division: index + 1, label: row.label || '' };
    }
  });
  if (!chosen) {
    // Above every ceiling: the Open division, the first row.
    return { division: 1, referenceRating: null, referenceTeam: '', gap: null, referenceSeason: seasonName, fromCaps: true };
  }
  return {
    division: chosen.division,
    referenceRating: chosen.cap,
    referenceTeam: '',
    gap: chosen.cap - value,
    referenceSeason: seasonName,
    fromCaps: true
  };
};

// The wording the page shows next to an estimate. Kept here so the server and the page agree.
const DIVISION_ESTIMATE_NOTE = `Estimate from the ${CCL_DIVISION_REFERENCE.season} CCL ${CCL_DIVISION_REFERENCE.stage}: a team averaging this much sat in that division. The real division depends on who registers this season.`;

module.exports = { CCL_DIVISION_REFERENCE, DIVISION_ESTIMATE_NOTE, estimateDivision, estimateDivisionFromCaps, tableFor };
