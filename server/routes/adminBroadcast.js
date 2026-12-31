// Admin broadcast: the in-app notice an admin sends to members, and the log of what went out.
//
// Moved out of server.js unchanged: same paths, same capability gates, same response shape.

const express = require('express');

// A broadcast used to send every email inside the request, one member at a time. For a club
// of a hundred and thirty that is minutes of work behind a button that gives up long before
// it finishes, so the request died while the send carried on. It now raises the in-app
// notices (one insert), hands the emails to the existing queue, writes the log and answers:
// the cron drains the queue with the daily cap and the unsubscribe rules applied.
const preferenceBlocksBroadcast = (preference) => {
  if (!preference) return false;
  if (preference.invalidAt) return true;
  if (preference.notificationsEnabled === false) return true;
  const scope = String(preference.emailScope || 'all').toLowerCase();
  // A broadcast is club news, not a match notice, so "matches only" excludes it too.
  return scope === 'none' || scope === 'matches';
};

const { emailQueueWindowMs } = require('../emailDelivery');
const { isEmailQueuePaused, setEmailQueuePaused } = require('../emailQueuePause');

function registerAdminBroadcastRoutes(app, {
  Notification, BroadcastLog, User, Tournament, requireCapability,
  getAppBaseUrl, generateClubEmailHtml, queueEmail, EmailPreference,
  EmailQueueJob, processEmailQueue, getDailyEmailCap
}) {
  // What is waiting to go out, and the button that sends it now instead of waiting for the
  // daily cron. Both read the same queue the cron drains, so pressing the button cannot send
  // anything twice: a job is claimed atomically before it is sent.
  app.get('/api/admin/email-queue', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const maxAgeMs = emailQueueWindowMs();
      const cutoff = new Date(Date.now() - maxAgeMs);
      const [queued, failed, pastCutoff, oldest] = await Promise.all([
        EmailQueueJob.countDocuments({ state: 'queued' }),
        EmailQueueJob.countDocuments({ state: 'failed' }),
        EmailQueueJob.countDocuments({ state: 'queued', createdAt: { $lt: cutoff } }),
        EmailQueueJob.findOne({ state: 'queued' }).sort({ createdAt: 1 }).select('createdAt').lean()
      ]);
      const oldestAt = oldest && oldest.createdAt ? new Date(oldest.createdAt) : null;
      return res.json({
        paused: isEmailQueuePaused(),
        queued,
        failed,
        // What the next drain will do with this queue, before anyone presses anything.
        pastCutoff,
        willSend: Math.max(0, queued - pastCutoff),
        windowHours: Math.round(maxAgeMs / 3600000),
        oldestQueuedAt: oldestAt ? oldestAt.toISOString() : null,
        oldestAgeHours: oldestAt ? Math.round((Date.now() - oldestAt.getTime()) / 3600000) : null,
        dailyCap: getDailyEmailCap()
      });
    } catch (error) {
      console.error('Email queue read failed:', error.message);
      return res.status(500).json({ error: 'Could not read the email queue.' });
    }
  });

  // The explicit cleanup, separate from sending: it expires the backlog and reports what is
  // left to send, and it never sends anything itself. The preview is the GET above, so nothing
  // is written until an admin has read "X will be expired, Y will send" and pressed confirm.
  // What is actually in the queue, read-only: by subject and type, by the hour it was created,
  // and any recipient that would get the same subject more than once. Written after a backlog
  // nobody could see turned out to hold weeks of old mail.
  app.get('/api/admin/email-queue/breakdown', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const [bySubject, byHour, duplicates, total] = await Promise.all([
        EmailQueueJob.aggregate([
          { $match: { state: 'queued' } },
          { $group: {
            _id: { subject: '$payload.subject', type: '$payload.emailType' },
            count: { $sum: 1 },
            oldest: { $min: '$createdAt' },
            newest: { $max: '$createdAt' }
          } },
          { $sort: { count: -1 } },
          { $limit: 20 }
        ]),
        EmailQueueJob.aggregate([
          { $match: { state: 'queued' } },
          { $group: {
            _id: { $dateToString: { format: '%Y-%m-%d %H:00', date: '$createdAt', timezone: 'Africa/Cairo' } },
            count: { $sum: 1 }
          } },
          { $sort: { _id: 1 } }
        ]),
        EmailQueueJob.aggregate([
          { $match: { state: 'queued' } },
          { $group: { _id: { to: '$payload.to', subject: '$payload.subject' }, count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 20 }
        ]),
        EmailQueueJob.countDocuments({ state: 'queued' })
      ]);
      return res.json({
        total,
        bySubject: bySubject.map((row) => ({
          subject: row._id.subject || '(no subject)',
          type: row._id.type || '(no type)',
          count: row.count,
          oldest: row.oldest,
          newest: row.newest
        })),
        byHour: byHour.map((row) => ({ hour: row._id, count: row.count })),
        duplicates: duplicates.map((row) => ({ to: row._id.to, subject: row._id.subject, count: row.count })),
        duplicateRecipients: duplicates.length
      });
    } catch (error) {
      console.error('Email queue breakdown failed:', error.message);
      return res.status(500).json({ error: 'Could not read the queue breakdown.' });
    }
  });

  app.post('/api/admin/email-queue/expire', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const { expireStaleQueueJobs } = require('../emailDelivery');
      const { expired, cutoff } = await expireStaleQueueJobs({ EmailQueueJob });
      const queued = await EmailQueueJob.countDocuments({ state: 'queued' });
      return res.json({ expired, cutoff: cutoff.toISOString(), queued });
    } catch (error) {
      console.error('Email queue expire failed:', error.message);
      return res.status(500).json({ error: 'Could not expire the stale emails.' });
    }
  });

  // The champion mail that went out hours ago: members already saw it in the app, and it must
  // not land next to a New Year message.
  const CHAMPION_MAIL = /champion crowned/i;

  // What the cleanup would do, read-only. Same numbers the confirm will act on.
  const planQueueCleanup = async () => {
    const queued = await EmailQueueJob.find({ state: 'queued' }).select('payload subject createdAt').lean();
    const champion = queued.filter((job) => CHAMPION_MAIL.test(String(job.payload && job.payload.subject || '')));
    const rest = queued.filter((job) => !CHAMPION_MAIL.test(String(job.payload && job.payload.subject || '')));
    // One job per recipient per subject: keep the newest, expire the older ones.
    const newestByKey = new Map();
    rest.forEach((job) => {
      const key = `${String(job.payload && job.payload.to || '').toLowerCase()}|${String(job.payload && job.payload.subject || '')}`;
      const held = newestByKey.get(key);
      if (!held || new Date(job.createdAt) > new Date(held.createdAt)) newestByKey.set(key, job);
    });
    const keepIds = new Set(Array.from(newestByKey.values()).map((job) => String(job._id)));
    const duplicates = rest.filter((job) => !keepIds.has(String(job._id)));
    return { champion, duplicates, keep: Array.from(newestByKey.values()) };
  };

  app.get('/api/admin/email-queue/cleanup', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const plan = await planQueueCleanup();
      return res.json({
        paused: isEmailQueuePaused(),
        queued: plan.champion.length + plan.duplicates.length + plan.keep.length,
        expireChampion: plan.champion.length,
        expireDuplicates: plan.duplicates.length,
        willSend: plan.keep.length,
        duplicateRecipients: plan.duplicates.length
      });
    } catch (error) {
      console.error('Email queue cleanup preview failed:', error.message);
      return res.status(500).json({ error: 'Could not read the cleanup plan.' });
    }
  });

  app.post('/api/admin/email-queue/cleanup', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const plan = await planQueueCleanup();
      const championIds = plan.champion.map((job) => job._id);
      const duplicateIds = plan.duplicates.map((job) => job._id);
      let expiredChampion = 0;
      let expiredDuplicates = 0;
      if (championIds.length) {
        const result = await EmailQueueJob.updateMany(
          { _id: { $in: championIds }, state: 'queued' },
          { $set: { state: 'failed', error: 'expired: champion mail from earlier today', lockedUntil: null } }
        );
        expiredChampion = Number(result.modifiedCount ?? result.nModified) || 0;
      }
      if (duplicateIds.length) {
        const result = await EmailQueueJob.updateMany(
          { _id: { $in: duplicateIds }, state: 'queued' },
          { $set: { state: 'failed', error: 'expired: duplicate of a newer job for the same recipient and subject', lockedUntil: null } }
        );
        expiredDuplicates = Number(result.modifiedCount ?? result.nModified) || 0;
      }
      // The switch is cleared here, not by a deploy: this is the admin saying "go".
      setEmailQueuePaused(false);
      const remaining = await EmailQueueJob.countDocuments({ state: 'queued' });
      return res.json({ expiredChampion, expiredDuplicates, remaining, paused: isEmailQueuePaused() });
    } catch (error) {
      console.error('Email queue cleanup failed:', error.message);
      return res.status(500).json({ error: 'Could not clean up the queue.' });
    }
  });

  app.post('/api/admin/email-queue/drain', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const before = await EmailQueueJob.countDocuments({ state: 'queued' });
      // One short chunk per request. The page asks again and shows the count climbing, instead of
      // holding a single request open for a minute and losing the answer when the function is
      // cut. Whatever is left stays queued and the next call carries on where this one stopped.
      // "Send now" means now: a job parked in the future by the daily ceiling or by a retry
      // backoff is brought forward, because the admin is explicitly asking for this run.
      await EmailQueueJob.updateMany(
        { state: 'queued', runAt: { $gt: new Date() } },
        { $set: { runAt: new Date() } }
      );
      const requested = Number(req.body && req.body.budgetMs);
      // Short on purpose: a round that returns quickly cannot leave her looking at a dropped
      // connection, and the page simply asks again for the next round.
      const budgetMs = Number.isFinite(requested) ? Math.min(Math.max(requested, 2000), 10000) : 5000;
      const { outcomes, expired, paused } = await processEmailQueue({ budgetMs });
      const sent = outcomes.filter((outcome) => outcome.success).length;
      const deferred = outcomes.some((outcome) => outcome.deferredForDailyCap);
      const failed = outcomes.filter((outcome) => !outcome.success && !outcome.deferredForDailyCap).length;
      const remaining = await EmailQueueJob.countDocuments({ state: 'queued' });
      return res.json({ before, sent, failed, deferred, expired, paused: Boolean(paused), remaining, budgetMs, dailyCap: getDailyEmailCap() });
    } catch (error) {
      console.error('Email queue drain failed:', error.message);
      return res.status(500).json({ error: 'Could not drain the email queue.' });
    }
  });
  app.post('/api/admin/broadcast-notification', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const { 
        adminEmail, 
        recipientType, 
        targetEmail, 
        targetTournamentId,
        title, 
        message, 
        link, 
        sendEmailNotification, 
        sendInAppNotification 
      } = req.body;

      if (!title || !message) {
        return res.status(400).json({ error: 'Title and message body are required.' });
      }

      const shouldSendInApp = sendInAppNotification !== false;
      const shouldSendEmail = sendEmailNotification !== false;
      if (!shouldSendInApp && !shouldSendEmail) {
        return res.status(400).json({ error: 'Please select at least one delivery channel (In-App Notification or Real Email).' });
      }

      let recipients = [];
      if (recipientType === 'all') {
        const allUsers = await User.find({ deactivatedAt: null }, 'name email profileImage').lean();
        recipients = allUsers;
      } else if (recipientType === 'specific') {
        if (!targetEmail) {
          return res.status(400).json({ error: 'Target email is required for direct player message.' });
        }
        const user = await User.findOne({ email: targetEmail.toLowerCase().trim() }, 'name email profileImage deactivatedAt').lean();
        if (user) {
          recipients = [user];
        } else {
          recipients = [{ email: targetEmail.toLowerCase().trim(), name: targetEmail.split('@')[0] }];
        }
      } else if (recipientType === 'tournament') {
        if (!targetTournamentId) return res.status(400).json({ error: 'Completed tournament is required for tournament-player broadcasts.' });
        const tournament = await Tournament.findById(targetTournamentId);
        if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
        if (String(tournament.status || '').toLowerCase() !== 'completed') {
          return res.status(400).json({ error: 'Feedback requests can only be sent for completed tournaments.' });
        }
        const registrationsByEmail = new Map();
        (tournament.registrations || []).forEach(registration => {
          const email = registration.email?.trim().toLowerCase();
          if (!email || String(registration.status || '').toLowerCase() === 'rejected') return;
          if (!registrationsByEmail.has(email)) registrationsByEmail.set(email, registration.name || email.split('@')[0]);
        });
        const emails = Array.from(registrationsByEmail.keys());
        const users = emails.length ? await User.find({ email: { $in: emails } }, 'name email profileImage deactivatedAt').lean() : [];
        const usersByEmail = new Map(users.map(user => [user.email?.trim().toLowerCase(), user]));
        recipients = emails.map(email => {
          const user = usersByEmail.get(email);
          return user || { email, name: registrationsByEmail.get(email), profileImage: '' };
        });
      }

      // A deactivated account gets nothing: not the bell, not the email.
      recipients = recipients.filter((recipient) => !recipient.deactivatedAt);

      if (recipients.length === 0) {
        return res.status(400).json({ error: 'No recipients found to dispatch notification.' });
      }

      let inAppCount = 0;

      // 1. In-App Notifications
      if (shouldSendInApp) {
        const notifDocs = recipients.map(r => ({
          recipientEmail: r.email.toLowerCase(),
          type: 'broadcast',
          actorName: 'ZC Chess Administration',
          actorEmail: adminEmail,
          message: `📢 ${title}: ${message.length > 90 ? message.substring(0, 90) + '...' : message}`,
          title: title,
          body: message.length > 240 ? message.substring(0, 240) + '...' : message,
          link: link || '/community',
          read: false,
          createdAt: new Date()
        }));

        if (notifDocs.length > 0) {
          await Notification.insertMany(notifDocs);
          inAppCount = notifDocs.length;
        }
      }

      // 2. Email: queued, not sent here. One preference read covers every member, so an
      // unsubscribe or a "no email" setting is honoured before anything is queued, and the
      // drain re-checks it at send time.
      let emailQueuedCount = 0;
      let emailSkippedCount = 0;
      let lastEmailError = '';
      if (shouldSendEmail && recipients.length > 0) {
        const appBaseUrl = getAppBaseUrl();
        const addresses = [...new Set(recipients.map((r) => String(r.email || '').trim().toLowerCase()).filter(Boolean))];
        let preferences = new Map();
        if (EmailPreference && addresses.length > 0) {
          const rows = await EmailPreference.find({ email: { $in: addresses } }).lean();
          preferences = new Map(rows.map((row) => [String(row.email || '').toLowerCase(), row]));
        }

        for (const r of recipients) {
          const email = String(r.email || '').trim().toLowerCase();
          if (!email) {
            emailSkippedCount += 1;
            continue;
          }
          if (preferenceBlocksBroadcast(preferences.get(email))) {
            emailSkippedCount += 1;
            continue;
          }
          const html = generateClubEmailHtml({
            title,
            recipientName: r.name,
            message,
            actionLabel: 'Open ZC Chess Club →',
            actionUrl: link || '/',
            senderName: 'ZC Chess Club Administration'
          });

          const queued = await queueEmail({
            to: email,
            subject: `[ZC Chess Club] ${title}`,
            html,
            text: `${title}\n\n${message}\n\nVisit: ${appBaseUrl}${link || '/'}`,
            emailType: 'broadcast',
            respectPreferences: true,
            preferenceEmail: email
          });

          if (queued && queued.success) {
            emailQueuedCount += 1;
          } else {
            emailSkippedCount += 1;
            lastEmailError = String((queued && queued.error) || 'Email could not be queued.');
          }
        }
      }

      // 3. Save to Broadcast / Sent Emails History Log
      try {
        await BroadcastLog.create({
          adminEmail,
          recipientType,
          targetEmail: recipientType === 'specific' ? targetEmail : '',
          tournamentId: recipientType === 'tournament' ? targetTournamentId : '',
          recipientCount: recipients.length,
          title,
          message,
          link: link || '/',
          channels: {
            inApp: shouldSendInApp,
            email: shouldSendEmail
          },
          inAppCount,
          emailCount: emailQueuedCount,
          createdAt: new Date()
        });
      } catch (logErr) {
        console.warn('Could not save BroadcastLog:', logErr.message);
      }

      // Send as much of it as this request can hold, the way a broadcast used to arrive at
      // once. The queue and the cron stay as the safety net for whatever does not fit.
      let emailSentNow = 0;
      if (emailQueuedCount > 0 && typeof processEmailQueue === 'function') {
        const drained = await processEmailQueue({ budgetMs: 8000 }).catch(() => ({ outcomes: [], expired: 0 }));
        emailSentNow = (drained.outcomes || []).filter((outcome) => outcome.success).length;
      }

      if (inAppCount === 0 && emailQueuedCount === 0) {
        return res.status(502).json({
          error: lastEmailError
            ? `Nothing could be dispatched: ${lastEmailError}`
            : 'Nothing could be dispatched. Check email delivery configuration and retry.',
          inAppCount,
          emailSuccessCount: 0,
          emailSkippedCount,
          totalRecipients: recipients.length
        });
      }

      res.json({
        success: true,
        message: `Dispatched to ${recipients.length} ${recipientType === 'tournament' ? 'tournament player(s)' : 'tactician(s)'}. ${inAppCount} in-app notification(s) raised, ${emailQueuedCount} email(s) queued to send${emailSentNow > 0 ? `, ${emailSentNow} already sent` : ''}${emailSkippedCount > 0 ? `, ${emailSkippedCount} skipped` : ''}.`,
        inAppCount,
        emailSentNow,
        emailSuccessCount: emailQueuedCount,
        emailQueuedCount,
        emailSkippedCount,
        totalRecipients: recipients.length
      });
    } catch (err) {
      console.error('Broadcast notification dispatch failed.');
      res.status(500).json({ error: 'Failed to dispatch broadcast notification' });
    }
  });

  // GET: Fetch all sent broadcasts / dispatched emails log (staff only)
  app.get('/api/admin/broadcast-logs', requireCapability('broadcast.send'), async (req, res) => {
    try {
      const logs = await BroadcastLog.find().sort({ createdAt: -1 }).limit(100);
      res.json(logs);
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch broadcast logs' });
    }
  });

  // DELETE: Delete a broadcast log record
  app.delete('/api/admin/broadcast-logs/:id', requireCapability('broadcast.delete'), async (req, res) => {
    try {
      const { id } = req.params;
      await BroadcastLog.findByIdAndDelete(id);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete broadcast log' });
    }
  });
}

module.exports = { registerAdminBroadcastRoutes, preferenceBlocksBroadcast };
