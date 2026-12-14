// The User model definition, kept in one place so tooling (tests, migrations) can load
// the exact same schema the API uses without booting the web server.
const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  googleId: { type: String, default: undefined },
  name: { type: String, default: "" },
  idNumber: { type: String, default: "" },
  phone: { type: String, default: "" },
  major: { type: String, default: "" },
  batch: { type: String, default: "" },
  role: { type: String, default: 'member' },
  profileImage: { type: String, default: "" },

  // Account state. Deactivating locks the sign-in and hides the member from the public lists,
  // and leaves every tournament record, standing and leaderboard row untouched. An admin can
  // clear it. A deletion request is only a request: it records the ask and notifies the staff.
  deactivatedAt: { type: Date, default: null },
  deactivatedReason: { type: String, default: '' },
  deletionRequestedAt: { type: Date, default: null },
  deletionRequestReason: { type: String, default: '' },
  
  // Chess Profile & Rating Fields
  fideRating: { type: Number, default: 0 },
  fideId: { type: String, default: "" },
  chessComRating: { type: Number, default: 0 },
  chessComRapidRating: { type: Number, default: 0 },
  chessComBlitzRating: { type: Number, default: 0 },
  chessComBulletRating: { type: Number, default: 0 },
  chessComPlayerId: { type: Number, default: null },
  chessComUsername: { type: String, default: "" },
  // Who put this username on the account: the member through their profile, or the
  // club through the admin control. A mistyped admin username would put someone
  // else's results on this member, so the difference has to be visible.
  chessComUsernameSetBy: { type: String, enum: ["", "member", "admin"], default: "" },
  chessComUsernameSetByEmail: { type: String, trim: true, lowercase: true, default: "" },
  chessComUsernameSetAt: { type: Date, default: null },
  // Public Chess.com profile data, cached so the Hub can show a face without
  // asking Chess.com on every page view.
  chessComAvatarUrl: { type: String, trim: true, default: "" },
  chessComDisplayName: { type: String, trim: true, default: "" },
  chessComAvatarFetchedAt: { type: Date, default: null },
  chessComProfileLinked: { type: Boolean, default: false },
  chessComPendingUsername: { type: String, default: "" },
  chessComPendingPlayerId: { type: Number, default: null },
  chessComVerificationChallengeHash: { type: String, default: "" },
  chessComVerificationExpiresAt: { type: Date, default: null },
  chessComRatingType: { type: String, default: "" },
  chessComLastSyncedAt: { type: Date, default: null },
  lichessRating: { type: Number, default: 0 },
  lichessRapidRating: { type: Number, default: 0 },
  lichessBlitzRating: { type: Number, default: 0 },
  lichessBulletRating: { type: Number, default: 0 },
  lichessUsername: { type: String, default: "" },
  lichessUserId: { type: String, default: undefined },
  lichessProfileLinkedAt: { type: Date, default: null },
  lichessRatingType: { type: String, default: "" },
  lichessLastSyncedAt: { type: Date, default: null },
  ratingHistory: [{
    recordedAt: { type: Date, default: Date.now },
    weekStart: { type: String, default: '' },
    fideRating: { type: Number, default: 0 },
    chessComRating: { type: Number, default: 0 },
    lichessRating: { type: Number, default: 0 },
    source: { type: String, default: 'rating_update' }
  }],
  chessTitle: { type: String, default: "" },
  favOpening: { type: String, default: "" },
  bio: { type: String, default: "" },
  followers: [{ type: String }],
  following: [{ type: String }],
  challenges: [{
    fromEmail: { type: String, required: true },
    fromName: { type: String, required: true },
    timeControl: { type: String, default: '3+2 Blitz' },
    location: { type: String, default: 'Academic Building Lounge' },
    message: { type: String, default: '' },
    status: { type: String, default: 'Pending', enum: ['Pending', 'Accepted', 'Declined'] },
    createdAt: { type: Date, default: Date.now }
  }],
  verified: { type: Boolean, default: false },
  cheers: { type: Number, default: 0 },
  xpPoints: { type: Number, default: 0 },
  clubRoles: [{
    department: { type: String },
    position: { type: String },
    assignedAt: { type: Date, default: Date.now }
  }],
  lastSeen: { type: Date, default: Date.now },
  playstyle: { type: String, default: "" },
  linkedHistoricalName: { type: String, default: "" },
  availability: [{
    day: { type: String, enum: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], default: 'Sunday' },
    from: { type: String, default: '08:00' },
    to: { type: String, default: '10:00' },
    note: { type: String, default: '' }
  }],

  createdAt: { type: Date, default: Date.now }
});

UserSchema.index({ googleId: 1 }, { unique: true, sparse: true });
UserSchema.index({ name: 1 });
UserSchema.index({ lichessUserId: 1 }, { unique: true, sparse: true });

module.exports = { UserSchema };