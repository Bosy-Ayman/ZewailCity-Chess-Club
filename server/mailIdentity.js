'use strict';

// Who the club's mail comes from, and where a reply goes.
//
// Members hit reply on match alerts, reminders and results, so the reply has to land in
// the club's real published inbox rather than wherever the From address happens to point.
// Both values live here, once, and both can be overridden by environment variables.

const DEFAULT_CLUB_REPLY_TO = 'zcchessclub@zewailcity.edu.eg';

const clubReplyToAddress = (env = process.env) =>
  String((env && env.MAIL_REPLY_TO) || DEFAULT_CLUB_REPLY_TO).trim();

const clubFromAddress = (env = process.env) => {
  const source = env || {};
  const resendConfigured = Boolean(String(source.RESEND_API_KEY || '').trim());
  if (resendConfigured) return String(source.RESEND_FROM || '').trim();
  if (source.SMTP_FROM) return String(source.SMTP_FROM).trim();
  return source.SMTP_USER ? `"Zewail City Chess Club" <${source.SMTP_USER}>` : '';
};

module.exports = { clubFromAddress, clubReplyToAddress, DEFAULT_CLUB_REPLY_TO };
