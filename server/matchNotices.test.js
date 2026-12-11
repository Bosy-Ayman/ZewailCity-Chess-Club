const test = require('node:test');
const assert = require('node:assert/strict');
const { planFixtureNotice, correctionNoticeKey } = require('./matchNotices');

const board = { white: 'Farah Ahmed', black: 'Raphael Robeir', result: 'Pending' };

test('a first save announces the board once', () => {
  const plan = planFixtureNotice({ ...board, alreadyNotified: false, previousTime: '', nextTime: 'Dec 13, 2:00 PM' });
  assert.equal(plan.notice, 'alert');
  assert.equal(plan.resetReminder, false);
});

test('saving the same fixture again sends nothing', () => {
  const plan = planFixtureNotice({ ...board, alreadyNotified: true, previousTime: 'Dec 13, 2:00 PM', nextTime: 'Dec 13, 2:00 PM' });
  assert.equal(plan.notice, 'none');
});

test('a time change after the notice went out is one correction, and the old reminder is dropped', () => {
  const plan = planFixtureNotice({ ...board, alreadyNotified: true, previousTime: 'Dec 13, 2:00 PM', nextTime: 'Dec 13, 4:30 PM' });
  assert.equal(plan.notice, 'correction');
  assert.equal(plan.resetReminder, true);
  assert.equal(plan.supersedePending, true);
});

test('each new time gets its own single correction', () => {
  const identity = '2|main||farah ahmed|raphael robeir';
  assert.notEqual(
    correctionNoticeKey(identity, 'Dec 13, 4:30 PM'),
    correctionNoticeKey(identity, 'Dec 13, 6:00 PM')
  );
  assert.equal(
    correctionNoticeKey(identity, 'Dec 13, 4:30 PM'),
    correctionNoticeKey(identity, ' Dec 13, 4:30 PM ')
  );
});

test('a board with a placeholder slot is never announced', () => {
  for (const slot of ['BYE', 'TBD', 'Winner of R1-M1']) {
    const plan = planFixtureNotice({ white: slot, black: 'Raphael Robeir', result: 'Pending', alreadyNotified: false, nextTime: 'Dec 13, 2:00 PM' });
    assert.equal(plan.notice, 'none');
  }
});

test('a decided board is not announced or corrected', () => {
  const plan = planFixtureNotice({ ...board, result: '2-0', alreadyNotified: true, previousTime: 'Dec 13, 2:00 PM', nextTime: 'Dec 13, 5:00 PM' });
  assert.equal(plan.notice, 'none');
  assert.equal(plan.resetReminder, true);
});

// The case that started this: one board saved four times with four different times.
// It must produce one announcement and one correction per new time, never four notices.
test('a board saved four times with three different times sends one notice and three corrections', () => {
  const times = ['Dec 13, 2:00 PM', 'Dec 13, 2:00 PM', 'Dec 13, 3:00 PM', 'Dec 13, 4:30 PM', 'Dec 13, 4:30 PM'];
  let notified = false;
  const sent = [];
  let previousTime = '';
  for (const nextTime of times) {
    const plan = planFixtureNotice({ ...board, alreadyNotified: notified, previousTime, nextTime });
    if (plan.notice === 'alert') notified = true;
    if (plan.notice !== 'none') sent.push(plan.notice);
    previousTime = nextTime;
  }
  assert.deepEqual(sent, ['alert', 'correction', 'correction']);
  assert.equal(sent.filter(item => item === 'alert').length, 1);
});
