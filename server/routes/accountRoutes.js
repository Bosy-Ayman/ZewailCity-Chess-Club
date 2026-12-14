// The member's own account controls: what email they get, deactivating the account, and asking
// for it to be deleted.
//
// Deactivation rather than deletion, because a member's name is inside tournament records,
// standings and puzzle leaderboards. Deleting the account would either destroy that history or
// leave holes in old results, so deactivating locks the sign-in, hides the member from the
// public lists and keeps every past result exactly where it is. An admin can reverse it.
//
// Nothing here deletes anything.

const EMAIL_SCOPES = ['all', 'matches', 'none'];

const normaliseScope = (value) => (EMAIL_SCOPES.includes(String(value || '').trim().toLowerCase())
  ? String(value).trim().toLowerCase()
  : 'all');

// The preference row keeps notificationsEnabled as the master switch because every
// unsubscribe link already in a member's inbox writes that field. A row with it false is
// "none", whatever scope it also carries.
const scopeFromPreference = (preference) => {
  if (!preference) return 'all';
  if (preference.notificationsEnabled === false) return 'none';
  return normaliseScope(preference.emailScope);
};

function registerAccountRoutes(app, deps) {
  const {
    User, EmailPreference, getVerifiedRequestUser, createNotification, requireCapability, bcrypt,
    userHasCapability
  } = deps;

  // Who is expected to act on an account request: everyone holding the capability, not whoever
  // happens to carry the legacy role string. That string only ever matched one account, so the
  // Vice President and the rest of the executive never heard about a request they handle.
  const staffWhoCanAct = async () => {
    const candidates = await User.find({
      $or: [
        { role: { $in: ['admin', 'president', 'vice_president'] } },
        { 'clubRoles.department': /executive/i }
      ]
    }).select('email name role clubRoles').limit(50).lean();
    if (typeof userHasCapability !== 'function') return candidates;
    return candidates.filter((member) => member.email && userHasCapability(member, 'members.admin'));
  };

  const loadSelf = async (req, res) => {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) {
      res.status(401).json({ error: 'Sign in to manage your account.' });
      return null;
    }
    const user = await User.findById(requestUser._id);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return null;
    }
    return user;
  };

  app.get('/api/account/settings', async (req, res) => {
    try {
      const user = await loadSelf(req, res);
      if (!user) return undefined;
      const preference = await EmailPreference.findOne({ email: String(user.email || '').toLowerCase() }).lean();
      return res.json({
        emailScope: scopeFromPreference(preference),
        deactivatedAt: user.deactivatedAt || null,
        deletionRequestedAt: user.deletionRequestedAt || null
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not load your account settings.' });
    }
  });

  app.put('/api/account/email-preferences', async (req, res) => {
    try {
      const user = await loadSelf(req, res);
      if (!user) return undefined;
      const scope = normaliseScope(req.body && req.body.scope);
      const email = String(user.email || '').trim().toLowerCase();
      // notificationsEnabled stays the master switch: "none" turns it off the same way the
      // unsubscribe link in an old email does, and the other two turn it back on.
      await EmailPreference.findOneAndUpdate(
        { email },
        { $set: { emailScope: scope, notificationsEnabled: scope !== 'none' } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      return res.json({ success: true, emailScope: scope });
    } catch (error) {
      return res.status(500).json({ error: 'Could not save your email preference.' });
    }
  });

  app.post('/api/account/deactivate', async (req, res) => {
    try {
      const user = await loadSelf(req, res);
      if (!user) return undefined;
      if (user.deactivatedAt) return res.json({ success: true, alreadyDeactivated: true, deactivatedAt: user.deactivatedAt });
      const password = String((req.body && req.body.password) || '');
      if (!password) return res.status(400).json({ error: 'Enter your password to confirm.' });

      let isMatch = false;
      if (String(user.password || '').startsWith('$2a$') || String(user.password || '').startsWith('$2b$')) {
        isMatch = await bcrypt.compare(password, user.password);
      } else {
        isMatch = user.password === password;
      }
      if (!isMatch) return res.status(401).json({ error: 'That password does not match this account.' });

      user.deactivatedAt = new Date();
      user.deactivatedReason = String((req.body && req.body.reason) || '').slice(0, 500);
      await user.save();
      // The member's own picture stops being served from the public photo route, because the
      // lists that showed it are filtered on the same flag.
      return res.json({ success: true, deactivatedAt: user.deactivatedAt });
    } catch (error) {
      return res.status(500).json({ error: 'Could not deactivate the account.' });
    }
  });

  app.post('/api/account/deletion-request', async (req, res) => {
    try {
      const user = await loadSelf(req, res);
      if (!user) return undefined;
      if (user.deletionRequestedAt) {
        return res.json({ success: true, alreadyRequested: true, deletionRequestedAt: user.deletionRequestedAt });
      }
      user.deletionRequestedAt = new Date();
      user.deletionRequestReason = String((req.body && req.body.reason) || '').slice(0, 500);
      await user.save();

      // Tell the people who can act on it. Best effort: a notification failure must not make
      // the member think their request was not recorded.
      const staff = await staffWhoCanAct();
      await Promise.all(staff.map((member) => createNotification({
        recipientEmail: member.email,
        type: 'deletion_request',
        actorName: user.name || 'A member',
        actorEmail: user.email,
        actorAvatar: '',
        message: `${user.name || user.email} asked for their account to be deleted.`,
        link: '/admin?tab=manage-users#deletion-requests'
      }).catch(() => null)));
      return res.json({ success: true, deletionRequestedAt: user.deletionRequestedAt });
    } catch (error) {
      return res.status(500).json({ error: 'Could not record the request.' });
    }
  });

  // What the member list cannot see on its own: the public list drops deactivated members
  // entirely, so staff had no way to find one and no way back. This returns the flags for the
  // accounts that carry them, and only to the people who can act on them.
  const ACCOUNT_FLAG_FIELDS = 'name email role major batch deactivatedAt deactivatedReason deletionRequestedAt deletionRequestReason';
  app.get('/api/admin/account-flags', requireCapability('members.admin'), async (req, res) => {
    try {
      const accounts = await User.find({
        $or: [{ deactivatedAt: { $ne: null } }, { deletionRequestedAt: { $ne: null } }]
      }).select(ACCOUNT_FLAG_FIELDS).sort({ deactivatedAt: -1 }).limit(200).lean();
      return res.json(accounts.map((account) => ({
        _id: String(account._id),
        name: account.name || '',
        email: account.email || '',
        role: account.role || 'member',
        major: account.major || '',
        batch: account.batch || '',
        deactivatedAt: account.deactivatedAt || null,
        deactivatedReason: account.deactivatedReason || '',
        deletionRequestedAt: account.deletionRequestedAt || null,
        deletionRequestReason: account.deletionRequestReason || ''
      })));
    } catch (error) {
      return res.status(500).json({ error: 'Could not load account flags.' });
    }
  });

  // The requests themselves, in one place staff can work from. The bell entry is only a pointer
  // now: a notification scrolls away after thirty newer ones, and a request that vanishes from
  // view is a request nobody answers.
  app.get('/api/admin/deletion-requests', requireCapability('members.admin'), async (req, res) => {
    try {
      const requests = await User.find({ deletionRequestedAt: { $ne: null } })
        .select('name email major batch deletionRequestedAt deletionRequestReason')
        .sort({ deletionRequestedAt: -1 })
        .limit(200)
        .lean();
      return res.json(requests.map((entry) => ({
        _id: String(entry._id),
        name: entry.name || '',
        email: entry.email || '',
        major: entry.major || '',
        batch: entry.batch || '',
        requestedAt: entry.deletionRequestedAt || null,
        reason: entry.deletionRequestReason || ''
      })));
    } catch (error) {
      return res.status(500).json({ error: 'Could not load deletion requests.' });
    }
  });

  // Handled means the request leaves the list. It clears the ask, and nothing else on the
  // account: no deletion happens here either.
  app.post('/api/admin/deletion-requests/handle', requireCapability('members.admin'), async (req, res) => {
    try {
      const target = String((req.body && req.body.email) || '').trim().toLowerCase();
      if (!target) return res.status(400).json({ error: 'An email is required.' });
      const pattern = new RegExp('^' + target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
      const account = await User.findOne({ email: pattern });
      if (!account) return res.status(404).json({ error: 'Account not found.' });
      account.deletionRequestedAt = null;
      account.deletionRequestReason = '';
      await account.save();
      return res.json({ success: true, email: account.email });
    } catch (error) {
      return res.status(500).json({ error: 'Could not clear this request.' });
    }
  });

  // The way back, for an admin. Same capability that manages members.
  app.post('/api/admin/account/reactivate', requireCapability('members.admin'), async (req, res) => {
    try {
      const { email } = req.body || {};
      const target = String(email || '').trim().toLowerCase();
      if (!target) return res.status(400).json({ error: 'An email is required.' });
      const user = await User.findOne({ email: new RegExp(`^${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (!user) return res.status(404).json({ error: 'Account not found.' });
      user.deactivatedAt = null;
      user.deactivatedReason = '';
      await user.save();
      return res.json({ success: true, email: user.email });
    } catch (error) {
      return res.status(500).json({ error: 'Could not reactivate the account.' });
    }
  });
}

module.exports = { registerAccountRoutes, scopeFromPreference, normaliseScope, EMAIL_SCOPES };
