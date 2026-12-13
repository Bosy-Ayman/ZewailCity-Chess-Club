// Member profile: the member's own profile read and writes, their follower network, cheers and
// availability, and the photo update. Lifted out of server.js with no behaviour change: same
// paths, same gates, same cache clears, same response shapes.
//
// The models and the server-local helpers are injected, so this module holds no schema and no
// connection state of its own.

const express = require('express');
const mongoose = require('mongoose');
const { toPublicNetworkUser } = require('../publicUser');
const { stripStudentIdFromName } = require('../emailDelivery');

function registerProfileReadRoutes(app, deps) {
  const {
    User, getVerifiedRequestUser, createNotification, memberPhotoUrl,
    getLinkedChessComRating, getLinkedLichessRating, userHasCapability
  } = deps;
  app.get('/api/profile', async (req, res) => {
    try {
      const { id, email, name } = req.query;
      if (!id && !email && !name) {
        if (req.query.me !== '1') return res.status(400).json({ error: 'A profile name or authenticated account is required.' });
      }

      const requestUser = await getVerifiedRequestUser(req);
      if (req.query.me === '1' && !requestUser) return res.status(401).json({ error: 'Sign in to view your private profile.' });
      let user = null;
      if (req.query.me === '1') {
        user = await User.findById(requestUser._id);
      } else if (id && mongoose.Types.ObjectId.isValid(String(id).trim())) {
        user = await User.findById(String(id).trim());
      } else if (email) {
        const cleanEmail = email.trim();
        const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
        user = await User.findOne({ email: emailRegex });
      }
      if (!user && name) {
        const cleanName = name.trim();
        const escapedName = cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
      
        // Stage 1: Exact case-insensitive name match (prefer account with availability/ratings when duplicate names exist)
        const exactMatches = await User.find({ name: new RegExp(`^${escapedName}$`, 'i') });
        if (exactMatches.length > 0) {
          exactMatches.sort((a, b) => {
            const aAvail = Array.isArray(a.availability) && a.availability.length > 0 ? 1 : 0;
            const bAvail = Array.isArray(b.availability) && b.availability.length > 0 ? 1 : 0;
            if (bAvail !== aAvail) return bAvail - aAvail;
            const aScore = (a.fideRating || 0) + (a.chessComRating || 0) + (a.lichessRating || 0) + (a.xpPoints || 0);
            const bScore = (b.fideRating || 0) + (b.chessComRating || 0) + (b.lichessRating || 0) + (b.xpPoints || 0);
            return bScore - aScore;
          });
          user = exactMatches[0];
        }

        // Stage 2: Name contains cleanName substring
        if (!user) {
          user = await User.findOne({ name: new RegExp(escapedName, 'i') });
        }

        // Stage 3: Match tokens (e.g. "Salma" AND "Ashraf")
        if (!user) {
          const parts = cleanName.split(/\s+/).filter(Boolean);
          if (parts.length > 0) {
            const tokenRegexes = parts.map(p => new RegExp(p.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i'));
            user = await User.findOne({ $and: tokenRegexes.map(r => ({ name: r })) });
          }
        }

        // Stage 4: Email contains cleanName or name parts
        if (!user) {
          const parts = cleanName.split(/\s+/).filter(Boolean);
          const emailRegexes = parts.map(p => new RegExp(p.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i'));
          user = await User.findOne({ $and: emailRegexes.map(r => ({ email: r })) });
        }
      }

      if (!user) {
        return res.status(404).json({ 
          error: 'Tactician profile not found. This player has not registered an account on the website yet.',
          unregistered: true 
        });
      }

      const cleanViewer = String(requestUser?.email || '').trim().toLowerCase();
      const isOwner = Boolean(cleanViewer && cleanViewer === String(user.email || '').trim().toLowerCase());
      const isAdminViewer = Boolean(
        requestUser && userHasCapability(requestUser, 'members.admin')
      );
      const canViewPrivateContact = isOwner || isAdminViewer;

      let isFollowing = false;
      let followsViewer = false;
      if (cleanViewer) {
        const cleanUserEmail = (user.email || '').trim().toLowerCase();
        isFollowing = (user.followers || []).some(f => (f || '').trim().toLowerCase() === cleanViewer);
        followsViewer = (user.following || []).some(f => (f || '').trim().toLowerCase() === cleanViewer);

        // Bi-directional check: if targetUser.followers didn't have viewer, check if viewerDoc.following has target
        if (!isFollowing) {
          const viewerDoc = await User.findOne({ email: new RegExp(`^${cleanViewer.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
          if (viewerDoc) {
            if ((viewerDoc.following || []).some(f => (f || '').trim().toLowerCase() === cleanUserEmail)) {
              isFollowing = true;
              // Self-heal: ensure user has cleanViewer in followers
              await User.updateOne({ _id: user._id }, { $addToSet: { followers: cleanViewer } });
            }
            if (!followsViewer && (viewerDoc.followers || []).some(f => (f || '').trim().toLowerCase() === cleanUserEmail)) {
              followsViewer = true;
              await User.updateOne({ _id: user._id }, { $addToSet: { following: cleanViewer } });
            }
          }
        }
      }

      // Populate user details for followers and following lists
      const followerEmails = (user.followers || []).map(e => (e || '').trim().toLowerCase()).filter(Boolean);
      const followingEmails = (user.following || []).map(e => (e || '').trim().toLowerCase()).filter(Boolean);

      const followersList = followerEmails.length > 0
        ? await User.find(
            { email: { $in: followerEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
            { _id: 1, name: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, chessComUsername: 1, chessComProfileLinked: 1, chessComAvatarUrl: 1 }
          )
        : [];

      const followingList = followingEmails.length > 0
        ? await User.find(
            { email: { $in: followingEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
            { _id: 1, name: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, chessComUsername: 1, chessComProfileLinked: 1, chessComAvatarUrl: 1 }
          )
        : [];

      if (!req.headers.authorization && !req.headers.cookie && req.query.me !== '1') {
        res.set('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
      }
      res.json({
        id: user._id,
        name: stripStudentIdFromName(user.name || ""),
        ...(canViewPrivateContact ? { email: user.email, idNumber: user.idNumber || "", phone: user.phone || "" } : {}),
        major: user.major || "",
        batch: user.batch || "",
        role: user.role || "member",
        profileImage: user.profileImage || "",
        // The picture the profile shows, served through our own route. Empty for a member
        // with neither an app photo nor a stored Chess.com face, so the placeholder path
        // is exactly what it was for everyone else.
        avatarUrl: memberPhotoUrl(user),
        fideRating: user.fideRating || 0,
        fideId: isOwner ? user.fideId || "" : "",
        chessComRating: getLinkedChessComRating(user),
        chessComRapidRating: user.chessComProfileLinked ? user.chessComRapidRating || 0 : 0,
        chessComBlitzRating: user.chessComProfileLinked ? user.chessComBlitzRating || 0 : 0,
        chessComBulletRating: user.chessComProfileLinked ? user.chessComBulletRating || 0 : 0,
        chessComUsername: user.chessComProfileLinked ? user.chessComUsername || "" : "",
        lichessRating: getLinkedLichessRating(user),
        lichessRapidRating: user.lichessUserId ? user.lichessRapidRating || 0 : 0,
        lichessBlitzRating: user.lichessUserId ? user.lichessBlitzRating || 0 : 0,
        lichessBulletRating: user.lichessUserId ? user.lichessBulletRating || 0 : 0,
        lichessUsername: user.lichessUserId ? user.lichessUsername || "" : "",
        chessTitle: user.chessTitle || "",
        favOpening: user.favOpening || "",
        bio: user.bio || "",
        playstyle: user.playstyle || "",
        linkedHistoricalName: user.linkedHistoricalName || "",
        verified: user.verified || false,
        googleConnected: isOwner && Boolean(user.googleId),
        chessComProfileLinked: Boolean(user.chessComProfileLinked),
        chessComRatingType: user.chessComProfileLinked ? user.chessComRatingType || "" : "",
        lichessProfileLinked: Boolean(user.lichessUserId),
        lichessRatingType: user.lichessUserId ? user.lichessRatingType || "" : "",
        cheers: user.cheers || 0,
        xpPoints: user.xpPoints || 0,
        level: Math.floor(Math.sqrt((user.xpPoints || 0) / 100)) + 1,
        createdAt: user.createdAt || null,
        followersCount: Math.max(followersList.length, (user.followers || []).length),
        followingCount: Math.max(followingList.length, (user.following || []).length),
        followers: [],
        following: [],
        followersList: followersList.map((member) => toPublicNetworkUser({ ...member, profileImage: memberPhotoUrl(member) })),
        followingList: followingList.map((member) => toPublicNetworkUser({ ...member, profileImage: memberPhotoUrl(member) })),
        challenges: isOwner ? (user.challenges || []).map(challenge => {
          const safeChallenge = challenge.toObject ? challenge.toObject() : { ...challenge };
          delete safeChallenge.fromEmail;
          return safeChallenge;
        }) : [],
        availability: Array.isArray(user.availability) ? user.availability : [],
        clubRoles: user.clubRoles || [],
        isFollowing,
        followsViewer
      });
    } catch (error) {
      res.status(500).json({ error: 'Server error fetching user profile' });
    }
  });

  // GET: Fetch network (followers and following) with full user objects
  app.get('/api/users/:email/network', async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser || String(req.params.email).toLowerCase() !== 'me') {
        return res.status(403).json({ error: 'You can only access your own network.' });
      }
      const cleanEmail = requestUser.email.trim().toLowerCase();
      const user = await User.findOne({ email: new RegExp(`^${cleanEmail}$`, 'i') });
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      const followerEmails = (user.followers || []).map(e => e.toLowerCase());
      const followingEmails = (user.following || []).map(e => e.toLowerCase());

      const followers = followerEmails.length > 0
        ? await User.find(
            { email: { $in: followerEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
            { name: 1, email: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, followers: 1, following: 1 }
          )
        : [];

      const following = followingEmails.length > 0
        ? await User.find(
            { email: { $in: followingEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
            { name: 1, email: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, followers: 1, following: 1 }
          )
        : [];

      res.json({ followers: followers.map(toPublicNetworkUser), following: following.map(toPublicNetworkUser) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch network' });
    }
  });

  // POST: Follow or Unfollow a player
  app.post('/api/users/follow', express.json(), async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser) return res.status(401).json({ error: 'Sign in to follow a member.' });
      const targetUserId = String(req.body.targetUserId || '');
      if (!mongoose.isValidObjectId(targetUserId)) return res.status(400).json({ error: 'A valid target user is required.' });
      const followerUser = await User.findById(requestUser._id);
      const targetUser = await User.findById(targetUserId);
      const cleanFollower = String(requestUser.email).trim().toLowerCase();
      const cleanTarget = String(targetUser?.email || '').trim().toLowerCase();
      if (!cleanTarget) return res.status(404).json({ error: 'Target member not found.' });
      if (String(targetUser._id) === String(followerUser._id)) return res.status(400).json({ error: 'Cannot follow yourself' });

      if (!targetUser || !followerUser) {
        return res.status(404).json({ error: 'One or both users not found in club directory' });
      }

      const isFollowing = (targetUser.followers || []).some(f => (f || '').trim().toLowerCase() === cleanFollower) ||
                          (followerUser.following || []).some(f => (f || '').trim().toLowerCase() === cleanTarget);

      if (isFollowing) {
        // Unfollow: sanitize both arrays cleanly
        const newTargetFollowers = (targetUser.followers || []).filter(f => (f || '').trim().toLowerCase() !== cleanFollower);
        const newFollowerFollowing = (followerUser.following || []).filter(f => (f || '').trim().toLowerCase() !== cleanTarget);
        await User.updateOne({ _id: targetUser._id }, { $set: { followers: newTargetFollowers } });
        await User.updateOne({ _id: followerUser._id }, { $set: { following: newFollowerFollowing } });

        return res.json({
          success: true,
          isFollowing: false,
          followersCount: newTargetFollowers.length,
          message: `Unfollowed ${targetUser.name || cleanTarget}`
        });
      } else {
        // Follow: ensure unique lowercased emails in both arrays
        const newTargetFollowers = Array.from(new Set([...(targetUser.followers || []).map(f => (f || '').trim().toLowerCase()).filter(Boolean), cleanFollower]));
        const newFollowerFollowing = Array.from(new Set([...(followerUser.following || []).map(f => (f || '').trim().toLowerCase()).filter(Boolean), cleanTarget]));
        await User.updateOne({ _id: targetUser._id }, { $set: { followers: newTargetFollowers } });
        const updatedFollower = await User.findOneAndUpdate({ _id: followerUser._id }, { $set: { following: newFollowerFollowing }, $inc: { xpPoints: 2 } }, { new: true });

        // Notify the target that someone followed them
        await createNotification({
          recipientEmail: cleanTarget,
          type: 'follow',
          actorName: followerUser.name || cleanFollower,
          actorEmail: cleanFollower,
          actorAvatar: followerUser.profileImage || '',
          message: `${followerUser.name || cleanFollower} started following you`,
          link: `/profile?email=${encodeURIComponent(cleanFollower)}`
        });

        return res.json({
          success: true,
          isFollowing: true,
          followersCount: newTargetFollowers.length,
          xpPoints: updatedFollower?.xpPoints || followerUser.xpPoints || 2,
          level: Math.floor(Math.sqrt((updatedFollower?.xpPoints || 2) / 100)) + 1,
          message: `Now following ${targetUser.name || cleanTarget}`
        });
      }
    } catch (err) {
      res.status(500).json({ error: 'Failed to update follow status' });
    }
  });

  // POST: Cheer for a player (increment their cheer count + optional notification)
  app.post('/api/users/cheer', express.json(), async (req, res) => {
    try {
      const { targetEmail, targetName, cheererName, targetUserId } = req.body;
      if (!targetUserId && !targetEmail && !targetName) return res.status(400).json({ error: 'A target member is required.' });

      let query = null;
      if (targetUserId && mongoose.isValidObjectId(String(targetUserId))) {
        query = { _id: targetUserId };
      } else if (targetEmail) {
        const cleanTarget = targetEmail.trim().toLowerCase();
        query = { email: new RegExp(`^${cleanTarget.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') };
      } else if (targetName) {
        const cleanName = targetName.trim();
        query = { name: new RegExp(`^${cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') };
      }

      let updatedUser = await User.findOneAndUpdate(
        query,
        { $inc: { cheers: 1 } },
        { returnDocument: 'after' }
      );

      // If query by email failed but targetName was also provided, try targetName
      if (!updatedUser && targetEmail && targetName) {
        const cleanName = targetName.trim();
        updatedUser = await User.findOneAndUpdate(
          { name: new RegExp(`^${cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
          { $inc: { cheers: 1 } },
          { returnDocument: 'after' }
        );
      }

      if (!updatedUser) return res.status(404).json({ error: 'User not found' });

      const requestUser = await getVerifiedRequestUser(req);
      const cheererEmail = requestUser?.email || '';
      const cleanTargetEmail = updatedUser.email ? updatedUser.email.toLowerCase() : '';
      let cheererXp = null;
      if (cheererEmail && cleanTargetEmail && cheererEmail.toLowerCase().trim() !== cleanTargetEmail) {
        cheererXp = await User.findOneAndUpdate(
          { email: new RegExp(`^${cheererEmail.trim().toLowerCase().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
          { $inc: { xpPoints: 1 } },
          { new: true }
        );
      }

      // Optional: notify the person being cheered
      if (cheererEmail && cleanTargetEmail && cheererEmail.toLowerCase() !== cleanTargetEmail) {
        await createNotification({
          recipientEmail: cleanTargetEmail,
          type: 'system',
          actorName: cheererName || cheererEmail,
          actorEmail: cheererEmail.toLowerCase(),
          actorAvatar: '',
          message: `${cheererName || cheererEmail} cheered for you! 👏`,
          link: `/profile?email=${encodeURIComponent(cheererEmail.toLowerCase())}`
        });
      }

      res.json({ success: true, cheers: updatedUser.cheers || 0, xpPoints: cheererXp?.xpPoints });
    } catch (err) {
      res.status(500).json({ error: 'Failed to cheer' });
    }
  });
}

function registerProfileWriteRoutes(app, deps) {
  const {
    User, bcrypt, getVerifiedRequestUser, userHasCapability, clearCache,
    memberPhotoUrl, memberPhotoVersion, appendRatingSnapshotIfChanged,
    applyNameChangeEverywhere, getLinkedChessComRating, getLinkedLichessRating
  } = deps;
  // Helper function to update profile fields
  const updateProfileHandler = async (req, res) => {
    try {
      const {
        email,
        name,
        phone,
        idNumber,
        major,
        batch,
        fideRating,
        fideId,
        chessTitle,
        favOpening,
        bio,
        playstyle,
        linkedHistoricalName,
        availability,
        password
      } = req.body;

      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser) return res.status(401).json({ error: 'Sign in to update your profile.' });
      if (email && String(email).trim().toLowerCase() !== requestUser.email.trim().toLowerCase()) {
        return res.status(403).json({ error: 'You can only update your own profile.' });
      }
      const cleanEmail = requestUser.email.trim();
      const updateFields = {};
      if (name !== undefined) updateFields.name = name;
      if (phone !== undefined) updateFields.phone = phone;
      if (idNumber !== undefined) updateFields.idNumber = idNumber;
      if (major !== undefined) updateFields.major = major;
      if (batch !== undefined) updateFields.batch = batch;
      if (fideRating !== undefined) updateFields.fideRating = Number(fideRating) || 0;
      if (fideId !== undefined) updateFields.fideId = fideId;
      if (chessTitle !== undefined) updateFields.chessTitle = chessTitle;
      if (favOpening !== undefined) updateFields.favOpening = favOpening;
      if (bio !== undefined) updateFields.bio = bio;
      if (playstyle !== undefined) updateFields.playstyle = playstyle;
      if (linkedHistoricalName !== undefined) updateFields.linkedHistoricalName = linkedHistoricalName;
      if (Array.isArray(availability)) updateFields.availability = availability;

      if (password && password.trim().length > 0) {
        updateFields.password = await bcrypt.hash(password.trim(), 10);
      }

      const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
      const existingUser = await User.findOne({ email: emailRegex });
      if (!existingUser) {
        return res.status(404).json({ error: 'User account not found. Please register first.' });
      }
      appendRatingSnapshotIfChanged(existingUser, updateFields, 'profile_update');

      const user = await User.findOneAndUpdate(
        { email: emailRegex },
        { $set: updateFields },
        { returnDocument: 'after' }
      );

      if (!user) {
        return res.status(404).json({ error: 'User account not found. Please register first.' });
      }

      let renameWarning = '';
      if (name !== undefined && existingUser?.name && name !== existingUser.name) {
        try {
          await applyNameChangeEverywhere(existingUser.name, name, user.email);
        } catch (renameError) {
          console.error('profile update: name could not be propagated:', renameError.message);
          renameWarning = ' Your name was saved, but tournament records still show the old one; please retry.';
        }
      }

      res.json({
        message: `Profile updated successfully${renameWarning}`,
        user: {
          name: user.name || "",
          email: user.email,
          idNumber: user.idNumber || "",
          phone: user.phone || "",
          major: user.major || "",
          batch: user.batch || "",
          role: user.role || "member",
          profileImage: user.profileImage || "",
          fideRating: user.fideRating || 0,
          fideId: user.fideId || "",
          chessComRating: getLinkedChessComRating(user),
          chessComUsername: user.chessComProfileLinked ? user.chessComUsername || "" : "",
          lichessRating: getLinkedLichessRating(user),
          lichessUsername: user.lichessUserId ? user.lichessUsername || "" : "",
          chessTitle: user.chessTitle || "",
          favOpening: user.favOpening || "",
          bio: user.bio || "",
          playstyle: user.playstyle || "",
          linkedHistoricalName: user.linkedHistoricalName || "",
          availability: user.availability || []
        }
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update profile' });
    }
  };

  // PUT & POST profile updates
  app.put('/api/profile', express.json(), updateProfileHandler);
  app.post('/api/profile', express.json(), updateProfileHandler);
  app.post('/api/profile/update', express.json(), updateProfileHandler);

  // GET: Fetch player availability
  app.get('/api/users/:email/availability', async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser || String(req.params.email).toLowerCase() !== 'me') {
        return res.status(403).json({ error: 'You can only view your own availability.' });
      }
      const cleanEmail = requestUser.email.trim();
      const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
      const user = await User.findOne({ email: emailRegex }).select('name email availability');
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
      res.json({ name: user.name, availability: user.availability || [] });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch availability' });
    }
  });

  // POST & PUT: Update player availability
  const updateAvailabilityHandler = async (req, res) => {
    try {
      const { email, availability } = req.body;
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser) {
        return res.status(401).json({ error: 'Please sign in again to update your availability.' });
      }
      if (email && requestUser.email.trim().toLowerCase() !== String(email).trim().toLowerCase()) {
        return res.status(403).json({ error: 'You can only update your own availability.' });
      }
      if (!Array.isArray(availability)) return res.status(400).json({ error: 'Availability must be an array of time slots' });

      const user = await User.findByIdAndUpdate(
        requestUser._id,
        { $set: { availability } },
        { returnDocument: 'after' }
      );
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
      res.json({ message: 'Availability updated successfully', availability: user.availability || [] });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update availability' });
    }
  };

  app.get('/api/users/me/availability', async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
      const user = await User.findById(requestUser._id).select('availability').lean();
      return res.json({ availability: Array.isArray(user?.availability) ? user.availability : [] });
    } catch (error) {
      return res.status(500).json({ error: 'Failed to load availability' });
    }
  });

  app.post('/api/users/availability', express.json(), updateAvailabilityHandler);
  app.put('/api/users/availability', express.json(), updateAvailabilityHandler);

  // PUT & POST: Update user profile image (base64 or URL).
  // Authorization: any signed-in user may update their own photo.
  // The executive (and the ADMIN_EMAILS accounts) may also update another member's
  // photo — the admin "Change Member Photo" button depends on this rule, so denying it
  // there would silently break the UI.
  const updateProfileImageHandler = async (req, res) => {
    try {
      const { email, profileImage } = req.body;
      if (!email) return res.status(400).json({ error: 'Email is required' });
      const requestUser = await getVerifiedRequestUser(req);
      if (!requestUser) {
        if (!req.headers.authorization) {
          return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
        }
        return res.status(401).json({ error: 'The signed-in account could not be verified.' });
      }

      const requesterEmail = String(requestUser.email || '').trim().toLowerCase();
      const targetEmail = String(email || '').trim().toLowerCase();
      const isSelf = requesterEmail === targetEmail;
      const isPlatformAdmin = userHasCapability(requestUser, 'members.admin');

      if (!isSelf && !isPlatformAdmin) {
        return res.status(403).json({ error: 'You can only update your own profile image.' });
      }

      const emailRegex = new RegExp(`^${targetEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');

      const user = await User.findOneAndUpdate(
        { email: emailRegex },
        { $set: { profileImage, photoUpdatedAt: new Date() } },
        { returnDocument: 'after' }
      );

      if (!user) {
        return res.status(404).json({ error: 'User account not found' });
      }

      // Every cached list that carries this member's face has to let go of it, and the
      // photo URL's version changes with the picture so the image cache misses too.
      clearCache();

      res.json({
        message: 'Profile image updated successfully',
        profileImage: user.profileImage,
        photoUrl: memberPhotoUrl(user),
        photoVersion: memberPhotoVersion(user)
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update profile image' });
    }
  };

  app.put('/api/profile/image', express.json({limit: '15mb'}), updateProfileImageHandler);
  app.post('/api/profile/image', express.json({limit: '15mb'}), updateProfileImageHandler);
}

module.exports = { registerProfileReadRoutes, registerProfileWriteRoutes };
