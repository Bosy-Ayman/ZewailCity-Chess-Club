// Hall of Fame helpers: one card per person, wins merged, boys/open podium
// computed from the cards. Pure functions, no database access.
//
// A winner card may carry `achievements`: [{ eventKey, label, place, category }]
//   place    1, 2 or 3
//   category 'open' | 'team' | 'puzzle' | 'interuni' | 'girls'
// `aliases` lists other spellings of the same person (for example the member
// account name). Cards without achievements are untouched and keep their
// hand-typed desc and trophies.
'use strict';

const MEDALS = { 1: '🥇', 2: '🥈', 3: '🥉' };
const tournamentCategory = (type, title) => {
  const event = `${type || ''} ${title || ''}`;
  if (/\b(inter[ -]?uni(?:versity)?|aast|nile university)\b/i.test(event)) return 'interuni';
  if (/\b(girls|women|female)\b/i.test(event)) return 'girls';
  return /\b(team|teams|squad|squads)\b/i.test(event) ? 'team' : 'open';
};
const PODIUM_CATEGORIES = new Set(['open', 'team']);

// Lower case, student id removed, spaces collapsed, known spelling variants of
// "Elkodariy" folded together. Exact match only, never substring.
const personKey = (name) => String(name || '')
  .toLowerCase()
  .replace(/\b\d{6,}\b/g, '')
  .replace(/elkodairy|elkhodairy|elkodariy/g, 'elkodariy')
  .replace(/\s+/g, ' ')
  .trim();

const cardKeys = (card) => [card && card.name, ...((card && card.aliases) || [])]
  .map(personKey)
  .filter(Boolean);

const findCardForName = (cards, name) => {
  const key = personKey(name);
  if (!key) return null;
  return (cards || []).find((card) => !card.supersededBy && cardKeys(card).includes(key)) || null;
};

const tally = (achievements) => {
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const a of achievements || []) {
    if (counts[a.place] !== undefined) counts[a.place] += 1;
  }
  return { gold: counts[1], silver: counts[2], bronze: counts[3] };
};

const trophiesText = (achievements) => {
  const t = tally(achievements);
  return `${t.gold}x 🥇 • ${t.silver}x 🥈 • ${t.bronze}x 🥉`;
};

const descText = (achievements) => [1, 2, 3]
  .flatMap((place) => (achievements || []).filter((a) => a.place === place).map((a) => `${MEDALS[place]} ${a.label}`))
  .join(' • ');

const addAchievement = (achievements, achievement) => {
  const list = Array.isArray(achievements) ? achievements : [];
  const i = list.findIndex((a) => a.eventKey === achievement.eventKey);
  if (i === -1) return [...list, achievement];
  const next = [...list];
  next[i] = { ...next[i], ...achievement };
  return next;
};

// Podium points, the same weights the player cards use: gold 3, silver 2,
// bronze 1.
const PODIUM_POINTS = { 1: 3, 2: 2, 3: 1 };
const podiumScore = (counts) => counts.gold * PODIUM_POINTS[1] + counts.silver * PODIUM_POINTS[2] + counts.bronze * PODIUM_POINTS[3];

// Boys / open podium: ranked by points (gold 3, silver 2, bronze 1). Equal
// point totals share a place; the podium is the first three distinct totals.
const computeBoysPodium = (cards) => {
  const rows = (cards || [])
    .filter((card) => card.kind === 'winner' && !card.supersededBy && Array.isArray(card.achievements) && card.achievements.length > 0)
    .map((card) => {
      const counted = card.achievements.filter((a) => PODIUM_CATEGORIES.has(a.category));
      const counts = tally(counted);
      return { card, ...counts, score: podiumScore(counts) };
    })
    .filter((row) => row.gold + row.silver + row.bronze > 0)
    .sort((a, b) => b.score - a.score || b.gold - a.gold || b.silver - a.silver);
  if (rows.length === 0) return null;
  const groups = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last[0].score === row.score) last.push(row);
    else groups.push([row]);
  }
  const slot = (group, place) => {
    if (!group) return undefined;
    const names = group.map((r) => r.card.name);
    const first = group[0];
    const tied = group.length > 1;
    const labels = { gold: 'Grand Champion', silver: tied ? 'Tied 2nd Place' : '2nd Place', bronze: tied ? 'Tied 3rd Place' : '3rd Place' };
    return {
      kind: 'podium',
      stableId: `podium-boys-${place}`,
      podium: 'boys',
      place,
      name: names.join(tied ? ' & ' : ''),
      firstName: first.card.name,
      score: first.score,
      stats: `${first.score} pts | ${first.gold} 🥇 | ${first.silver} 🥈 | ${first.bronze} 🥉${tied ? ' (Each)' : ''}`,
      badge: labels[place],
      avatar: first.card.image || '/Icons/unknown.png',
      tied: tied ? group.map((r) => ({ name: r.card.name, avatar: r.card.image || '/Icons/unknown.png', badge: `${r.score} pts | ${r.gold} 🥇 | ${r.silver} 🥈 | ${r.bronze} 🥉` })) : [],
      computed: true
    };
  };
  return { gold: slot(groups[0], 'gold'), silver: slot(groups[1], 'silver'), bronze: slot(groups[2], 'bronze') };
};

// Compare the complete prior list before updating so two events cannot silently
// overwrite one another. Retry a conflicting write against the latest card.
const recordAchievement = async (Model, person, achievement) => {
  for (let retries = 0; person && !person.supersededBy && retries < 4; retries += 1) {
    const previous = person.achievements || [];
    if (previous.some((a) => a.eventKey === achievement.eventKey && a.place === achievement.place && a.label === achievement.label && a.category === achievement.category)) return person;
    const achievements = addAchievement(previous, achievement);
    const legacyDesc = person.legacyDesc || (!previous.length ? person.desc : '') || '';
    const legacyTrophies = person.legacyTrophies || (!previous.length ? person.trophies : '') || '';
    const saved = await Model.findOneAndUpdate(
      { _id: person._id, updatedAt: person.updatedAt || { $exists: false }, supersededBy: { $exists: false } },
      { $set: {
        achievements, legacyDesc, legacyTrophies,
        desc: [descText(achievements), legacyDesc].filter(Boolean).join(' • '),
        trophies: [trophiesText(achievements), legacyTrophies].filter(Boolean).join(' • ')
      } },
      { new: true }
    ).lean();
    if (saved) return saved;
    person = await Model.findById(person._id).lean();
  }
  return null;
};

module.exports = { tournamentCategory, recordAchievement, personKey, findCardForName, tally, trophiesText, descText, addAchievement, computeBoysPodium, podiumScore, PODIUM_CATEGORIES };
