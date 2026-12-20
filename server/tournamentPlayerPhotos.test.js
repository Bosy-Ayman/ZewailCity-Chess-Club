// A face must not appear on the tournament page and go missing from the bracket picture.
// These tests pin the rule that decides which member picture belongs to which bracket name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { collectRegistrationIndex, buildPlayerAvatarMap } = require('./tournamentPlayerPhotos');

const photoOf = (user) => (user && user.photo) || '';

test('a member registered under a different name still gets their photo', () => {
  const registrations = [{ email: 'john@zc.test', name: 'John' }];
  const { registrationEmails, registrationNamesByEmail } = collectRegistrationIndex(registrations);
  const users = [{ name: 'John Ossama', email: 'john@zc.test', photo: '/api/members/1/photo' }];

  const { avatars, usersByName } = buildPlayerAvatarMap({
    users,
    nameArray: ['John'],
    registrationEmails,
    registrationNamesByEmail,
    memberPhotoUrl: photoOf
  });

  assert.equal(avatars['John'], '/api/members/1/photo');
  assert.equal(avatars['John Ossama'], '/api/members/1/photo');
  assert.equal(usersByName.get('john').name, 'John Ossama');
});

test('an exact name is matched without any registration record', () => {
  const users = [{ name: 'Farah Ahmed', email: 'farah@zc.test', photo: '/api/members/2/photo' }];
  const { avatars } = buildPlayerAvatarMap({
    users,
    nameArray: ['Farah Ahmed'],
    memberPhotoUrl: photoOf
  });
  assert.equal(avatars['Farah Ahmed'], '/api/members/2/photo');
});

test('a member without a photo is not given one', () => {
  const users = [{ name: 'Kamel Ahmed Mohamed', email: 'kamel@zc.test', photo: '' }];
  const { avatars, usersByName } = buildPlayerAvatarMap({
    users,
    nameArray: ['Kamel Ahmed Mohamed'],
    memberPhotoUrl: photoOf
  });
  assert.equal(avatars['Kamel Ahmed Mohamed'], undefined);
  assert.equal(usersByName.get('kamel ahmed mohamed').name, 'Kamel Ahmed Mohamed');
});

test('when two accounts share a name, the one registered for this tournament owns it', () => {
  const registrations = [{ email: 'real@zc.test', name: 'Farah Ahmed' }];
  const { registrationEmails, registrationNamesByEmail } = collectRegistrationIndex(registrations);
  const users = [
    { name: 'Farah Ahmed', email: 'real@zc.test', photo: '/api/members/real/photo' },
    { name: 'Farah Ahmed', email: 'other@zc.test', photo: '/api/members/other/photo' }
  ];

  const { avatars } = buildPlayerAvatarMap({
    users,
    nameArray: ['Farah Ahmed'],
    registrationEmails,
    registrationNamesByEmail,
    memberPhotoUrl: photoOf
  });

  assert.equal(avatars['Farah Ahmed'], '/api/members/real/photo');
});

test('every registration email is collected once, with its names', () => {
  const index = collectRegistrationIndex([
    { email: 'A@zc.test', name: 'First Name' },
    { email: 'a@zc.test', name: 'Second Name' },
    { email: '', name: 'No Email' }
  ]);
  assert.equal(index.registrationEmails.size, 1);
  assert.deepEqual(index.registrationNamesByEmail.get('a@zc.test'), ['First Name', 'Second Name']);
});

test('a name shared by two accounts is answered by the one that has a photo', () => {
  const users = [
    { name: 'Farah Ahmed', email: 'old@zc.test', photo: '' },
    { name: 'Farah Ahmed', email: 'new@zc.test', photo: '/api/members/new/photo' }
  ];
  const { avatars, findPhotoUser } = buildPlayerAvatarMap({
    users,
    nameArray: ['Farah Ahmed'],
    memberPhotoUrl: photoOf
  });
  assert.equal(avatars['Farah Ahmed'], '/api/members/new/photo');
  assert.equal(findPhotoUser('Farah Ahmed').email, 'new@zc.test');
  assert.equal(findPhotoUser('Nobody Here'), null);
});

test('a name stored with a suffix still finds the member picture', () => {
  const users = [{ name: 'Youssef Mohamed 20230123', email: 'y@zc.test', photo: '/api/members/y/photo' }];
  const { findPhotoUser } = buildPlayerAvatarMap({
    users,
    nameArray: ['Youssef Mohamed'],
    memberPhotoUrl: photoOf
  });
  assert.equal(findPhotoUser('Youssef Mohamed').email, 'y@zc.test');
  // A different name must not borrow it.
  assert.equal(findPhotoUser('Youssef Nassar'), null);
});

test('a title in front of the name does not lose the picture', () => {
  const users = [{ name: 'Ahmed El Deeb', email: 'deeb@zc.test', photo: '/api/members/deeb/photo' }];
  const { findPhotoUser } = buildPlayerAvatarMap({
    users,
    nameArray: ['Dr Ahmed El Deeb'],
    memberPhotoUrl: photoOf
  });
  assert.equal(findPhotoUser('Dr Ahmed El Deeb').email, 'deeb@zc.test');
  assert.equal(findPhotoUser('Ahmed El Deeb').email, 'deeb@zc.test');
});
