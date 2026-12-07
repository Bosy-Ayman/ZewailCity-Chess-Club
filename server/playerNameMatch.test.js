const test = require('node:test');
const assert = require('node:assert');

const { namesMatch, nameMatchKey, findClosestName } = require('./playerNameMatch');

test('a repeated surname does not block the match', () => {
  assert.equal(namesMatch('Hassan Rashwan Rashwan', 'Hassan Rashwan'), true);
});

test('student ids are ignored on either side', () => {
  assert.equal(namesMatch('John Osama 202505316', 'John Osama'), true);
  assert.equal(namesMatch('Youssef Mohamed (202505316)', 'Youssef Mohamed'), true);
});

test('case, punctuation and extra spacing are ignored', () => {
  assert.equal(namesMatch('  hassan   rashwan ', 'Hassan Rashwan'), true);
  assert.equal(namesMatch('S-Youssef Mawla', 's youssef mawla'), true);
});

test('different people never match', () => {
  assert.equal(namesMatch('Hassan Rashwan', 'Mohamed Rashwan'), false);
  assert.equal(namesMatch('Youssef Mohamed', 'Youssef Mahmoud'), false);
  assert.equal(namesMatch('', 'Hassan'), false);
  assert.equal(namesMatch('202505316', '202605316'), false);
});

test('a plain nbsp or trailing dot does not break the key', () => {
  assert.equal(nameMatchKey('Hassan Rashwan.'), 'hassan rashwan');
});

test('closest name explains a failure without matching it', () => {
  assert.equal(findClosestName(['Hassan Rashwan Ahmed', 'Ali Adel'], 'Hassan Rashwan'), 'Hassan Rashwan Ahmed');
  assert.equal(findClosestName(['Ali Adel'], 'Hassan Rashwan'), null);
});