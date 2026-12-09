const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json());

const SECRET = process.env.JWT_SECRET || 'change-this-secret';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data.json');

function load() {
  if (!fs.existsSync(DB_FILE)) {
    // one admin account is created by default, change the password after first login
    const admin = {
      id: 1, name: 'Admin', email: 'admin@events.com',
      password: bcrypt.hashSync('admin123', 8), role: 'admin'
    };
    const fresh = { users: [admin], events: [], registrations: [], nextUserId: 2, nextEventId: 1, nextRegId: 1 };
    fs.writeFileSync(DB_FILE, JSON.stringify(fresh, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function save(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---------- auth middleware ----------
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'login required' });
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch (e) {
    res.status(401).json({ error: 'invalid or expired token' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'admin access only' });
  next();
}

// reads the token if there is one, but doesn't force login
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try { req.user = jwt.verify(header.slice(7), SECRET); } catch (e) { /* ignore */ }
  }
  next();
}

// ---------- users ----------
app.post('/auth/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'name, email and password are required' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'password must be at least 6 characters' });
  }
  const db = load();
  if (db.users.find(u => u.email === email.toLowerCase())) {
    return res.status(409).json({ error: 'email already registered' });
  }
  const user = {
    id: db.nextUserId++, name, email: email.toLowerCase(),
    password: bcrypt.hashSync(password, 8), role: 'user'
  };
  db.users.push(user);
  save(db);
  res.status(201).json({ id: user.id, name: user.name, email: user.email, role: user.role });
});

app.post('/auth/login', (req, res) => {
  const { email, password } = req.body;
  const db = load();
  const user = db.users.find(u => u.email === (email || '').toLowerCase());
  if (!user || !bcrypt.compareSync(password || '', user.password)) {
    return res.status(401).json({ error: 'wrong email or password' });
  }
  const token = jwt.sign({ id: user.id, role: user.role, name: user.name }, SECRET, { expiresIn: '8h' });
  res.json({ token, role: user.role });
});

// ---------- events ----------
function validateEvent(body) {
  const { title, description, date, time, location, capacity } = body;
  if (!title || !date || !time || !location || capacity === undefined) {
    return 'title, date, time, location and capacity are required';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date))) {
    return 'date must be YYYY-MM-DD';
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return 'time must be HH:MM (24 hour)';
  }
  if (!Number.isInteger(capacity) || capacity < 1) {
    return 'capacity must be a whole number greater than 0';
  }
  return null;
}

function withCount(event, db) {
  const taken = db.registrations.filter(r => r.eventId === event.id).length;
  return { ...event, registered: taken, seatsLeft: event.capacity - taken };
}

// create event (starts as pending, admin has to approve it)
app.post('/events', auth, (req, res) => {
  const problem = validateEvent(req.body);
  if (problem) return res.status(400).json({ error: problem });
  const db = load();
  const { title, description, date, time, location, capacity } = req.body;
  const event = {
    id: db.nextEventId++, title, description: description || '', date, time, location, capacity,
    createdBy: req.user.id,
    // admins' own events don't need approval
    status: req.user.role === 'admin' ? 'approved' : 'pending'
  };
  db.events.push(event);
  save(db);
  res.status(201).json(withCount(event, db));
});

// view events: public sees approved ones only. filter with ?date= and ?location=
app.get('/events', optionalAuth, (req, res) => {
  const db = load();
  const { date, location, status } = req.query;
  let list = db.events;

  const isAdmin = req.user && req.user.role === 'admin';
  if (isAdmin && status) {
    list = list.filter(e => e.status === status);
  } else if (!isAdmin) {
    list = list.filter(e => e.status === 'approved');
  }
  if (date) list = list.filter(e => e.date === date);
  if (location) list = list.filter(e => e.location.toLowerCase().includes(location.toLowerCase()));

  list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  res.json(list.map(e => withCount(e, db)));
});

// events I created (so I can see pending/rejected ones too)
app.get('/events/mine', auth, (req, res) => {
  const db = load();
  res.json(db.events.filter(e => e.createdBy === req.user.id).map(e => withCount(e, db)));
});

app.get('/events/:id', optionalAuth, (req, res) => {
  const db = load();
  const event = db.events.find(e => e.id === Number(req.params.id));
  if (!event) return res.status(404).json({ error: 'event not found' });
  const canSee = event.status === 'approved' ||
    (req.user && (req.user.role === 'admin' || req.user.id === event.createdBy));
  if (!canSee) return res.status(404).json({ error: 'event not found' });
  res.json(withCount(event, db));
});

// update my event (owner or admin)
app.put('/events/:id', auth, (req, res) => {
  const db = load();
  const event = db.events.find(e => e.id === Number(req.params.id));
  if (!event) return res.status(404).json({ error: 'event not found' });
  if (event.createdBy !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'you can only edit your own events' });
  }
  const merged = { ...event, ...req.body };
  const problem = validateEvent(merged);
  if (problem) return res.status(400).json({ error: problem });

  const taken = db.registrations.filter(r => r.eventId === event.id).length;
  if (merged.capacity < taken) {
    return res.status(400).json({ error: `${taken} people already registered, capacity can't go below that` });
  }
  ['title', 'description', 'date', 'time', 'location', 'capacity'].forEach(k => { event[k] = merged[k]; });
  // an edit by a normal user sends the event back for approval
  if (req.user.role !== 'admin') event.status = 'pending';
  save(db);
  res.json(withCount(event, db));
});

app.delete('/events/:id', auth, (req, res) => {
  const db = load();
  const index = db.events.findIndex(e => e.id === Number(req.params.id));
  if (index === -1) return res.status(404).json({ error: 'event not found' });
  const event = db.events[index];
  if (event.createdBy !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'you can only delete your own events' });
  }
  db.events.splice(index, 1);
  db.registrations = db.registrations.filter(r => r.eventId !== event.id);
  save(db);
  res.json({ message: 'event deleted' });
});

// ---------- admin approval ----------
app.patch('/events/:id/status', auth, adminOnly, (req, res) => {
  const { status } = req.body;
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: "status must be 'approved' or 'rejected'" });
  }
  const db = load();
  const event = db.events.find(e => e.id === Number(req.params.id));
  if (!event) return res.status(404).json({ error: 'event not found' });
  event.status = status;
  save(db);
  res.json(withCount(event, db));
});

// ---------- registrations ----------
app.post('/events/:id/register', auth, (req, res) => {
  const db = load();
  const event = db.events.find(e => e.id === Number(req.params.id));
  if (!event || event.status !== 'approved') {
    return res.status(404).json({ error: 'event not found' });
  }
  if (new Date(`${event.date}T${event.time}`) < new Date()) {
    return res.status(400).json({ error: 'this event is already over' });
  }
  if (db.registrations.find(r => r.eventId === event.id && r.userId === req.user.id)) {
    return res.status(409).json({ error: 'you are already registered' });
  }
  const taken = db.registrations.filter(r => r.eventId === event.id).length;
  if (taken >= event.capacity) {
    return res.status(400).json({ error: 'event is full' });
  }
  const reg = { id: db.nextRegId++, eventId: event.id, userId: req.user.id, registeredAt: new Date().toISOString() };
  db.registrations.push(reg);
  save(db);
  res.status(201).json(reg);
});

// cancel my registration
app.delete('/events/:id/register', auth, (req, res) => {
  const db = load();
  const eventId = Number(req.params.id);
  const index = db.registrations.findIndex(r => r.eventId === eventId && r.userId === req.user.id);
  if (index === -1) return res.status(404).json({ error: 'you are not registered for this event' });
  db.registrations.splice(index, 1);
  save(db);
  res.json({ message: 'registration cancelled' });
});

// events I registered for
app.get('/registrations/mine', auth, (req, res) => {
  const db = load();
  const mine = db.registrations.filter(r => r.userId === req.user.id);
  res.json(mine.map(r => ({ ...r, event: db.events.find(e => e.id === r.eventId) })));
});

// who registered for an event (organiser or admin)
app.get('/events/:id/attendees', auth, (req, res) => {
  const db = load();
  const event = db.events.find(e => e.id === Number(req.params.id));
  if (!event) return res.status(404).json({ error: 'event not found' });
  if (event.createdBy !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'only the organiser or an admin can see attendees' });
  }
  const people = db.registrations
    .filter(r => r.eventId === event.id)
    .map(r => {
      const u = db.users.find(x => x.id === r.userId);
      return { id: u.id, name: u.name, email: u.email };
    });
  res.json(people);
});

const PORT = process.env.PORT || 4000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Event API running on http://localhost:${PORT}`));
}
module.exports = app;
