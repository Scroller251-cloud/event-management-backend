// run with: npm test  (uses a temporary data file)
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DB_FILE = path.join(os.tmpdir(), 'events-test-' + Date.now() + '.json');

const app = require('./server');
const server = app.listen(0, async () => {
  const base = `http://localhost:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: r.status, body: await r.json() };
  };
  let failed = 0;
  const check = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) failed++; };

  const adminToken = (await call('POST', '/auth/login', { email: 'admin@events.com', password: 'admin123' })).body.token;
  await call('POST', '/auth/register', { name: 'Riya', email: 'riya@x.com', password: 'secret1' });
  await call('POST', '/auth/register', { name: 'Amit', email: 'amit@x.com', password: 'secret2' });
  await call('POST', '/auth/register', { name: 'Neha', email: 'neha@x.com', password: 'secret3' });
  const riya = (await call('POST', '/auth/login', { email: 'riya@x.com', password: 'secret1' })).body.token;
  const amit = (await call('POST', '/auth/login', { email: 'amit@x.com', password: 'secret2' })).body.token;
  const neha = (await call('POST', '/auth/login', { email: 'neha@x.com', password: 'secret3' })).body.token;

  let r = await call('POST', '/auth/login', { email: 'riya@x.com', password: 'wrong' });
  check('wrong password rejected', r.status === 401);

  r = await call('POST', '/events', { title: 'No token' });
  check('create event needs login', r.status === 401);

  r = await call('POST', '/events', { title: 'Bad', date: '2035-13-45', time: '10:00', location: 'Pune', capacity: 5 }, riya);
  check('invalid date rejected', r.status === 400);

  r = await call('POST', '/events', { title: 'Tech Meetup', description: 'talks', date: '2035-05-10', time: '18:00', location: 'Pune', capacity: 2 }, riya);
  check('user creates event (pending)', r.status === 201 && r.body.status === 'pending');
  const eventId = r.body.id;

  r = await call('GET', '/events');
  check('pending event hidden from public', r.body.length === 0);

  r = await call('POST', `/events/${eventId}/register`, null, amit);
  check('cannot register for pending event', r.status === 404);

  r = await call('PATCH', `/events/${eventId}/status`, { status: 'approved' }, riya);
  check('normal user cannot approve', r.status === 403);

  r = await call('PATCH', `/events/${eventId}/status`, { status: 'approved' }, adminToken);
  check('admin approves', r.status === 200 && r.body.status === 'approved');

  r = await call('GET', '/events?location=pune');
  check('filter by location', r.body.length === 1);
  r = await call('GET', '/events?date=2035-05-10');
  check('filter by date', r.body.length === 1);
  r = await call('GET', '/events?date=2035-05-11');
  check('date filter no match', r.body.length === 0);

  r = await call('POST', `/events/${eventId}/register`, null, amit);
  check('register', r.status === 201);
  r = await call('POST', `/events/${eventId}/register`, null, amit);
  check('duplicate registration blocked', r.status === 409);
  r = await call('POST', `/events/${eventId}/register`, null, riya);
  check('second seat taken', r.status === 201);
  r = await call('POST', `/events/${eventId}/register`, null, neha);
  check('capacity full blocks registration', r.status === 400);

  r = await call('DELETE', `/events/${eventId}/register`, null, amit);
  check('cancel registration', r.status === 200);
  r = await call('POST', `/events/${eventId}/register`, null, neha);
  check('freed seat can be taken', r.status === 201);

  r = await call('GET', `/events/${eventId}/attendees`, null, neha);
  check('attendees hidden from random user', r.status === 403);
  r = await call('GET', `/events/${eventId}/attendees`, null, riya);
  check('organiser sees attendees', r.status === 200 && r.body.length === 2);

  r = await call('PUT', `/events/${eventId}`, { capacity: 1 }, riya);
  check('capacity below registered count rejected', r.status === 400);

  r = await call('DELETE', `/events/${eventId}`, null, amit);
  check('other user cannot delete event', r.status === 403);
  r = await call('DELETE', `/events/${eventId}`, null, riya);
  check('organiser deletes event', r.status === 200);

  server.close();
  fs.existsSync(process.env.DB_FILE) && fs.unlinkSync(process.env.DB_FILE);
  process.exit(failed ? 1 : 0);
});
