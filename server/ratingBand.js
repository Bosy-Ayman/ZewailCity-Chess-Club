'use strict';

// A rating band on a tournament: who is allowed to join.
//
// Optional by design. With no band set, nothing here runs and a tournament behaves
// exactly as it did before. When a band is set, the rating it is judged on is the
// Chess.com rating the daily sync already stores and the profile already shows, chosen
// to match the event's time control: a blitz event reads the blitz rating, a rapid
// event the rapid one. With no time control named, the highest available rating is
// used, so nobody is placed in a band by their weakest format.
const TIME_CONTROL_WORDS = [
  { key: 'bullet', words: ['bullet', '1+0', '1+1', '2+1'] },
  { key: 'blitz', words: ['blitz', '3+0', '3+2', '5+0', '5+3', '5+5'] },
  { key: 'rapid', words: ['rapid', '10+0', '10+5', '15+10', '15+0'] },
  { key: 'daily', words: ['daily', 'correspondence'] }
];

const RATING_FIELDS = {
  bullet: 'chessComBulletRating',
  blitz: 'chessComBlitzRating',
  rapid: 'chessComRapidRating',
  daily: 'chessComRating'
};

const LABELS = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', daily: 'daily' };

// Which format an event is, read off the words the organizer already wrote on it.
const timeControlOf = (tournament) => {
  const text = [tournament && tournament.time, tournament && tournament.type, tournament && tournament.title]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!text.trim()) return '';
  for (const entry of TIME_CONTROL_WORDS) {
    if (entry.words.some((word) => text.includes(word))) return entry.key;
  }
  return '';
};

// The band as numbers, or null when the organizer set none.
const bandOf = (tournament) => {
  const band = tournament && tournament.ratingBand;
  if (!band) return null;
  const min = Number(band.min);
  const max = Number(band.max);
  const hasMin = Number.isFinite(min) && min > 0;
  const hasMax = Number.isFinite(max) && max > 0;
  if (!hasMin && !hasMax) return null;
  return { min: hasMin ? min : null, max: hasMax ? max : null };
};

const bandLabel = (band) => {
  if (!band) return '';
  if (band.min && band.max) return `${band.min} to ${band.max}`;
  if (band.max) return `${band.max} and under`;
  return `${band.min} and over`;
};

// The rating a member is judged on, and which field it came from.
const ratingForBand = (user, tournament) => {
  if (!user || !user.chessComProfileLinked) return { rating: 0, format: '', field: '' };
  const preferred = timeControlOf(tournament);
  if (preferred) {
    const field = RATING_FIELDS[preferred];
    const value = Number(user[field]) || 0;
    if (value > 0) return { rating: value, format: LABELS[preferred], field };
  }
  // No format named (or that format has no rating): the highest one on the profile.
  let best = { rating: 0, format: '', field: '' };
  for (const [format, field] of Object.entries(RATING_FIELDS)) {
    const value = Number(user[field]) || 0;
    if (value > best.rating) best = { rating: value, format: LABELS[format], field };
  }
  return best;
};

// The whole answer a route or a button needs: is this member inside the band, and if
// not, the one line that says why.
const ratingBandDecision = ({ tournament, user }) => {
  const band = bandOf(tournament);
  if (!band) return { band: null, allowed: true, reason: '', rating: 0, ratingLabel: '', bandLabel: '' };

  const label = bandLabel(band);
  if (!user || !user.chessComProfileLinked) {
    return {
      band,
      allowed: false,
      reason: `This event is for ${label}. Link your Chess.com account so we can place you in a band.`,
      rating: 0,
      ratingLabel: '',
      bandLabel: label
    };
  }

  const { rating, format } = ratingForBand(user, tournament);
  if (!rating) {
    return {
      band,
      allowed: false,
      reason: `This event is for ${label}. Your Chess.com account has no rating yet, so we cannot place you.`,
      rating: 0,
      ratingLabel: '',
      bandLabel: label
    };
  }

  const below = band.min !== null && rating < band.min;
  const above = band.max !== null && rating > band.max;
  const ratingLabel = format ? `${rating} ${format}` : String(rating);
  if (below || above) {
    return {
      band,
      allowed: false,
      reason: `This event is for ${label}. Your Chess.com rating is ${ratingLabel}.`,
      rating,
      ratingLabel,
      bandLabel: label
    };
  }

  return { band, allowed: true, reason: '', rating, ratingLabel, bandLabel: label };
};

// A band from whatever the form sent, or null when the organizer cleared it.
const normalizeBand = (input) => {
  if (!input || typeof input !== 'object') return { min: null, max: null };
  const min = Number(input.min);
  const max = Number(input.max);
  return {
    min: Number.isFinite(min) && min > 0 ? Math.round(min) : null,
    max: Number.isFinite(max) && max > 0 ? Math.round(max) : null
  };
};

module.exports = { timeControlOf, bandOf, bandLabel, ratingForBand, ratingBandDecision, normalizeBand };
