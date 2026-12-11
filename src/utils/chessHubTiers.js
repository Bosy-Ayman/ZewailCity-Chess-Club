// Season tiers.
//
// A tier is a band of season points. The bands are fixed numbers, so the same score
// always means the same tier and nobody's tier moves because somebody else played.
// Points are the standings Chess.com published for each arena, added up by
// buildSeasonStandings; a tier therefore claims nothing the stored results do not
// already show. Chess pieces rather than invented rank names: the club already speaks
// in them, and they read as one scale rather than six unrelated badges.

export const TIERS = [
  { id: "pawn", name: "Pawn", glyph: "\u265F", min: 0, next: 20 },
  { id: "knight", name: "Knight", glyph: "\u265E", min: 20, next: 50 },
  { id: "bishop", name: "Bishop", glyph: "\u265D", min: 50, next: 80 },
  { id: "rook", name: "Rook", glyph: "\u265C", min: 80, next: 110 },
  { id: "queen", name: "Queen", glyph: "\u265B", min: 110, next: 150 },
  { id: "king", name: "King", glyph: "\u265A", min: 150, next: null }
];

const pointsOf = (value) => {
  const points = Number(value);
  return Number.isFinite(points) && points > 0 ? points : 0;
};

// The tier a score sits in. A missing or unpublished score is the bottom tier, never
// an error, because a player with no points has still played.
export const tierForPoints = (points) => {
  const score = pointsOf(points);
  let current = TIERS[0];
  for (const tier of TIERS) {
    if (score >= tier.min) current = tier;
  }
  return current;
};

// How far through the current band a score is, and what it takes to reach the next
// one. The top band has no next tier, so it reports atTop instead of a made-up goal.
export const tierProgress = (points) => {
  const score = pointsOf(points);
  const tier = tierForPoints(score);
  if (tier.next === null) {
    return { tier, next: null, toNext: 0, percent: 100, atTop: true };
  }
  const span = tier.next - tier.min;
  const done = Math.max(0, Math.min(span, score - tier.min));
  return {
    tier,
    next: TIERS[TIERS.indexOf(tier) + 1] || null,
    toNext: Math.max(0, tier.next - score),
    percent: span > 0 ? Math.round((done / span) * 100) : 0,
    atTop: false
  };
};

// The tier table as one sentence, for the legend under the season table.
export const tierBandsLabel = () =>
  TIERS.map((tier) => `${tier.name} ${tier.min}+`).join(" \u00B7 ");
