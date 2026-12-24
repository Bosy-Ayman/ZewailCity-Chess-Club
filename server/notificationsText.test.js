const test = require('node:test');
const assert = require('node:assert');
const { splitNotificationText } = require('./notificationsText');

test('a label before a colon becomes the title', () => {
  assert.deepStrictEqual(
    splitNotificationText('👑 CHAMPION CROWNED: Ahmed Elkodairy won the ZC Blitz Championship!'),
    { title: 'Champion Crowned', body: 'Ahmed Elkodairy won the ZC Blitz Championship!' }
  );
});

test('a short label with a club role stays readable', () => {
  assert.deepStrictEqual(
    splitNotificationText('✨ Club Role Update: You have been assigned PR Head by Dr. Sara.'),
    { title: 'Club Role Update', body: 'You have been assigned PR Head by Dr. Sara.' }
  );
});

test('middot separated match details split at the first dot', () => {
  assert.deepStrictEqual(
    splitNotificationText('ZC Blitz Championship · R1 · You vs Mazen · White · Board 3'),
    { title: 'ZC Blitz Championship', body: 'R1 · You vs Mazen · White · Board 3' }
  );
});

test('a two sentence message keeps the first sentence as the title', () => {
  assert.deepStrictEqual(
    splitNotificationText('🎉 Congratulations Bosy! Your application for "PR" has been accepted.'),
    { title: 'Congratulations Bosy', body: 'Your application for "PR" has been accepted.' }
  );
});

test('a single short sentence is all title', () => {
  assert.deepStrictEqual(
    splitNotificationText('Mazen Hassan started following you'),
    { title: 'Mazen Hassan started following you', body: '' }
  );
});

test('an announcement keeps the broadcast title and its text', () => {
  assert.deepStrictEqual(
    splitNotificationText('📢 Club meeting moved: Thursday 6pm in the library hall.'),
    { title: 'Club meeting moved', body: 'Thursday 6pm in the library hall.' }
  );
});

test('empty input yields empty fields rather than throwing', () => {
  assert.deepStrictEqual(splitNotificationText(''), { title: '', body: '' });
  assert.deepStrictEqual(splitNotificationText(null), { title: '', body: '' });
});

test('a long run of text with no colon or sentence break stays a title', () => {
  const { title, body } = splitNotificationText('Board change');
  assert.strictEqual(title, 'Board change');
  assert.strictEqual(body, '');
});
