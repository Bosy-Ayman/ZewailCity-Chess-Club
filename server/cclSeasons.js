// Collegiate Chess League seasons.
//
// Until now the season lived in three constants: the name every query filters by, the deadline
// the page prints, and the artwork and dates written into the page itself. That is fine for one
// season and wrong for the next one, because a new season would mean editing code and wiping the
// teams and requests that belong to the old one.
//
// A season record is the one place a season's facts live: its name (the same string the requests
// and teams already carry), its dates, its pictures, the division table its teams are estimated
// against, and - once it is over - its result. The requests and teams do not change shape at all:
// they are already keyed by `season`, so an old season keeps its players and teams by simply
// staying in the collection while a new season starts empty beside it.
//
// Everything here is idempotent: seeding runs at most once per season name, and asking for the
// current season never writes.

const mongoose = require('mongoose');

// The season the app falls back to before a record exists, and the deadline that goes with it.
// Both live in cclTeams.js, which is where every query's default comes from; re-exported here so
// this module is the one place the rest of the server asks about seasons.
const { CCL_SEASON, CCL_DEADLINE } = require('./cclTeams');

// A picture on a season: either a file that ships with the site (path) or one uploaded from the
// admin panel (data). Both end up as one url in the public payload, so the page does not care.
const CclImageSchema = new mongoose.Schema({
  path: { type: String, default: '' },
  data: { type: Buffer, default: null },
  contentType: { type: String, default: '' },
  // A short hash of the picture itself: the url carries it, so a new picture is a new url.
  version: { type: String, default: '' },
  alt: { type: String, default: '' }
}, { _id: false });

// A team inside a season. It is the club's record of what that team played, and it points at the
// registration team on the board when there is one: the squad of a live season comes from the
// players assigned to that team, while an old season's squad is the list of names the league
// published. Both are entries - a name, a rating, and the member it belongs to when it has one.
const CclSeasonTeamSchema = new mongoose.Schema({
  // Stable within the season: the registration team label (A, B, C, D) or the league's own code
  // for a season that had no board behind it, such as Fall 2026's ZCST.
  key: { type: String, default: '' },
  name: { type: String, default: '' },
  // The registration team this record is about, when the season had a board. Empty for an old
  // season, whose team exists only as this record.
  boardLabel: { type: String, default: '' },
  placement: { type: String, default: '' },
  division: { type: Number, default: null },
  captain: { type: String, default: '' },
  archiveUrl: { type: String, default: '' },
  squad: {
    type: [{
      name: { type: String, default: '' },
      rating: { type: Number, default: null },
      // The member the entry belongs to, when the club has said who it is.
      memberId: { type: String, default: '' },
      // This entry is the team's captain. The team's captain name is read from this flag, so a
      // captain who leaves the squad cannot be left pointing at nobody.
      captain: { type: Boolean, default: false }
    }],
    default: []
  },
  matches: {
    type: [{
      stage: { type: String, default: '' },
      round: { type: String, default: '' },
      date: { type: String, default: '' },
      opponent: { type: String, default: '' },
      score: { type: String, default: '' },
      result: { type: String, default: '' }
    }],
    default: []
  },
  result: {
    division: { type: Number, default: null },
    placement: { type: String, default: '' },
    won: { type: Boolean, default: false },
    summary: { type: String, default: '' }
  }
}, { _id: false });

const CclSeasonSchema = new mongoose.Schema({
  // The string the requests, teams and settings already carry: 'Spring 2027'.
  name: { type: String, required: true, unique: true, trim: true },
  // Exactly one season is current; the page and every write follow it.
  status: { type: String, enum: ['current', 'past'], default: 'past', index: true },
  // Dates as YYYY-MM-DD, the shape the page already prints. Empty means the page leaves it out.
  // The official Chess.com announcement for this season's registration. It lives on the season
  // because the next season has a different one.
  announcementUrl: { type: String, default: '' },
  deadline: { type: String, default: '' },
  startsOn: { type: String, default: '' },
  playoffsOn: { type: String, default: '' },
  endsOn: { type: String, default: '' },
  banner: { type: CclImageSchema, default: () => ({}) },
  prizes: { type: CclImageSchema, default: () => ({}) },
  schedule: { type: CclImageSchema, default: () => ({}) },
  // Only for a finished season: the picture that goes with its result on the past-seasons card.
  // Empty on a current season, and the card shows nothing when it is empty.
  resultPicture: { type: CclImageSchema, default: () => ({}) },
  // The season's division table: Chess.com's own cap list for that season, strongest first. The
  // first row is the Open division, which has no cap. The count is not fixed from season to season
  // (24, 25, 27 in recent ones), so nothing may assume a length.
  divisionCaps: {
    type: [{
      label: { type: String, default: '' },
      cap: { type: Number, default: null }
    }],
    default: []
  },
  // The season the table was copied from when this season was created, and whether it has been
  // changed since. A copy is an estimate for the coming season, never a published list.
  divisionCapsFrom: { type: String, default: '' },
  divisionCapsEdited: { type: Boolean, default: false },
  // The ordered division list this season's teams are estimated against - the season before it.
  divisionReference: {
    season: { type: String, default: '' },
    stage: { type: String, default: '' },
    source: { type: String, default: '' },
    teams: { type: [{ division: Number, rating: Number, team: String }], default: [] }
  },
  // The club's own record of the season, as the league archive lists it. The roster keeps the
  // name the league published; the page links it to a member only when the app has one.
  teamName: { type: String, default: '' },
  captain: { type: String, default: '' },
  archiveUrl: { type: String, default: '' },
  roster: {
    type: [{
      name: { type: String, default: '' },
      rating: { type: Number, default: null }
    }],
    default: []
  },
  // Kept for the record. The page does not replay the season match by match.
  matches: {
    type: [{
      stage: { type: String, default: '' },
      round: { type: String, default: '' },
      date: { type: String, default: '' },
      opponent: { type: String, default: '' },
      score: { type: String, default: '' },
      result: { type: String, default: '' }
    }],
    default: []
  },
  // Filled in when the season is over: where the club finished, and in one line what happened.
  result: {
    division: { type: Number, default: null },
    placement: { type: String, default: '' },
    won: { type: Boolean, default: false },
    summary: { type: String, default: '' }
  },
  // Every team that played this season. A season with one team keeps one entry, and the fields
  // above stay filled from it so a reader that predates teams sees exactly what it saw before.
  teams: { type: [CclSeasonTeamSchema], default: [] }
}, { timestamps: true });

const CclSeason = mongoose.models.CclSeason || mongoose.model('CclSeason', CclSeasonSchema, 'cclseasons');

// The image bytes never leave the database except on the route that serves one picture. Every
// read the page and the board go through excludes them, so a season with four uploaded pictures
// costs a page load nothing but four urls - which is what keeps the free plan's CPU out of it.
const CCL_IMAGE_BYTES = ['banner.data', 'prizes.data', 'schedule.data', 'resultPicture.data'];
const CCL_SEASON_READ_PROJECTION = CCL_IMAGE_BYTES.map((field) => `-${field}`).join(' ');

// The season the site is working on. A missing record is not an error: the constants above are
// still the answer until the seed has run, so a deploy that lands before the seed changes nothing.
const currentSeason = async () => {
  const found = await CclSeason.findOne({ status: 'current' }).select(CCL_SEASON_READ_PROJECTION).lean();
  return found || null;
};

// The name every request, team and setting is filtered by.
const currentSeasonName = async () => {
  const season = await currentSeason();
  return season?.name || CCL_SEASON;
};

// What the page shows about the season, from the record when there is one.
const seasonPayload = (season) => {
  if (!season) {
    return { name: CCL_SEASON, deadline: CCL_DEADLINE, startsOn: '', playoffsOn: '', endsOn: '', banner: null, prizes: null, schedule: null, resultPicture: null };
  }
  // A picture the season holds, served through the season's own immutable route. A season with no
  // picture answers null, and the page shows none - nothing falls back to a file that ships with
  // the site.
  // A picture the season holds, served through the season's own immutable route. Until the
  // one-time migration has stored a picture's bytes, the path it was seeded with is used, so the
  // page never loses a picture mid-migration.
  // The version is what says the season holds the picture: the bytes themselves are excluded from
  // every read, so testing for them here would always fail. A season whose picture has a version
  // is served from its own immutable route; one that only carries a seeded path uses the path
  // until the migration has stored its bytes.
  const url = (image, kind) => {
    if (!image) return null;
    if (image.version) return `/api/ccl/seasons/${encodeURIComponent(season.name)}/${kind}?v=${image.version}`;
    return image.path || null;
  };
  return {
    name: season.name,
    announcementUrl: season.announcementUrl || '',
    deadline: season.deadline || '',
    startsOn: season.startsOn || '',
    playoffsOn: season.playoffsOn || '',
    endsOn: season.endsOn || '',
    banner: url(season.banner, 'banner') ? { url: url(season.banner, 'banner'), alt: season.banner.alt || '' } : null,
    prizes: url(season.prizes, 'prizes') ? { url: url(season.prizes, 'prizes'), alt: season.prizes.alt || '' } : null,
    schedule: url(season.schedule, 'schedule') ? { url: url(season.schedule, 'schedule'), alt: season.schedule.alt || '' } : null,
    resultPicture: url(season.resultPicture, 'result')
      ? { url: url(season.resultPicture, 'result'), alt: season.resultPicture.alt || '' }
      : null,
    teamName: season.teamName || '',
    captain: season.captain || '',
    archiveUrl: season.archiveUrl || '',
    roster: (season.roster || []).map((entry) => ({ name: entry.name || '', rating: entry.rating ?? null }))
  };
};

// The two seasons the club has right now. Written once, then never again: an existing season of
// the same name is left exactly as the club has edited it.
const SEASON_SEED = [
  {
    name: CCL_SEASON,
    status: 'current',
    announcementUrl: 'https://www.chess.com/news/view/collegiate-chess-league-spring-2027-registration',
    deadline: CCL_DEADLINE,
    startsOn: '2027-02-13',
    playoffsOn: '2027-04-03',
    endsOn: '2027-04-24',
    banner: {
      path: '/Images/ccl-spring-2027.jpg',
      alt: 'Chess.com Collegiate Chess League Spring 2027, from 13 February until 24 April'
    },
    prizes: {
      path: '/Images/ccl-spring-2027-prizes.jpg',
      alt: "Chess.com's Spring 2027 prize table by division, with $25,000 in total prizes plus Diamond memberships."
    },
    schedule: {
      path: '/Images/ccl-spring-2027-schedule.jpg',
      alt: "Chess.com's Spring 2027 schedule: weeks 1 to 7 from 13 February to 27 March, then the playoffs from 3 April to the final on 24 April."
    }
  },
  {
    name: 'Fall 2026',
    status: 'past',
    deadline: '',
    startsOn: '',
    playoffsOn: '',
    endsOn: '',
    banner: {
      path: '/Images/ccl-fall-2026.jpg',
      alt: 'Chess.com Collegiate Chess League Fall 2026, from 26 September until 22 November'
    },
    resultPicture: {
      path: '/Images/ccl-fall-2026-winners.jpg',
      alt: "The club's Fall 2026 squad: Mohamed, M. Sherkawy, M. Ehab Raphael, M. Ghrabawy, A. Mohamed, Abdel Wahab and O. Hafez holding the trophy."
    },
    teamName: 'ZCST',
    captain: 'OSAMA MOHAMED',
    archiveUrl: 'https://chess.college/archive/2026-fall/team/zcst/',
    roster: [
      { name: 'RAPHAEL SAMY', rating: 1742 },
      { name: 'OSAMA MOHAMED', rating: 1705 },
      { name: 'OMAR HAFEZ', rating: 1674 },
      { name: 'ABDELWAHAB HAMDI', rating: 1603 },
      { name: 'ABDELRAHMAN MOHAMED', rating: 1575 },
      { name: 'MOHAMED SHERKAWY', rating: 1143 },
      { name: 'MOHAMED GHRABAWY', rating: 1136 },
      { name: 'EBRAHIM EHAB', rating: 925 }
    ],
    matches: [
      { stage: 'Division 16 Group B', round: '1', date: 'Sat 26 Sep, 6:00 PM', opponent: 'VITG_F', score: '1-11', result: 'Lost' },
      { stage: 'Division 16 Group B', round: '2', date: 'Sat 3 Oct, 6:00 PM', opponent: 'WESTERN_C', score: '13-3', result: 'Won' },
      { stage: 'Division 16 Group B', round: '3', date: 'Sat 10 Oct, 6:00 PM', opponent: 'RUTGERSB', score: '10-6', result: 'Won' },
      { stage: 'Division 16 Group B', round: '4', date: 'Sat 17 Oct, 6:00 PM', opponent: 'IITDMKA', score: '10-6', result: 'Won' },
      { stage: 'Division 16 Group B', round: '5', date: 'Sat 24 Oct, 6:00 PM', opponent: 'PARULU', score: '6-10', result: 'Lost' },
      { stage: 'Division 16 Group B', round: '6', date: 'Sat 31 Oct, 5:00 PM', opponent: 'ENSAT', score: '15-0', result: 'Won' },
      { stage: 'Division 16 Group B', round: '7', date: 'Sat 7 Nov, 6:00 PM', opponent: 'BUET_B', score: '16-0', result: 'Won' },
      { stage: 'Playoffs Division 16', round: 'Quarterfinal', date: 'Sun 15 Nov, 9:00 PM', opponent: 'WESTERN_C', score: '8.5-7.5', result: 'Won' },
      { stage: 'Playoffs Division 16', round: 'Semifinal', date: 'Sat 21 Nov, 9:00 PM', opponent: 'TULANE', score: '9.5-6.5', result: 'Won' },
      { stage: 'Playoffs Division 16', round: 'Final', date: 'Sun 22 Nov, 9:00 PM', opponent: 'TAMUG', score: '9-7', result: 'Won' }
    ],
    result: {
      division: 16,
      placement: 'Champions',
      won: true,
      summary: 'Beat TAMUG 9-7 in the final on 22 November.'
    }
  }
];

// The teams a season already played, written from the fields the record has held so far. One
// season was one team, so a season without teams becomes a season with exactly one: same names,
// same ratings, same matches, same result. Idempotent - a season that has teams is left alone -
// and it never deletes or rewrites the fields it reads from.
const teamsFromLegacyFields = (record) => {
  const hasAnything = (record.roster || []).length
    || (record.matches || []).length
    || String(record.teamName || '').trim()
    || String(record.captain || '').trim();
  if (!hasAnything) return [];
  const key = String(record.teamName || '').trim() || String(record.name || '').trim();
  return [{
    key,
    name: key,
    boardLabel: '',
    placement: record.result?.placement || '',
    division: record.result?.division ?? null,
    captain: record.captain || '',
    archiveUrl: record.archiveUrl || '',
    squad: (record.roster || []).map((entry) => ({
      name: entry.name || '',
      rating: entry.rating ?? null,
      memberId: ''
    })),
    matches: (record.matches || []).map((match) => ({
      stage: match.stage || '',
      round: match.round || '',
      date: match.date || '',
      opponent: match.opponent || '',
      score: match.score || '',
      result: match.result || ''
    })),
    result: {
      division: record.result?.division ?? null,
      placement: record.result?.placement || '',
      won: Boolean(record.result?.won),
      summary: record.result?.summary || ''
    }
  }];
};

// Seasons seeded before the announcement field existed get the link the seed carries for them.
// Idempotent: a season that already has one, or was edited by the club, is left alone.
const migrateSeasonAnnouncements = async () => {
  let changed = 0;
  for (const season of SEASON_SEED) {
    if (!season.announcementUrl) continue;
    const result = await CclSeason.updateOne(
      { name: season.name, $or: [{ announcementUrl: { $exists: false } }, { announcementUrl: '' }] },
      { $set: { announcementUrl: season.announcementUrl } }
    );
    if (result.modifiedCount) changed += 1;
  }
  return changed;
};

// Pictures that ship with the site become pictures the season owns. Run once, at start: a season
// whose picture already has bytes is left alone, so running it twice changes nothing. The file is
// read from the deployed site (the public folder is not always next to the function), and only
// when that fails is the local copy tried.
const PICTURE_FIELDS = ['banner', 'prizes', 'schedule', 'resultPicture'];

const loadShippedPicture = async (path) => {
  const clean = String(path || '').replace(/^\/+/, '');
  if (!clean) return null;
  try {
    const res = await fetch(`https://zc-chess-club.vercel.app/${clean}`);
    if (res.ok) {
      const type = res.headers.get('content-type') || 'image/jpeg';
      let buffer = Buffer.from(await res.arrayBuffer());
      // A picture that comes back as a JSON string holding a data url is not a picture: decode it
      // rather than storing the text of it, which is what made every stored picture unreadable.
      const head = buffer.slice(0, 40).toString('utf8').trim();
      if (head.startsWith('"') || head.startsWith('data:image')) {
        const text = buffer.toString('utf8').trim().replace(/^"|"$/g, '');
        const base64 = text.replace(/^data:image\/[a-z]+;base64,/i, '');
        const decoded = Buffer.from(base64, 'base64');
        if (decoded.length > 1024) buffer = decoded;
      }
      if (buffer.length) return { buffer, contentType: type.split(';')[0].startsWith('image/') ? type.split(';')[0] : 'image/jpeg' };
    }
  } catch (error) {
    // fall through to the local copy
  }
  try {
    const fs = require('fs');
    const path_ = require('path');
    for (const root of [path_.join(process.cwd(), 'public'), path_.join(process.cwd(), 'build')]) {
      const file = path_.join(root, clean);
      if (fs.existsSync(file)) {
        return { buffer: fs.readFileSync(file), contentType: clean.endsWith('.png') ? 'image/png' : 'image/jpeg' };
      }
    }
  } catch (error) {
    // nothing more to try
  }
  return null;
};

// A picture is only good if its bytes really are an image: a fetch that was cut short, or a page
// that came back instead of a picture, is stored as bytes all the same. The first two bytes of a
// JPEG or a PNG are the test, and a picture that fails it is fetched again on the next start.
const looksLikeImage = (data) => {
  if (!data || data.length < 1024) return false;
  const b = Buffer.from(data);
  const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  return jpeg || png;
};

// A season with one team is Team A to the club: the league code it played under stays as the key,
// and the name she reads is Team A. Idempotent - a team already called something else is left as
// she named it.
const migrateSingleTeamNames = async () => {
  const records = await CclSeason.find({ 'teams.1': { $exists: false } }).lean();
  let renamed = 0;
  for (const record of records) {
    const team = (record.teams || [])[0];
    if (!team) continue;
    if (String(team.name || '') !== String(team.key || '')) continue;
    await CclSeason.updateOne({ _id: record._id }, { $set: { 'teams.0.name': 'Team A' } });
    renamed += 1;
  }
  return renamed;
};

// The division cap list Bosy gave for Fall 2026: the Open division first with no cap, then each
// division's ceiling, strongest to weakest. Twenty-seven rows for that season - the count moves
// between seasons, so this is the Fall 2026 list and not a shape the code relies on.
const FALL_2026_DIVISION_CAPS = [
  { label: 'Open', cap: null },
  2900, 2650, 2500, 2450, 2375, 2275, 2225, 2175, 2100, 2025, 1950, 1900, 1825, 1750,
  1700, 1600, 1525, 1500, 1400, 1325, 1250, 1150, 1050, 925, 800, 650
].map((entry, index) => (index === 0 ? entry : { label: '', cap: entry }));

// A season's table is the one before it: the last published caps are the best basis for guessing
// the next season's, so a new season starts with a copy of them, marked as a copy she can edit.
const copyDivisionCapsFromEarlier = (record, earlier) => {
  if (!earlier || !(earlier.divisionCaps || []).length) return false;
  record.divisionCaps = (earlier.divisionCaps || []).map((row) => ({ label: row.label || '', cap: row.cap ?? null }));
  record.divisionCapsFrom = earlier.name;
  record.divisionCapsEdited = false;
  return true;
};

const migrateDivisionCaps = async () => {
  let filled = 0;
  // Fall 2026's own list, so the table exists on a record that predates it.
  const fall = await CclSeason.findOne({ name: 'Fall 2026' });
  if (fall && !(fall.divisionCaps || []).length) {
    fall.divisionCaps = FALL_2026_DIVISION_CAPS.map((row) => ({ label: row.label, cap: row.cap }));
    fall.divisionCapsFrom = 'Chess.com Fall 2026 Collegiate Chess League';
    fall.divisionCapsEdited = false;
    await fall.save();
    filled += 1;
  }
  // Every other season without a table takes the most recent earlier one that has a table.
  const records = await CclSeason.find({ 'divisionCaps.0': { $exists: false } }).lean();
  for (const record of records) {
    const doc = await CclSeason.findById(record._id);
    if (!doc) continue;
    const order = seasonOrderOf(doc);
    const earlier = (await CclSeason.find({ 'divisionCaps.0': { $exists: true } }).lean())
      .filter((candidate) => seasonOrderOf(candidate) < order)
      .sort((a, b) => seasonOrderOf(b).localeCompare(seasonOrderOf(a)))[0];
    if (copyDivisionCapsFromEarlier(doc, earlier)) {
      await doc.save();
      filled += 1;
    }
  }
  return filled;
};

// Where a season sits in the calendar, from its name: Spring 2027 before Fall 2027.
const seasonOrderOf = (record) => {
  if (record?.endsOn) return record.endsOn;
  const year = String(record?.name || '').match(/(\d{4})/)?.[1] || '0000';
  const half = /fall/i.test(record?.name || '') ? '09' : '02';
  return `${year}-${half}`;
};

// A team whose captain was written as a name before the squad could carry the flag: the entry
// with that name becomes the captain entry, so the editor shows the captain already picked.
const migrateTeamCaptainFlags = async () => {
  const records = await CclSeason.find({ 'teams.captain': { $nin: ['', null] } }).lean();
  let flagged = 0;
  for (const record of records) {
    for (let index = 0; index < (record.teams || []).length; index += 1) {
      const team = record.teams[index];
      const captain = String(team.captain || '').trim().toLowerCase();
      if (!captain) continue;
      const squad = team.squad || [];
      if (squad.some((entry) => entry.captain)) continue;
      const hit = squad.findIndex((entry) => String(entry.name || '').trim().toLowerCase() === captain);
      if (hit < 0) continue;
      await CclSeason.updateOne(
        { _id: record._id },
        { $set: { [`teams.${index}.squad.${hit}.captain`]: true } }
      );
      flagged += 1;
    }
  }
  return flagged;
};

// Where a season's picture shipped from, for a record whose path was already cleared by an
// earlier run of this migration.
const shippedPath = (seasonName, field) => {
  const seed = SEASON_SEED.find((entry) => entry.name === seasonName);
  return seed?.[field]?.path || '';
};

const migrateShippedPictures = async () => {
  const records = await CclSeason.find().lean();
  let moved = 0;
  for (const record of records) {
    const updates = {};
    for (const field of PICTURE_FIELDS) {
      const picture = record[field];
      const source = picture?.path || shippedPath(record.name, field);
      if (!source) continue;
      if (looksLikeImage(picture?.data)) continue;
      const loaded = await loadShippedPicture(source);
      if (!loaded) continue;
      const version = require('crypto').createHash('sha1').update(loaded.buffer).digest('hex').slice(0, 12);
      updates[`${field}.data`] = loaded.buffer;
      updates[`${field}.contentType`] = loaded.contentType;
      updates[`${field}.version`] = version;
    }
    if (Object.keys(updates).length) {
      await CclSeason.updateOne({ _id: record._id }, { $set: updates });
      moved += 1;
    }
  }
  return moved;
};

// Gives every season the teams it already played. Run at start, after the seed: a season that is
// already migrated costs one read and no write.
const migrateSeasonTeams = async () => {
  const records = await CclSeason.find({ $or: [{ teams: { $exists: false } }, { teams: { $size: 0 } }] }).lean();
  let changed = 0;
  for (const record of records) {
    const teams = teamsFromLegacyFields(record);
    if (!teams.length) continue;
    await CclSeason.updateOne({ _id: record._id }, { $set: { teams } });
    changed += 1;
  }
  return changed;
};

// Every season carries the division table its teams are estimated against. A season that has
// none gets the table written into the code so far - Fall 2026's playoff list - which is exactly
// what it was being estimated against anyway. Idempotent, and a season that already has a table
// is left alone.
const migrateSeasonDivisionReference = async (divisionReference) => {
  if (!divisionReference) return 0;
  const records = await CclSeason.find({
    $or: [{ 'divisionReference.teams': { $exists: false } }, { 'divisionReference.teams': { $size: 0 } }]
  }).lean();
  let changed = 0;
  for (const record of records) {
    await CclSeason.updateOne({ _id: record._id }, {
      $set: {
        divisionReference: {
          season: divisionReference.season,
          stage: divisionReference.stage,
          source: divisionReference.source,
          teams: divisionReference.teams
        }
      }
    });
    changed += 1;
  }
  return changed;
};

// Copies the division table from the code constant into the season it belongs to. Kept as an
// argument so this module never has to know where the table lives.
const seedCclSeasons = async (divisionReference) => {
  let created = 0;
  for (const season of SEASON_SEED) {
    const exists = await CclSeason.exists({ name: season.name });
    if (exists) continue;
    const record = { ...season };
    // One table, two meanings: it is Fall 2026's own division list, and it is the list Spring
    // 2027's teams are estimated against until that season has a table of its own.
    if (divisionReference) {
      record.divisionReference = {
        season: divisionReference.season,
        stage: divisionReference.stage,
        source: divisionReference.source,
        teams: divisionReference.teams
      };
    }
    await CclSeason.create(record);
    created += 1;
  }
  return created;
};

// A season picture, validated the way the announcement pictures are: a real image data URL, one
// of the three types a browser draws, and a hard ceiling after decoding.
const CCL_IMAGE_KINDS = ['banner', 'prizes', 'schedule', 'result'];
const CCL_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const CCL_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const parseCclImage = (value) => {
  const raw = String(value || '').trim();
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!match) return { error: 'The picture must be a PNG, JPEG or WebP image.' };
  const contentType = match[1].toLowerCase();
  if (!CCL_IMAGE_TYPES.includes(contentType)) {
    return { error: 'The picture must be a PNG, JPEG or WebP image.' };
  }
  let buffer;
  try {
    buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  } catch (_) {
    return { error: 'That picture could not be read.' };
  }
  if (!buffer || buffer.length === 0) return { error: 'That picture could not be read.' };
  if (buffer.length > CCL_IMAGE_MAX_BYTES) {
    return { error: 'That picture is larger than 2 MB. Please choose a smaller one.' };
  }
  const version = require('crypto').createHash('sha1').update(buffer).digest('hex').slice(0, 12);
  return { buffer, contentType, version, byteSize: buffer.length };
};

// Runs once per process: the two seasons the club has are written the first time the app talks to
// the database, and never again. A failed attempt is not remembered, so the next request retries.
let seedPromise = null;
const ensureCclSeasons = (divisionReference) => {
  if (!seedPromise) {
    seedPromise = seedCclSeasons(divisionReference)
      .then((created) => migrateSeasonTeams()
        .then((migrated) => migrateSeasonDivisionReference(divisionReference)
          .then((tables) => migrateSeasonAnnouncements()
            .then((announcements) => migrateShippedPictures()
              .then((pictures) => migrateSingleTeamNames()
              .then((names) => migrateTeamCaptainFlags()
              .then((captains) => migrateDivisionCaps()
              .then((caps) => ({ created, migrated, tables, announcements, pictures, names, captains, caps })))))))))
      .catch((error) => {
        seedPromise = null;
        console.warn('[CCL seasons] Seed skipped:', error.message);
        return { created: 0, migrated: 0 };
      });
  }
  return seedPromise;
};

module.exports = {
  CclSeason,
  CCL_IMAGE_KINDS,
  CCL_IMAGE_TYPES,
  parseCclImage,
  ensureCclSeasons,
  CCL_IMAGE_BYTES,
  CCL_SEASON_READ_PROJECTION,
  CCL_SEASON,
  currentSeason,
  currentSeasonName,
  seasonPayload,
  seedCclSeasons,
  migrateSeasonTeams,
  migrateSeasonDivisionReference,
  migrateSeasonAnnouncements,
  migrateShippedPictures,
  migrateSingleTeamNames,
  migrateTeamCaptainFlags,
  migrateDivisionCaps,
  FALL_2026_DIVISION_CAPS,
  teamsFromLegacyFields
};
