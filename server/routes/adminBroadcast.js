// Admin broadcast: the in-app notice an admin sends to members, and the log of what went out.
//
// Moved out of server.js unchanged: same paths, same capability gates, same response shape.

const express = require('express');

function registerAdminBroadcastRoutes(app, {
  Notification, BroadcastLog, User, Tournament, requireCapability,
  getAppBaseUrl, generateClubEmailHtml, deliverDirectOrQueueEmail
}) {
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
        const allUsers = await User.find({}, 'name email profileImage');
        recipients = allUsers;
      } else if (recipientType === 'specific') {
        if (!targetEmail) {
          return res.status(400).json({ error: 'Target email is required for direct player message.' });
        }
        const user = await User.findOne({ email: targetEmail.toLowerCase().trim() });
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
        const users = emails.length ? await User.find({ email: { $in: emails } }, 'name email profileImage').lean() : [];
        const usersByEmail = new Map(users.map(user => [user.email?.trim().toLowerCase(), user]));
        recipients = emails.map(email => {
          const user = usersByEmail.get(email);
          return user || { email, name: registrationsByEmail.get(email), profileImage: '' };
        });
      }

      if (recipients.length === 0) {
        return res.status(400).json({ error: 'No recipients found to dispatch notification.' });
      }

      let inAppCount = 0;
      let emailSuccessCount = 0;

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

      // 2. Email Notifications
      let lastEmailError = '';
      if (shouldSendEmail) {
        const appBaseUrl = getAppBaseUrl();
        for (const r of recipients) {
          const html = generateClubEmailHtml({
            title,
            recipientName: r.name,
            message,
            actionLabel: 'Open ZC Chess Club →',
            actionUrl: link || '/',
            senderName: 'ZC Chess Club Administration'
          });

          const mailResult = await deliverDirectOrQueueEmail({
            to: r.email,
            subject: `[ZC Chess Club] ${title}`,
            html,
            text: `${title}\n\n${message}\n\nVisit: ${appBaseUrl}${link || '/'}`
          });

          if (mailResult.sent || mailResult.simulated) {
            emailSuccessCount++;
          } else if (mailResult.error) {
            lastEmailError = mailResult.error;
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
          emailCount: emailSuccessCount,
          createdAt: new Date()
        });
      } catch (logErr) {
        console.warn('Could not save BroadcastLog:', logErr.message);
      }

      if (inAppCount === 0 && emailSuccessCount === 0) {
        return res.status(502).json({
          error: lastEmailError
            ? `No notifications were delivered: ${lastEmailError}`
            : 'No notifications were delivered. Check email delivery configuration and retry.',
          inAppCount,
          emailSuccessCount,
          totalRecipients: recipients.length
        });
      }

      res.json({
        success: true,
        message: `Dispatched successfully to ${recipients.length} ${recipientType === 'tournament' ? 'tournament player(s)' : 'tactician(s)'}! (${inAppCount} in-app notification(s), ${emailSuccessCount} email(s) sent)`,
        inAppCount,
        emailSuccessCount,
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

module.exports = { registerAdminBroadcastRoutes };
