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

const CclSeasonSchema = new mongoose.Schema({
  // The string the requests, teams and settings already carry: 'Spring 2027'.
  name: { type: String, required: true, unique: true, trim: true },
  // Exactly one season is current; the page and every write follow it.
  status: { type: String, enum: ['current', 'past'], default: 'past', index: true },
  // Dates as YYYY-MM-DD, the shape the page already prints. Empty means the page leaves it out.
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
  // The ordered division list this season's teams are estimated against - the season before it.
  divisionReference: {
    season: { type: String, default: '' },
    stage: { type: String, default: '' },
    source: { type: String, default: '' },
    teams: { type: [{ division: Number, rating: Number, team: String }], default: [] }
  },
  // Filled in when the season is over: where the club finished, and in one line what happened.
  result: {
    division: { type: Number, default: null },
    placement: { type: String, default: '' },
    won: { type: Boolean, default: false },
    summary: { type: String, default: '' }
  }
}, { timestamps: true });

const CclSeason = mongoose.models.CclSeason || mongoose.model('CclSeason', CclSeasonSchema, 'cclseasons');

// The season the site is working on. A missing record is not an error: the constants above are
// still the answer until the seed has run, so a deploy that lands before the seed changes nothing.
const currentSeason = async () => {
  const found = await CclSeason.findOne({ status: 'current' }).lean();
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
  const url = (image, kind) => {
    if (!image) return null;
    if (image.data) return `/api/ccl/seasons/${encodeURIComponent(season.name)}/${kind}?v=${image.version || '1'}`;
    return image.path || null;
  };
  return {
    name: season.name,
    deadline: season.deadline || '',
    startsOn: season.startsOn || '',
    playoffsOn: season.playoffsOn || '',
    endsOn: season.endsOn || '',
    banner: season.banner?.path || season.banner?.data ? { url: url(season.banner, 'banner'), alt: season.banner.alt || '' } : null,
    prizes: season.prizes?.path || season.prizes?.data ? { url: url(season.prizes, 'prizes'), alt: season.prizes.alt || '' } : null,
    schedule: season.schedule?.path || season.schedule?.data ? { url: url(season.schedule, 'schedule'), alt: season.schedule.alt || '' } : null,
    resultPicture: season.resultPicture?.path || season.resultPicture?.data
      ? { url: url(season.resultPicture, 'result'), alt: season.resultPicture.alt || '' }
      : null
  };
};

// The two seasons the club has right now. Written once, then never again: an existing season of
// the same name is left exactly as the club has edited it.
const SEASON_SEED = [
  {
    name: CCL_SEASON,
    status: 'current',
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
    result: {
      division: 16,
      placement: 'Champions',
      won: true,
      summary: 'Won the Fall 2026 Division 16 championship.'
    }
  }
];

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
    seedPromise = seedCclSeasons(divisionReference).catch((error) => {
      seedPromise = null;
      console.warn('[CCL seasons] Seed skipped:', error.message);
      return 0;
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
  CCL_SEASON,
  currentSeason,
  currentSeasonName,
  seasonPayload,
  seedCclSeasons
};
