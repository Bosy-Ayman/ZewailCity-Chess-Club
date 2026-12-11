'use strict';

// One notice per fixture.
//
// A fixture save used to announce the board again every time it was saved, and the
// earlier notice was never withdrawn, which is how one board ended up with four
// different times in four messages. The rule here: a board is announced once. If the
// time moves after that, the players get one correction that names the new time, and
// the pending 15-minute reminder for the old time is dropped so it cannot fire late.

const normalizeMatchTime = (value) => String(value == null ? '' : value).trim();

const isPendingResult = (result) => {
  const clean = String(result == null ? '' : result).trim().toLowerCase();
  return !clean || clean === 'pending';
};

// A placeholder is not a player: BYE, TBD, and the bracket's "Winner of R1-M1" slots
// have nobody to notify.
const isRealPlayer = (name) => {
  const clean = String(name == null ? '' : name).trim().toLowerCase();
  if (!clean || clean === 'bye' || clean === 'tbd' || clean === '— bye —') return false;
  return !clean.startsWith('winner of') && !clean.startsWith('loser of');
};

const planFixtureNotice = ({ alreadyNotified = false, previousTime, nextTime, white, black, result } = {}) => {
  const playable = isRealPlayer(white) && isRealPlayer(black) && isPendingResult(result);
  const timeChanged = normalizeMatchTime(previousTime) !== normalizeMatchTime(nextTime);

  // Nothing to announce and nobody to remind: the old reminder still has to go.
  if (!playable) {
    return { notice: 'none', resetReminder: timeChanged, supersedePending: timeChanged };
  }
  if (!alreadyNotified) {
    return { notice: 'alert', resetReminder: false, supersedePending: false };
  }
  if (!timeChanged) {
    return { notice: 'none', resetReminder: false, supersedePending: false };
  }
  return { notice: 'correction', resetReminder: true, supersedePending: true };
};

// A correction is keyed by the time it announces, so each new time produces exactly one
// correction and a re-save of the same time produces none.
const correctionNoticeKey = (pairingIdentity, nextTime) =>
  `${pairingIdentity}|${normalizeMatchTime(nextTime)}`;

module.exports = {
  planFixtureNotice,
  normalizeMatchTime,
  correctionNoticeKey,
  isPendingResult,
  isRealPlayer
};
