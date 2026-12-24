// How a notification reads and where it points. Shared by the header bell and the
// /notifications page so the two never describe the same row differently.

const ICONS = {
  winner: '👑',
  follow: '🤝',
  tournament_join: '🏆',
  tournament_start: '🚀',
  broadcast: '📢',
  general: '🎖️',
  system: '🔔',
  direct_message: '✉️'
};

export const notificationIcon = (type) => ICONS[type] || '♟️';

export const relativeTime = (dateStr) => {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  if (Number.isNaN(diff)) return '';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  return new Date(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const firstSentence = (message) => {
  const text = String(message || '').replace(/\s+/g, ' ').trim();
  const cut = text.match(/^(.{1,120}?[.!?])\s+/u);
  return (cut ? cut[1] : text).replace(/^[^\p{L}\p{N}]+/u, '').replace(/[.!?]+$/u, '');
};

// The server stores title and body. Older rows carry only a message, and the API fills the
// two fields in; this is the last resort for a row that still has neither.
export const notificationTitle = (n) => n.title || firstSentence(n.message) || 'Notification';

export const notificationBody = (n) => {
  if (n.body) return n.body;
  if (!n.title) return '';
  const text = String(n.message || '').replace(/\s+/g, ' ').trim();
  return text.startsWith(n.title) ? text.slice(n.title.length).replace(/^[\s:·.!?-]+/u, '') : '';
};

export const destinationLabel = (link) => {
  if (!link || link === '/' || link === '#' || String(link).trim() === '') return null;
  const l = String(link).toLowerCase();
  if (l.includes('tournament')) return 'View tournaments';
  if (l.includes('puzzle')) return 'Solve puzzles';
  if (l.includes('profile')) return 'View profile';
  if (l.includes('community')) return 'View community';
  if (l.includes('calendar')) return 'View calendar';
  if (l.includes('history')) return 'View history';
  if (l.includes('clubroles')) return 'View club roles';
  if (l.includes('contact') || l.includes('inquiries')) return 'View inquiries';
  return 'Open related page';
};

// Today / Yesterday / Earlier is the only grouping the data supports without extra work.
export const dayGroupLabel = (dateStr) => {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return 'Earlier';
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  if (date >= startOfToday) return 'Today';
  const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
  if (date >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
};

export const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');
