// The public Chess Hub payload, built once and served from here.
//
// The page used to build this on every request: a repair pass over the user collection, an
// outbound Chess.com sync for a handful of tournaments, two reads of every published
// document, then a member lookup per tournament for the profile id and the face. That is
// three to four seconds on a cache miss, and the cache only lasts a minute.
//
// Now a job builds it - the two Chess Hub crons refresh it on club days - and the route
// reads one document. A missing snapshot is not an empty page: the route builds one on the
// spot and stores it, so the first visitor after a deploy pays the cost once. A stale
// snapshot is served with the timestamp of when it was built, which is what the page shows.
const mongoose = require('mongoose');

const ChessHubSnapshotSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  generatedAt: { type: Date, default: Date.now }
}, { minimize: false });

const ChessHubSnapshot = mongoose.models.ChessHubSnapshot
  || mongoose.model('ChessHubSnapshot', ChessHubSnapshotSchema);

const PUBLIC_SNAPSHOT_KEY = 'public';

const readChessHubSnapshot = async () => {
  const doc = await ChessHubSnapshot.findOne({ key: PUBLIC_SNAPSHOT_KEY }).lean();
  if (!doc || !doc.payload) return null;
  return { payload: doc.payload, generatedAt: doc.generatedAt || null };
};

const saveChessHubSnapshot = async (payload) => {
  const generatedAt = new Date();
  await ChessHubSnapshot.updateOne(
    { key: PUBLIC_SNAPSHOT_KEY },
    { $set: { payload, generatedAt } },
    { upsert: true }
  );
  return generatedAt;
};

module.exports = { ChessHubSnapshot, readChessHubSnapshot, saveChessHubSnapshot, PUBLIC_SNAPSHOT_KEY };
