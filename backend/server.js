// Running the server (not the tests): read settings such as DATABASE_URL from .env.local
if (require.main === module) require('./load_env');

const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const database = require('../database');
const { SessionStore } = require('./session_store');
const google = require('./google_auth');
const push = require('./push_service');
const { dispatchNotification } = require('./notifications');
const { startScheduler, refreshScheduler, checkPendingReminders } = require('./reminder_scheduler');
const { sendBagOpenedEmail, sendBagClosedEmail, sendReminderEmail } = require('./email_service');

const { store, transaction } = database;
const app = express();
const PORT = process.env.PORT || 3000;
const REPEAT_ALERT_MS = Number(process.env.REPEAT_ALERT_MS) || 10 * 60 * 1000; // same missing-items alert at most once per 10 min

// Route handlers are async (they wait for the database). Express 4 doesn't
// catch errors thrown by async handlers, so hand them to the error handler.
const asyncSafe = (fn) => (typeof fn === 'function' && fn.length < 4)
  ? (req, res, next) => {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.catch === 'function') result.catch(next);
    } catch (err) {
      next(err);
    }
  }
  : fn;
for (const method of ['get', 'post', 'put', 'delete', 'patch', 'all']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) => (handlers.length ? original(route, ...handlers.map(asyncSafe)) : original(route));
}

app.use(cors());
app.use(express.json());
// The website (and the app's screens). The online API server (Neon Function)
// doesn't include them: the phone app carries its own screens.
const FRONTEND_DIR = path.join(__dirname, '../frontend');
const hasFrontend = process.env.BEEPACK_RUNTIME !== 'neon-function' && fs.existsSync(path.join(FRONTEND_DIR, 'index.html'));
if (hasFrontend) app.use(express.static(FRONTEND_DIR));

const nowIso = () => new Date().toISOString();
// Unique ids (a timestamp alone repeats when two records are made in the same millisecond)
const newId = (prefix) => `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];

// ----------------------------------------------------
// AUTHENTICATION & SESSION MANAGEMENT
// ----------------------------------------------------

// Sessions live in the database (only a hash of each token is stored)
const sessions = new SessionStore();
const SESSION_DAYS = 30;

// Sign-in is with Google. The email-only sign-in (no password, no check that
// the email is yours) is for local development; it's off in production unless
// ALLOW_DEMO_LOGIN=true.
const demoLoginAllowed = () => process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEMO_LOGIN === 'true';

async function createSession(userId) {
  const token = `tok_${crypto.randomBytes(24).toString('hex')}`;
  await sessions.set(token, {
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_DAYS * 86400000
  });
  return token;
}

function tokenFrom(req) {
  const authHeader = req.headers.authorization;
  return authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : req.headers['x-session-token'];
}

// Auth Middleware: validates the session token (Authorization: Bearer <token>)
async function requireAuth(req, res, next) {
  const token = tokenFrom(req);
  if (!token) {
    return res.status(401).json({ success: false, error: "Authentication required. No session token provided." });
  }

  const session = await sessions.getWithUser(token);
  if (!session || session.expiresAt < Date.now()) {
    if (session) await sessions.delete(token);
    return res.status(401).json({ success: false, error: "Invalid or expired session. Please sign in again." });
  }

  const user = session.user;
  if (!user) {
    return res.status(401).json({ success: false, error: "User account not found." });
  }

  // Older routes (the backend API contract) also take a userId in the query or
  // body. A signed-in user may only act for themselves.
  const ownId = user.userId || user.id;
  const askedIds = [req.query && req.query.userId, req.body && req.body.userId].filter(Boolean);
  if (askedIds.some(id => id !== ownId && id !== user.id)) {
    return res.status(403).json({ success: false, error: "You can only access your own data." });
  }

  req.user = user;
  req.sessionToken = token;
  next();
}

// ----------------------------------------------------
// ESP32 DEVICE AUTHENTICATION
// Each bag has a secret device key; the ESP32 sends it in the X-Device-Key
// header. The key also identifies exactly which bag (and owner) a request is for.
// ----------------------------------------------------
const newDeviceKey = () => `dk_${crypto.randomBytes(20).toString('hex')}`;

// Give a bag a device key if it doesn't have one. Returns true if one was added.
function ensureDeviceKey(bag) {
  if (bag && !bag.deviceKey) {
    bag.deviceKey = newDeviceKey();
    return true;
  }
  return false;
}

function keysMatch(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function requireDevice(req, res, next) {
  const key = req.headers['x-device-key'];
  if (!key) {
    return res.status(401).json({ success: false, error: "Device key required (X-Device-Key header). Copy it from Settings > Bags & RFID Items." });
  }
  const bag = key.length <= 128 ? await store.bags.findOne({ deviceKey: { eq: key } }) : null;
  if (!bag || !keysMatch(bag.deviceKey, key)) {
    return res.status(401).json({ success: false, error: "Unknown device key." });
  }
  req.deviceBag = bag;
  next();
}

// Routes used by both the app (signed-in user) and the ESP32 (device key)
function requireUserOrDevice(req, res, next) {
  if (req.headers.authorization || req.headers['x-session-token']) return requireAuth(req, res, next);
  return requireDevice(req, res, next);
}

// ----------------------------------------------------
// "Today" in the user's own timezone (sent by the app at sign-in). Without
// this, a server in another timezone gets the day wrong for part of the day.
// ----------------------------------------------------
const DAY_CODES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

function todayCodeFor(user) {
  const tz = user && user.timeZone;
  if (isValidTimeZone(tz)) {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date()).slice(0, 3).toLowerCase();
  }
  return DAY_CODES[new Date().getDay()];
}

// ----------------------------------------------------
// SIGN-IN
// ----------------------------------------------------

const defaultAvatar = (name) => `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=00E5FF&color=000&bold=true`;

const defaultSchedule = (userId) => ({
  id: newId('sch'),
  userId,
  day: [...WEEKDAYS],
  activeDays: [...WEEKDAYS],
  startTime: "08:30",
  endTime: "17:00",
  active: true,
  createdAt: nowIso(),
  updatedAt: nowIso()
});

const defaultNotificationSettings = (userId, overrides = {}) => ({
  id: newId('nset'),
  userId,
  emailEnabled: true,
  pushEnabled: true,
  notifyOnMissing: true,
  notifyOnSecurityAlert: true,
  notifyOnBagEvents: true,
  notifyOnItemRemoved: true,
  notifyOnReminders: true,
  dailySummaryEnabled: true,
  ...overrides,
  createdAt: nowIso(),
  updatedAt: nowIso()
});

/**
 * Who is signing in. With an ID token: a Google account, verified with Google.
 * Without one: an email typed into the form, which is only accepted in
 * development (or with ALLOW_DEMO_LOGIN=true). Sends the error response and
 * returns null when sign-in isn't possible.
 */
async function signInProfile(req, res) {
  const body = req.body || {};
  const idToken = body.idToken || body.credential;

  if (idToken) {
    if (!google.isConfigured()) {
      res.status(503).json({ success: false, error: "Google sign-in isn't set up on this server yet." });
      return null;
    }
    try {
      return { ...(await google.verifyIdToken(idToken)), verified: true };
    } catch (err) {
      if (err instanceof google.GoogleTokenError) {
        res.status(401).json({ success: false, error: err.message });
        return null;
      }
      if (err.status === 503) {
        res.status(503).json({ success: false, error: err.message });
        return null;
      }
      throw err;
    }
  }

  if (!demoLoginAllowed()) {
    if (google.isConfigured()) {
      res.status(403).json({ success: false, error: "Sign in with your Google account." });
    } else {
      res.status(503).json({ success: false, error: "Sign-in isn't available yet: Google sign-in has not been configured on this server." });
    }
    return null;
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || !email.includes('@') || email.length > 254 || /\s/.test(email)) {
    res.status(400).json({ success: false, error: "Valid email address is required." });
    return null;
  }
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  return { email, name, googleId: null, picture: null, verified: false };
}

/**
 * Find the user for a sign-in, or create their account (with a default
 * schedule and notification settings). A Google account is matched by its
 * Google ID, then by its verified email (which links an existing account).
 */
async function findOrCreateUser(profile, { newUserFields = {}, setupNewUser = null } = {}) {
  let user = null;
  if (profile.googleId) user = await store.users.findOne({ googleId: { eq: profile.googleId } });
  if (!user) user = await store.users.findOne({ email: { ieq: profile.email } });
  if (user) return { user, isNew: false };

  const id = newId('usr');
  const name = profile.name || profile.email.split('@')[0];
  const avatar = profile.picture || defaultAvatar(name);
  const record = {
    id,
    userId: id,
    googleId: profile.googleId || null,
    name,
    username: profile.email.split('@')[0],
    email: profile.email,
    avatar,
    profileImage: avatar,
    emailVerified: !!profile.verified,
    useCase: "student",
    userType: "student",
    onboardingCompleted: false,
    onboardingStep: 2, // step 2: User Type
    ...newUserFields,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };

  try {
    await transaction(async (t) => {
      await t.users.insert(record);
      await t.schedules.insert(defaultSchedule(id));
      await t.notificationSettings.insert(defaultNotificationSettings(id));
      if (setupNewUser) await setupNewUser(t, record);
    });
    return { user: record, isNew: true };
  } catch (err) {
    if (err.code !== '23505') throw err;
    // Two sign-ins at the same moment: use the account the other one created
    const existing = await store.users.findOne({ email: { ieq: profile.email } });
    if (!existing) throw err;
    return { user: existing, isNew: false };
  }
}

// Keep an existing account up to date with the latest sign-in
async function refreshUserOnSignIn(user, profile, timeZone) {
  if (profile.googleId) {
    user.googleId = profile.googleId; // links an account that was created by email
    user.emailVerified = true;
    const hasOwnPhoto = user.profileImage && !/ui-avatars\.com/.test(user.profileImage);
    if (profile.picture && !hasOwnPhoto) {
      user.profileImage = profile.picture;
      user.avatar = profile.picture;
    }
  }
  if (profile.name && !user.name) user.name = profile.name;
  if (!user.avatar) user.avatar = user.profileImage;
  if (!user.useCase) user.useCase = user.userType || 'student';
  // Remember the user's timezone so "bag days" follow their local day
  if (isValidTimeZone(timeZone)) user.timeZone = timeZone;
  user.updatedAt = nowIso();
  await store.users.save(user);
}

// What the app needs to show the sign-in screen
app.get('/api/auth/config', (req, res) => {
  res.json({
    success: true,
    google: google.publicConfig(),
    emailSignIn: demoLoginAllowed()
  });
});

// Sign in (Google ID token, or email in development)
app.post('/api/auth/google', async (req, res) => {
  const profile = await signInProfile(req, res);
  if (!profile) return;

  const { user, isNew } = await findOrCreateUser(profile);
  await refreshUserOnSignIn(user, profile, req.body.timeZone);
  const token = await createSession(user.id);

  res.json({
    success: true,
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      profileImage: user.profileImage,
      emailVerified: user.emailVerified,
      userType: user.userType,
      onboardingCompleted: user.onboardingCompleted,
      onboardingStep: user.onboardingStep
    },
    isFirstLogin: isNew,
    redirectTo: user.onboardingCompleted ? '/dashboard' : '/onboarding'
  });
});

// Get Current Authenticated User & Status
app.get('/api/auth/me', requireAuth, async (req, res) => {
  const userId = req.user.id;
  const [schedule, bagsCount, itemsCount, notificationSettings] = await Promise.all([
    store.schedules.findOne({ userId }),
    store.bags.count({ userId }),
    store.items.count({ userId }),
    store.notificationSettings.findOne({ userId })
  ]);

  res.json({
    success: true,
    user: req.user,
    schedule,
    bagsCount,
    itemsCount,
    notificationSettings
  });
});

// Logout
app.post('/api/auth/logout', async (req, res) => {
  const token = tokenFrom(req);
  if (token) await sessions.delete(token);
  res.json({ success: true, message: "Logged out successfully" });
});

// ----------------------------------------------------
// ONBOARDING WIZARD ENDPOINTS
// ----------------------------------------------------

// 1. Set User Type (Employee, Student, Worker, Others)
app.put('/api/onboarding/user-type', requireAuth, async (req, res) => {
  const { userType } = req.body;
  const validTypes = ['employee', 'student', 'worker', 'other'];

  if (!userType || typeof userType !== 'string' || !validTypes.includes(userType.toLowerCase())) {
    return res.status(400).json({
      success: false,
      error: "Valid userType is required ('employee', 'student', 'worker', 'other')"
    });
  }

  const user = req.user;
  user.userType = userType.toLowerCase();
  user.onboardingStep = Math.max(user.onboardingStep || 2, 3); // Advance to Step 3: Schedule
  user.updatedAt = nowIso();
  await store.users.save(user);

  res.json({
    success: true,
    user,
    nextStep: 3
  });
});

// 2. Set Schedule (Active Days & Hours)
app.put('/api/onboarding/schedule', requireAuth, async (req, res) => {
  const { activeDays = [...WEEKDAYS], startTime = "08:30", endTime = "17:30" } = req.body;

  if (!Array.isArray(activeDays)) {
    return res.status(400).json({ success: false, error: "activeDays must be an array of day codes" });
  }

  const validDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const cleanedDays = activeDays.map(d => String(d).toLowerCase().substring(0, 3)).filter(d => validDays.includes(d));

  let schedule = await store.schedules.findOne({ userId: req.user.id });
  if (schedule) {
    schedule.activeDays = cleanedDays;
    schedule.startTime = startTime;
    schedule.endTime = endTime;
    schedule.updatedAt = nowIso();
  } else {
    schedule = {
      id: newId('sch'),
      userId: req.user.id,
      activeDays: cleanedDays,
      startTime,
      endTime,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
  }

  const user = req.user;
  user.onboardingStep = Math.max(user.onboardingStep || 3, 4); // Advance to Step 4: Bag Setup
  user.updatedAt = nowIso();

  await transaction(async (t) => {
    await t.schedules.save(schedule);
    await t.users.save(user);
  });

  res.json({
    success: true,
    schedule,
    nextStep: 4
  });
});

// 3. Create Initial Bag
app.post('/api/onboarding/bag', requireAuth, async (req, res) => {
  const { name = "My Everyday Bag", hardwareId = "ESP32-BAG-01" } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: "Bag name is required" });
  }

  const existingBags = await store.bags.count({ userId: req.user.id });

  const newBag = {
    id: newId('bag'),
    userId: req.user.id,
    name: name.trim(),
    hardwareId: hardwareId || `ESP32-BAG-${Math.floor(Math.random() * 1000)}`,
    isDefault: existingBags === 0,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  ensureDeviceKey(newBag);

  const user = req.user;
  user.onboardingStep = Math.max(user.onboardingStep || 4, 5); // Advance to Step 5: RFID Items
  user.updatedAt = nowIso();

  await transaction(async (t) => {
    await t.bags.insert(newBag);
    await t.users.save(user);
  });

  res.status(201).json({
    success: true,
    bag: newBag,
    nextStep: 5
  });
});

// 4. Register Items with RFID UIDs during onboarding
app.post('/api/onboarding/items', requireAuth, async (req, res) => {
  const { bagId, items = [] } = req.body;

  const targetBag = (bagId && await store.bags.findOne({ id: bagId, userId: req.user.id }))
    || await store.bags.findOne({ userId: req.user.id });
  if (!targetBag) {
    return res.status(404).json({ success: false, error: "Bag not found for this user." });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, error: "Items array is required" });
  }

  const createdItems = items
    .filter(itemData => itemData && typeof itemData.name === 'string' && itemData.name.trim())
    .map(itemData => ({
      id: newId('item'),
      userId: req.user.id,
      bagId: targetBag.id,
      name: itemData.name.trim(),
      category: itemData.category || "General",
      // Only a tag paired in the app (rfidPairedAt) is real; anything else gets
      // a placeholder until the user pairs the item's tag
      rfidUid: (typeof itemData.rfidPairedAt === 'string' && normalizeUid(itemData.rfidUid)) || randomPlaceholderUid(),
      rfidPairedAt: typeof itemData.rfidPairedAt === 'string' && normalizeUid(itemData.rfidUid) ? itemData.rfidPairedAt : null,
      importance: itemData.importance || "critical",
      createdAt: nowIso(),
      updatedAt: nowIso()
    }));

  const user = req.user;
  user.onboardingStep = 6;
  user.updatedAt = nowIso();

  await transaction(async (t) => {
    for (const item of createdItems) await t.items.insert(item);
    await t.users.save(user);
  });

  res.status(201).json({
    success: true,
    items: createdItems,
    nextStep: 6
  });
});

// 5. Complete Onboarding
app.post('/api/onboarding/complete', requireAuth, async (req, res) => {
  const user = req.user;
  user.onboardingCompleted = true;
  user.onboardingStep = 6;
  user.updatedAt = nowIso();
  await store.users.save(user);

  res.json({
    success: true,
    message: "Onboarding completed successfully!",
    user,
    redirectTo: "/dashboard"
  });
});

// ----------------------------------------------------
// USER RESOURCE MANAGEMENT (BAGS, ITEMS, SCHEDULE)
// ----------------------------------------------------

// Get user's bags
app.get('/api/user/bags', requireAuth, async (req, res) => {
  const userId = req.user.id;
  const [bags, items] = await Promise.all([store.bags.find({ userId }), store.items.find({ userId })]);
  // Bags created before device keys existed get one the first time they're listed
  for (const bag of bags) {
    if (ensureDeviceKey(bag)) await store.bags.save(bag);
  }
  res.json({
    success: true,
    bags: bags.map(bag => ({ ...bag, itemsCount: items.filter(i => i.bagId === bag.id).length }))
  });
});

// New device key for a bag (e.g. a device was lost). The old key stops working.
app.post('/api/user/bags/:id/device-key', requireAuth, async (req, res) => {
  const bag = await store.bags.findOne({ id: req.params.id, userId: req.user.id });
  if (!bag) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }
  bag.deviceKey = newDeviceKey();
  bag.updatedAt = nowIso();
  await store.bags.save(bag);
  res.json({ success: true, bag });
});

// Create a new bag
app.post('/api/user/bags', requireAuth, async (req, res) => {
  const { name, hardwareId } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: "Bag name is required" });
  }

  const existingBags = await store.bags.count({ userId: req.user.id });
  const newBag = {
    id: newId('bag'),
    userId: req.user.id,
    name: name.trim(),
    hardwareId: hardwareId || `ESP32-BAG-${Math.floor(Math.random() * 1000)}`,
    isDefault: existingBags === 0,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };

  ensureDeviceKey(newBag);
  await store.bags.insert(newBag);
  res.status(201).json({ success: true, bag: newBag });
});

// Update a bag
app.put('/api/user/bags/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { name, hardwareId, isDefault } = req.body;

  const bag = await store.bags.findOne({ id, userId: req.user.id });
  if (!bag) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }

  const updated = {
    ...bag,
    name: typeof name === 'string' && name.trim() ? name.trim() : bag.name,
    hardwareId: typeof hardwareId === 'string' && hardwareId.trim() ? hardwareId.trim() : bag.hardwareId,
    isDefault: isDefault !== undefined ? !!isDefault : bag.isDefault,
    updatedAt: nowIso()
  };

  await transaction(async (t) => {
    if (isDefault) await t.bags.updateWhere({ userId: req.user.id }, { isDefault: false });
    await t.bags.save(updated);
  });

  res.json({ success: true, bag: updated });
});

// Delete a bag
app.delete('/api/user/bags/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const bag = await store.bags.findOne({ id, userId });
  if (!bag) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }

  await transaction(async (t) => {
    const items = await t.items.find({ userId, bagId: id });
    const removedIds = items.flatMap(i => [i.id, i.itemId]).filter(Boolean);
    await t.bags.remove({ id, userId });
    await t.items.remove({ userId, bagId: id });
    await t.scans.remove({ userId, bagId: id });
    // Reminders for the deleted items would otherwise still fire
    if (removedIds.length) await t.reminders.remove({ userId, itemId: { in: removedIds } });
  });

  res.json({ success: true, message: "Bag and associated items deleted" });
});

// Get user's items
app.get('/api/user/items', requireAuth, async (req, res) => {
  const { bagId } = req.query;
  const items = await store.items.find({ userId: req.user.id, bagId: typeof bagId === 'string' && bagId ? bagId : undefined });
  res.json({ success: true, items });
});

// Add a single item
app.post('/api/user/items', requireAuth, async (req, res) => {
  const { bagId, name, category, rfidUid, importance } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: "Item name is required" });
  }

  const targetBag = (bagId && await store.bags.findOne({ id: bagId, userId: req.user.id }))
    || await store.bags.findOne({ userId: req.user.id });
  if (!targetBag) {
    return res.status(404).json({ success: false, error: "Valid bag not found for this user" });
  }

  // No UID given -> placeholder until the user pairs a real tag
  const userUid = normalizeUid(rfidUid);
  if (userUid) {
    const clash = await findItemWithUid(req.user.id, userUid);
    if (clash) {
      return res.status(409).json({ success: false, error: `Tag ${userUid} is already paired with "${clash.name}".` });
    }
  }

  const newItem = {
    id: newId('item'),
    userId: req.user.id,
    bagId: targetBag.id,
    name: name.trim(),
    category: category || "General",
    rfidUid: userUid || randomPlaceholderUid(),
    rfidPairedAt: userUid ? nowIso() : null,
    importance: importance || "medium",
    createdAt: nowIso(),
    updatedAt: nowIso()
  };

  await store.items.insert(newItem);
  res.status(201).json({ success: true, item: newItem });
});

// Update item (name, rfidUid, category, importance)
app.put('/api/user/items/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { name, category, rfidUid, importance, bagId } = req.body;

  const item = await store.items.findOne({ id, userId: req.user.id });
  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found or unauthorized" });
  }

  if (bagId && !(await store.bags.findOne({ id: bagId, userId: req.user.id }))) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }

  let cleanUid = item.rfidUid;
  let rfidPairedAt = item.rfidPairedAt || null;
  if (rfidUid) {
    cleanUid = normalizeUid(rfidUid);
    if (!cleanUid) {
      return res.status(400).json({ success: false, error: "RFID UID must be hexadecimal (e.g. 04A23B9F)." });
    }
    const clash = await findItemWithUid(req.user.id, cleanUid, id);
    if (clash) {
      return res.status(409).json({ success: false, error: `Tag ${cleanUid} is already paired with "${clash.name}".` });
    }
    if (cleanUid !== normalizeUid(item.rfidUid) || !rfidPairedAt) {
      rfidPairedAt = nowIso();
    }
  }

  const updated = {
    ...item,
    name: typeof name === 'string' && name.trim() ? name.trim() : item.name,
    category: category || item.category,
    rfidUid: cleanUid,
    rfidPairedAt,
    importance: importance || item.importance,
    bagId: bagId || item.bagId,
    updatedAt: nowIso()
  };

  await store.items.save(updated);
  res.json({ success: true, item: updated });
});

// Delete an item
app.delete('/api/user/items/:id', requireAuth, async (req, res) => {
  const item = await store.items.findOne({ id: req.params.id, userId: req.user.id });
  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found or unauthorized" });
  }
  await deleteItemAndReminders(item);
  res.json({ success: true, message: "Item deleted" });
});

async function deleteItemAndReminders(item) {
  await transaction(async (t) => {
    await t.items.remove({ id: item.id, userId: item.userId });
    await t.reminders.remove({ userId: item.userId, itemId: { in: [item.id, item.itemId].filter(Boolean) } });
  });
}

async function getOrCreateSchedule(userId, initial = {}) {
  const existing = await store.schedules.findOne({ userId });
  if (existing) return existing;
  const schedule = {
    id: newId('sch'),
    userId,
    activeDays: initial.activeDays || [...WEEKDAYS],
    startTime: initial.startTime || "08:30",
    endTime: initial.endTime || "17:30",
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  await store.schedules.insert(schedule);
  return schedule;
}

// Get user schedule
app.get('/api/user/schedule', requireAuth, async (req, res) => {
  const schedule = await getOrCreateSchedule(req.user.id);

  // Check today's active status (in the user's timezone)
  const todayCode = todayCodeFor(req.user);
  const isTodayActive = (schedule.activeDays || []).includes(todayCode);

  res.json({
    success: true,
    schedule,
    isTodayActive,
    todayCode
  });
});

// Update user schedule
app.put('/api/user/schedule', requireAuth, async (req, res) => {
  const { activeDays, startTime, endTime } = req.body;
  const existing = await store.schedules.findOne({ userId: req.user.id });

  if (!existing) {
    const schedule = await getOrCreateSchedule(req.user.id, { activeDays, startTime, endTime });
    return res.json({ success: true, schedule });
  }

  if (activeDays) existing.activeDays = activeDays;
  if (startTime) existing.startTime = startTime;
  if (endTime) existing.endTime = endTime;
  existing.updatedAt = nowIso();
  await store.schedules.save(existing);
  res.json({ success: true, schedule: existing });
});

// Update user profile
app.put('/api/user/profile', requireAuth, async (req, res) => {
  const { name, userType, profileImage } = req.body;
  const user = req.user;

  if (typeof name === 'string' && name.trim()) user.name = name.trim();
  if (userType) user.userType = userType;
  if (profileImage) user.profileImage = profileImage;
  user.updatedAt = nowIso();

  await store.users.save(user);
  res.json({ success: true, user });
});

// Notification settings, created with defaults the first time they're needed
async function getOrCreateNotificationSettings(userId, initial = {}) {
  const existing = await store.notificationSettings.findOne({ userId });
  if (existing) return { settings: existing, created: false };
  const settings = defaultNotificationSettings(userId, initial);
  await store.notificationSettings.insert(settings);
  return { settings, created: true };
}

const pickDefined = (source, keys) => Object.fromEntries(keys.filter(k => source[k] !== undefined).map(k => [k, source[k]]));

// Notification Settings
app.get('/api/user/notifications/settings', requireAuth, async (req, res) => {
  const { settings } = await getOrCreateNotificationSettings(req.user.id);
  res.json({ success: true, settings });
});

app.put('/api/user/notifications/settings', requireAuth, async (req, res) => {
  const changes = pickDefined(req.body, ['emailEnabled', 'notifyOnMissing', 'dailySummaryEnabled']);
  const { settings, created } = await getOrCreateNotificationSettings(req.user.id, changes);
  if (!created) {
    Object.assign(settings, changes, { updatedAt: nowIso() });
    await store.notificationSettings.save(settings);
  }
  res.json({ success: true, settings });
});

// ----------------------------------------------------
// DAILY BAG CHECKING & SCAN ENGINE
// ----------------------------------------------------

/**
 * Core Bag Checking Logic
 * Computes missing items by comparing registered RFID UIDs with scanned UIDs.
 * Identifies active vs non-working/inactive days.
 * Records an alert if items are missing on active days.
 */
async function handleBagCheck(req, res) {
  const { bagId, scannedUids = [], source = "RC522 Proximity Tap", forceActiveOverride = false, batteryLevel = 94 } = req.body;
  const user = req.user;
  const userId = user.id;

  // Find bag
  const bag = (bagId && await store.bags.findOne({ id: bagId, userId }))
    || await store.bags.findOne({ userId, isDefault: true })
    || await store.bags.findOne({ userId });
  if (!bag) {
    return res.status(404).json({ success: false, error: "No bag found. Create a bag first." });
  }

  // Get user's schedule to evaluate Active Day status
  const schedule = (await store.schedules.findOne({ userId })) || { activeDays: [...WEEKDAYS] };
  const todayCode = todayCodeFor(user);
  const isTodayActive = (schedule.activeDays || []).includes(todayCode);

  // Retrieve expected items for this bag
  // Only items paired with a real tag can be detected by the bag
  const expectedItems = (await store.items.find({ userId, bagId: bag.id })).filter(isPaired);

  // Normalize scanned UIDs
  const cleanScannedUids = (Array.isArray(scannedUids) ? scannedUids : [])
    .map(uid => String(uid).trim().toUpperCase().replace(/[^0-9A-Z_-]/g, ''))
    .filter(Boolean);

  const presentItems = [];
  const missingItems = [];
  const recognizedUids = [];

  expectedItems.forEach(item => {
    const uid = String(item.rfidUid || '').toUpperCase();
    if (uid && cleanScannedUids.includes(uid)) {
      presentItems.push(item);
      recognizedUids.push(uid);
    } else {
      missingItems.push(item);
    }
  });

  // Unknown / Unregistered RFID tags detected in RF field
  const unknownUids = cleanScannedUids.filter(uid => !recognizedUids.includes(uid));

  // Build Scan Log
  const scanRecord = {
    id: newId('scan'),
    userId,
    bagId: bag.id,
    bagName: bag.name,
    timestamp: nowIso(),
    source,
    scannedUids: cleanScannedUids,
    presentCount: presentItems.length,
    totalExpected: expectedItems.length,
    isAllPresent: missingItems.length === 0,
    missingItems: missingItems.map(m => ({ id: m.id, name: m.name, rfidUid: m.rfidUid, importance: m.importance })),
    unknownUids,
    batteryLevel,
    isTodayActive
  };
  await store.scans.insert(scanRecord);

  // Handle Notifications on Missing Items
  let notificationRecord = null;
  const notifSettings = (await store.notificationSettings.findOne({ userId })) || { emailEnabled: true, notifyOnMissing: true };

  if (missingItems.length > 0 && (isTodayActive || forceActiveOverride) && notifSettings.emailEnabled && notifSettings.notifyOnMissing) {
    const missingNames = missingItems.map(m => m.name).join(', ');
    notificationRecord = {
      id: newId('notif'),
      userId,
      type: "missing_item_alert",
      recipient: user.email,
      subject: `BeePack Alert: You might be forgetting something!`,
      message: `Your bag appears to be missing: ${missingNames}. Make sure you have ${missingItems.length > 1 ? 'them' : 'it'} before leaving.`,
      missingItems: missingItems.map(m => m.name),
      status: "delivered",
      timestamp: nowIso()
    };
    await store.notifications.insert(notificationRecord);
  }

  res.json({
    success: true,
    scan: scanRecord,
    isTodayActive,
    todayCode,
    bagName: bag.name,
    summary: {
      total: expectedItems.length,
      present: presentItems.length,
      missing: missingItems.length,
      unknownCount: unknownUids.length,
      percentage: expectedItems.length > 0 ? Math.round((presentItems.length / expectedItems.length) * 100) : 100,
      isAllPresent: missingItems.length === 0,
      missingItems,
      presentItems,
      unknownUids
    },
    notification: notificationRecord
  });
}

app.post('/api/bag/check', requireAuth, handleBagCheck);

// ----------------------------------------------------
// RFID TAG PAIRING
// The ESP32 only scans when its button is pressed or the zipper closes, and the
// app can't tell it to scan. So pairing uses a short window: the app opens one,
// the user holds the new tag at the reader and presses the bag's scan button, and
// the next hardware scan holding exactly one tag not yet linked to this user's
// items is captured (and linked to the item, if the window was opened for one).
// ----------------------------------------------------
const PAIRING_WINDOW_MS = Number(process.env.PAIRING_WINDOW_MS) || 60 * 1000;
// The open window is kept in the database (store.tagCaptures, id = user id)

function normalizeUid(uid) {
  return String(uid || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

// Placeholder UID for an item that hasn't been paired with a real tag yet
const randomPlaceholderUid = () => normalizeUid(`TAG_${crypto.randomBytes(4).toString('hex').toUpperCase()}`);

// An item is tracked by the bag once it's paired with a real tag. Unpaired
// items have a placeholder ID that no tag will ever match.
const isPaired = (item) => !!(item && item.rfidPairedAt);

// The paired item that already uses this tag, if any
async function findItemWithUid(userId, uid, exceptItemId = null) {
  const items = (await store.items.find({ userId })).filter(isPaired);
  return items.find(i => normalizeUid(i.rfidUid) === uid && i.id !== exceptItemId) || null;
}

async function getCapture(userId) {
  const capture = await store.tagCaptures.get(userId);
  if (capture && capture.status === 'waiting' && Date.now() > capture.expiresAt) {
    capture.status = 'expired';
    capture.message = 'No tag was scanned in time.';
  }
  return capture || null;
}

// Apply a hardware scan to an open pairing window. Returns the updated capture.
async function applyScanToCapture(capture, userId, uids) {
  const ignore = new Set(capture.ignoreUids || []);
  const pairedUids = new Set((await store.items.find({ userId })).filter(isPaired).map(i => normalizeUid(i.rfidUid)));
  const newTags = [...new Set(uids)].filter(uid => uid && !ignore.has(uid) && !pairedUids.has(uid));
  capture.lastScanAt = nowIso();
  capture.newTags = newTags;

  if (newTags.length === 1) {
    capture.status = 'captured';
    capture.uid = newTags[0];
    capture.message = `Tag ${capture.uid} captured.`;
    if (capture.itemId) {
      const item = await store.items.findOne({ id: capture.itemId, userId });
      if (item) {
        await store.items.update(item.id, { rfidUid: capture.uid, rfidPairedAt: capture.lastScanAt, updatedAt: capture.lastScanAt });
        capture.linked = true;
      }
    }
  } else if (newTags.length === 0) {
    capture.message = uids.length === 0
      ? 'The scan found no tags. Hold the tag flat against the reader and press scan again.'
      : 'The scan only found tags that are already paired. Hold the new tag against the reader and press scan again.';
  } else {
    capture.message = `${newTags.length} unpaired tags were found. Keep only one new tag near the reader and press scan again.`;
  }
  return capture;
}

// Start a pairing window. Optional itemId links the captured tag to that item.
// ignoreUids: tags paired in the app but not saved yet (onboarding), so a tag
// still lying near the reader isn't mistaken for the new one.
app.post('/api/rfid/capture', requireAuth, async (req, res) => {
  const { itemId = null } = req.body || {};
  const ignoreUids = Array.isArray(req.body && req.body.ignoreUids) ? req.body.ignoreUids.map(normalizeUid).filter(Boolean) : [];
  if (itemId && !(await store.items.findOne({ id: itemId, userId: req.user.id }))) {
    return res.status(404).json({ success: false, error: "Item not found or unauthorized" });
  }
  if ((await store.bags.count({ userId: req.user.id })) === 0) {
    return res.status(400).json({ success: false, error: "Create a bag before pairing tags." });
  }
  const now = Date.now();
  const capture = {
    status: 'waiting',
    itemId,
    ignoreUids,
    startedAt: new Date(now).toISOString(),
    expiresAt: now + PAIRING_WINDOW_MS,
    uid: null,
    linked: false,
    newTags: [],
    lastScanAt: null,
    message: 'Hold the tag against the reader and press the scan button on the bag.'
  };
  await store.tagCaptures.save({ id: req.user.id, userId: req.user.id, ...capture });
  res.status(201).json({ success: true, capture });
});

app.get('/api/rfid/capture', requireAuth, async (req, res) => {
  res.json({ success: true, capture: (await getCapture(req.user.id)) || { status: 'idle' } });
});

app.delete('/api/rfid/capture', requireAuth, async (req, res) => {
  await store.tagCaptures.remove({ id: req.user.id });
  res.json({ success: true });
});

// Hardware / ESP32 scan ingestion endpoint
app.post('/api/hardware/scan', requireDevice, async (req, res) => {
  const { tags = [], battery = null } = req.body;

  // The device key (checked by requireDevice) identifies the bag and its owner
  const bag = req.deviceBag;
  const user = await store.users.get(bag.userId);
  if (!user) {
    return res.status(404).json({ success: false, error: "This bag's owner no longer exists." });
  }

  const cleanUids = (Array.isArray(tags) ? tags : []).map(normalizeUid).filter(Boolean);

  // A scan made while a pairing window is open is a pairing scan, not a bag
  // check: don't record it in scan history (it would show items as missing).
  const capture = await getCapture(user.id);
  if (capture && capture.status === 'waiting') {
    await applyScanToCapture(capture, user.id, cleanUids);
    await store.tagCaptures.save(capture);
    const paired = capture.status === 'captured';
    return res.json({
      success: true,
      mode: 'pairing',
      pairing: capture,
      // The current firmware reads scan.isAllPresent for its LED and beeps:
      // green double beep = tag paired, red = try again.
      scan: { isAllPresent: paired }
    });
  }

  // Only items paired with a real tag can be detected (unpaired ones are never "missing")
  const expectedItems = (await store.items.find({ userId: user.id, bagId: bag.id })).filter(isPaired);
  const uidOf = (item) => String(item.rfidUid || '').toUpperCase();
  const presentItems = expectedItems.filter(i => cleanUids.includes(uidOf(i)));
  const missingItems = expectedItems.filter(i => !cleanUids.includes(uidOf(i)));

  const scanRecord = {
    id: newId('scan_hw'),
    userId: user.id,
    bagId: bag.id,
    bagName: bag.name,
    timestamp: nowIso(),
    source: "ESP32 + RC522 (Hardware RFID)",
    scannedUids: cleanUids,
    presentCount: presentItems.length,
    totalExpected: expectedItems.length,
    isAllPresent: missingItems.length === 0,
    missingItems: missingItems.map(m => ({ id: m.id, name: m.name, rfidUid: m.rfidUid })),
    unknownUids: cleanUids.filter(uid => !expectedItems.some(i => uidOf(i) === uid)),
    batteryLevel: typeof battery === 'number' && battery >= 0 && battery <= 100 ? battery : null
  };

  // Is today one of the user's bag days (in their timezone)?
  const schedule = (await store.schedules.findOne({ userId: user.id })) || { activeDays: [...WEEKDAYS] };
  scanRecord.isTodayActive = (schedule.activeDays || []).includes(todayCodeFor(user));

  await store.scans.insert(scanRecord);

  // Missing items on a bag day: alert the owner (phone notification + email),
  // but not again for the same missing items within a few minutes (opening and
  // closing the bag repeatedly shouldn't repeat the same alert)
  let notification = null;
  const names = missingItems.map(m => m.name);
  const alreadyAlerted = async () => {
    const recent = await store.notifications.find({ userId: user.id, type: 'MISSING_ITEM' }, { limit: 5 });
    const sameSet = (list) => Array.isArray(list) && [...list].sort().join('\n') === [...names].sort().join('\n');
    return recent.some(n => n.data && n.data.bagId === bag.id && sameSet(n.data.missingItems)
      && Date.now() - new Date(n.timestamp).getTime() < REPEAT_ALERT_MS);
  };
  if (missingItems.length > 0 && scanRecord.isTodayActive && !(await alreadyAlerted())) {
    notification = await dispatchNotification({
      userId: user.id,
      type: 'MISSING_ITEM',
      title: names.length === 1 ? `${names[0]} isn't in your bag` : `${names.length} items aren't in your bag`,
      message: `${bag.name} is missing: ${names.join(', ')}.`,
      data: { bagId: bag.id, bagName: bag.name, scanId: scanRecord.id, missingItems: names }
    });
  }
  scanRecord.alerted = !!notification;

  res.json({
    success: true,
    message: "Hardware scan recorded",
    scan: scanRecord,
    notification,
    // For the ESP32: its bag's items (to name them on the serial console and
    // check offline) and whether guard mode is on
    guardMode: !!bag.guardMode,
    registered: deviceItemList(expectedItems)
  });
});

// Compact item list for the ESP32 (UID + name)
function deviceItemList(items) {
  return items.slice(0, 20).map(i => ({ uid: normalizeUid(i.rfidUid), name: String(i.name || '').slice(0, 24) }));
}

// Get user scan history
app.get('/api/user/scans', requireAuth, async (req, res) => {
  res.json({ success: true, scans: await store.scans.find({ userId: req.user.id }, { limit: 30 }) });
});

// ----------------------------------------------------
// NOTIFICATIONS API
// ----------------------------------------------------

// Send explicit email alert for missing items
app.post('/api/notifications/send-missing-alert', requireAuth, async (req, res) => {
  const { missingItems = [], bagName = "My Bag" } = req.body;
  const user = req.user;

  const targetEmail = user.email; // never an address from the request
  const missingList = Array.isArray(missingItems) ? missingItems.join(', ') : missingItems;

  const notif = {
    id: newId('notif'),
    userId: user.id,
    type: "missing_item_alert",
    recipient: targetEmail,
    subject: `BeePack Alert: You might be forgetting something!`,
    message: `Your bag (${bagName}) appears to be missing: ${missingList || 'essential items'}. Make sure you have everything before leaving!`,
    missingItems: Array.isArray(missingItems) ? missingItems : [missingItems],
    status: "delivered",
    timestamp: nowIso()
  };

  await store.notifications.insert(notif);

  res.json({
    success: true,
    message: `Notification successfully sent to ${targetEmail}`,
    notification: notif
  });
});

// Get notification history
app.get('/api/notifications/history', requireAuth, async (req, res) => {
  res.json({ success: true, notifications: await store.notifications.find({ userId: req.user.id }, { limit: 20 }) });
});

// ====================================================
// BEEPACK PERSON 2 SHARED CONTRACT APIS
// ====================================================

const contractUser = (user) => ({
  userId: user.userId || user.id,
  id: user.userId || user.id,
  name: user.name,
  email: user.email,
  username: user.username,
  avatar: user.avatar || user.profileImage,
  useCase: user.useCase || user.userType
});

// 1. POST /auth/verify & /api/auth/verify
// Sign in with a Google ID token ({ idToken }), or an email in development
const handleAuthVerify = async (req, res) => {
  const profile = await signInProfile(req, res);
  if (!profile) return;
  const { username, avatar, useCase } = req.body;

  // Accounts made through this API skip the app's onboarding wizard and get a default bag
  const { user, isNew } = await findOrCreateUser(profile, {
    newUserFields: {
      ...(typeof username === 'string' && username.trim() ? { username: username.trim() } : {}),
      ...(useCase ? { useCase, userType: useCase } : {}),
      onboardingCompleted: true,
      onboardingStep: 6
    },
    setupNewUser: async (t, record) => {
      await t.bags.insert({
        id: newId('bag'),
        userId: record.id,
        name: "My College Bag",
        hardwareId: "ESP32-BAG-01",
        deviceKey: newDeviceKey(),
        isDefault: true,
        createdAt: nowIso(),
        updatedAt: nowIso()
      });
    }
  });

  if (!isNew) {
    if (typeof username === 'string' && username.trim() && !user.username) user.username = username.trim();
    if (avatar && !user.avatar) {
      user.avatar = avatar;
      user.profileImage = avatar;
    }
    if (useCase) {
      user.useCase = useCase;
      user.userType = useCase;
    }
  }
  await refreshUserOnSignIn(user, profile, req.body.timeZone);

  const token = await createSession(user.id);
  res.json({
    success: true,
    token,
    isNew,
    user: contractUser(user)
  });
};

app.post('/auth/verify', handleAuthVerify);
app.post('/api/auth/verify', handleAuthVerify);

const scheduleView = (schedule) => schedule ? {
  userId: schedule.userId,
  day: schedule.day || schedule.activeDays,
  startTime: schedule.startTime,
  endTime: schedule.endTime,
  active: schedule.active !== undefined ? schedule.active : true
} : null;

// 2. GET & PUT /users/:id/profile
const handleGetUserProfile = async (req, res) => {
  const { id } = req.params;
  if (id !== req.user.id && id !== req.user.userId) {
    return res.status(403).json({ success: false, error: "You can only access your own profile." });
  }
  const user = req.user;
  const [schedule, itemsCount, bagsCount] = await Promise.all([
    store.schedules.findOne({ userId: user.id }),
    store.items.count({ userId: user.id }),
    store.bags.count({ userId: user.id })
  ]);

  res.json({
    success: true,
    user: contractUser(user),
    schedule: scheduleView(schedule),
    itemsCount,
    bagsCount
  });
};

const handleUpdateUserProfile = async (req, res) => {
  const { id } = req.params;
  const { name, username, avatar, useCase, day, startTime, endTime, active } = req.body;
  if (id !== req.user.id && id !== req.user.userId) {
    return res.status(403).json({ success: false, error: "You can only access your own profile." });
  }
  const user = req.user;

  if (typeof name === 'string' && name.trim()) user.name = name.trim();
  if (typeof username === 'string' && username.trim()) user.username = username.trim();
  if (avatar) {
    user.avatar = avatar;
    user.profileImage = avatar;
  }
  if (useCase) {
    user.useCase = useCase;
    user.userType = useCase;
  }
  user.updatedAt = nowIso();

  let schedule = await store.schedules.findOne({ userId: user.id });
  const scheduleChanged = day !== undefined || startTime !== undefined || endTime !== undefined || active !== undefined;
  if (scheduleChanged) {
    if (!schedule) {
      schedule = {
        id: newId('sch'),
        userId: user.id,
        day: day || [...WEEKDAYS],
        activeDays: day || [...WEEKDAYS],
        startTime: startTime || "08:30",
        endTime: endTime || "17:00",
        active: active !== undefined ? active : true,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
    } else {
      if (day !== undefined) {
        schedule.day = Array.isArray(day) ? day : [day];
        schedule.activeDays = schedule.day;
      }
      if (startTime !== undefined) schedule.startTime = startTime;
      if (endTime !== undefined) schedule.endTime = endTime;
      if (active !== undefined) schedule.active = active;
      schedule.updatedAt = nowIso();
    }
  }

  await transaction(async (t) => {
    await t.users.save(user);
    if (scheduleChanged) await t.schedules.save(schedule);
  });

  res.json({
    success: true,
    user: contractUser(user),
    schedule: scheduleView(schedule)
  });
};

app.get('/users/:id/profile', requireAuth, handleGetUserProfile);
app.get('/api/users/:id/profile', requireAuth, handleGetUserProfile);
app.put('/users/:id/profile', requireAuth, handleUpdateUserProfile);
app.put('/api/users/:id/profile', requireAuth, handleUpdateUserProfile);

// Activity feed entry
function activity(userId, type, itemId, details, timestamp = nowIso()) {
  const activityId = newId('act');
  return { activityId, id: activityId, userId, type, itemId: itemId || null, timestamp, details };
}

const contractItem = (item) => ({
  itemId: item.itemId || item.id,
  userId: item.userId,
  name: item.name,
  rfidUid: item.rfidUid,
  type: item.type,
  status: item.status
});

// 3. GET /items, POST /items, PUT /items/:id, DELETE /items/:id
const handleGetItems = async (req, res) => {
  const { type, status, bagId } = req.query;
  let items = await store.items.find({ userId: req.user.id });

  if (type) {
    items = items.filter(i => (i.type || '').toUpperCase() === String(type).toUpperCase());
  }
  if (status) {
    items = items.filter(i => (i.status || '').toUpperCase() === String(status).toUpperCase());
  }
  if (bagId) {
    items = items.filter(i => i.bagId === bagId);
  }

  const formattedItems = items.map(item => ({
    itemId: item.itemId || item.id,
    id: item.itemId || item.id,
    userId: item.userId,
    name: item.name,
    rfidUid: item.rfidUid,
    type: item.type || "REGULAR",
    status: item.status || "IN_BAG",
    category: item.category || "General",
    importance: item.importance || "medium",
    bagId: item.bagId,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  }));

  res.json({ success: true, items: formattedItems });
};

const handleCreateItem = async (req, res) => {
  const { name, rfidUid, type, status, category, importance, bagId } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: "Item name is required" });
  }

  const userId = req.user.id;
  const targetBag = await store.bags.findOne(bagId ? { id: bagId, userId } : { userId });
  if (!targetBag) {
    return res.status(404).json({ success: false, error: "Bag not found for this user." });
  }

  const itemId = newId('item');
  const newItem = {
    id: itemId,
    itemId,
    userId,
    bagId: targetBag.id,
    name: name.trim(),
    category: category || "General",
    rfidUid: normalizeUid(rfidUid) || randomPlaceholderUid(),
    rfidPairedAt: normalizeUid(rfidUid) ? nowIso() : null,
    type: (type && String(type).toUpperCase() === 'TEMPORARY') ? 'TEMPORARY' : 'REGULAR',
    status: (status && String(status).toUpperCase() === 'REMOVED') ? 'REMOVED' : 'IN_BAG',
    importance: importance || "medium",
    createdAt: nowIso(),
    updatedAt: nowIso()
  };

  await transaction(async (t) => {
    await t.items.insert(newItem);
    await t.activities.insert(activity(userId, "ITEM_ADDED", itemId, `Added ${newItem.name} (${newItem.type}) to bag`));
  });

  res.status(201).json({ success: true, item: contractItem(newItem) });
};

const handleUpdateItem = async (req, res) => {
  const { name, rfidUid, type, status, category, importance } = req.body;
  const item = await store.items.findOne({ id: req.params.id, userId: req.user.id });
  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found" });
  }

  const oldStatus = item.status;
  let statusChange = null;

  if (typeof name === 'string' && name.trim()) item.name = name.trim();
  if (rfidUid && normalizeUid(rfidUid)) {
    item.rfidUid = normalizeUid(rfidUid);
    item.rfidPairedAt = nowIso();
  }
  if (type) item.type = (String(type).toUpperCase() === 'TEMPORARY') ? 'TEMPORARY' : 'REGULAR';
  if (category) item.category = category;
  if (importance) item.importance = importance;
  if (status) {
    const newStatus = (String(status).toUpperCase() === 'REMOVED') ? 'REMOVED' : 'IN_BAG';
    if (oldStatus !== newStatus) {
      item.status = newStatus;
      statusChange = newStatus === 'REMOVED' ? 'ITEM_REMOVED' : 'ITEM_RETURNED';
    }
  }
  item.updatedAt = nowIso();

  await transaction(async (t) => {
    await t.items.save(item);
    if (statusChange) await t.activities.insert(activity(item.userId, statusChange, item.itemId, `${item.name} status updated to ${item.status}`));
  });

  if (statusChange) {
    await dispatchNotification({
      userId: item.userId,
      type: statusChange,
      title: statusChange === 'ITEM_REMOVED' ? `${item.name} Removed` : `${item.name} Returned`,
      message: `${item.name} was marked as ${item.status.toLowerCase().replace('_', ' ')}.`,
      data: { item }
    });
  }

  res.json({ success: true, item: contractItem(item) });
};

const handleDeleteItem = async (req, res) => {
  const item = await store.items.findOne({ id: req.params.id, userId: req.user.id });
  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found" });
  }
  await deleteItemAndReminders(item);
  res.json({ success: true, message: `Item ${item.name} deleted successfully` });
};

app.get('/items', requireAuth, handleGetItems);
app.post('/items', requireAuth, handleCreateItem);
app.put('/items/:id', requireAuth, handleUpdateItem);
app.delete('/items/:id', requireAuth, handleDeleteItem);

// 4. POST /rfid/register & /api/rfid/register
const handleRfidRegister = async (req, res) => {
  const { itemId, rfidUid } = req.body;
  if (!itemId || !rfidUid) {
    return res.status(400).json({ success: false, error: "Both itemId and rfidUid are required." });
  }

  const cleanUid = normalizeUid(rfidUid);
  if (!cleanUid) {
    return res.status(400).json({ success: false, error: "Valid hexadecimal RFID UID is required." });
  }

  const item = await store.items.findOne({ id: itemId, userId: req.user.id });
  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found." });
  }

  item.rfidUid = cleanUid;
  item.rfidPairedAt = nowIso();
  item.updatedAt = nowIso();
  await store.items.save(item);

  res.json({
    success: true,
    message: "RFID UID successfully linked to item",
    item: contractItem(item)
  });
};

app.post('/rfid/register', requireAuth, handleRfidRegister);
app.post('/api/rfid/register', requireAuth, handleRfidRegister);

// 5. POST /rfid/scan & /api/rfid/scan
// Hardware scan ingestion endpoint (ESP32 sends { uid, timestamp })
// Core state machine: flips status IN_BAG <-> REMOVED -> writes Activity -> triggers notification
const handleRfidScan = async (req, res) => {
  const { uid, timestamp, hardwareId } = req.body;
  if (!uid) {
    return res.status(400).json({ success: false, error: "RFID UID is required." });
  }

  const cleanUid = normalizeUid(uid);
  // Only items belonging to the scanning bag's owner can match
  const ownerId = req.deviceBag.userId;
  const item = await findItemWithUid(ownerId, cleanUid);
  const scanTimestamp = timestamp || nowIso();

  if (!item || !cleanUid) {
    return res.status(200).json({
      success: true,
      recognized: false,
      uid: cleanUid,
      message: "Unregistered RFID tag scanned. No item matched.",
      timestamp: scanTimestamp
    });
  }

  const prevStatus = item.status || 'IN_BAG';
  const newStatus = (prevStatus === 'IN_BAG') ? 'REMOVED' : 'IN_BAG';
  const activityType = (newStatus === 'REMOVED') ? 'ITEM_REMOVED' : 'ITEM_RETURNED';

  item.status = newStatus;
  item.updatedAt = scanTimestamp;

  const activityRecord = activity(item.userId, activityType, item.itemId || item.id,
    activityType === 'ITEM_REMOVED' ? `${item.name} was removed from the bag` : `${item.name} was returned to the bag`,
    scanTimestamp);

  await transaction(async (t) => {
    await t.items.save(item);
    await t.activities.insert(activityRecord);
  });

  const notification = await dispatchNotification({
    userId: item.userId,
    type: activityType,
    title: activityType === 'ITEM_REMOVED' ? `${item.name} Removed` : `${item.name} Returned`,
    message: activityType === 'ITEM_REMOVED'
      ? `${item.name} has been removed from your backpack.`
      : `${item.name} is safely back inside your backpack.`,
    data: {
      itemId: item.itemId || item.id,
      rfidUid: cleanUid,
      status: newStatus,
      hardwareId: hardwareId || null,
      timestamp: scanTimestamp
    }
  });

  res.json({
    success: true,
    recognized: true,
    item: contractItem(item),
    transition: {
      from: prevStatus,
      to: newStatus
    },
    activity: activityRecord,
    notification,
    eventType: activityType,
    timestamp: scanTimestamp
  });
};

app.post('/rfid/scan', requireDevice, handleRfidScan);
app.post('/api/rfid/scan', requireDevice, handleRfidScan);

// 6. POST /bag/event & /api/bag/event
// Hardware sends { event: OPEN/CLOSE, timestamp }. The bag's open/closed state
// is saved for the dashboard. Opening the bag while guard mode is on raises a
// security alert (phone notification + email, and the ESP32 flashes its LED).
const handleBagEvent = async (req, res) => {
  const { event, timestamp, hardwareId } = req.body;
  if (!event) {
    return res.status(400).json({ success: false, error: "Event ('OPEN' or 'CLOSE') is required." });
  }

  const isOpened = String(event).toUpperCase().includes('OPEN');
  const activityType = isOpened ? 'BAG_OPENED' : 'BAG_CLOSED';
  const eventTimestamp = timestamp || nowIso();

  // From the ESP32: the device key identifies the bag. From the app: the
  // signed-in user's bag with that hardware ID (or their first bag).
  const targetUserId = req.deviceBag ? req.deviceBag.userId : req.user.id;
  const bag = req.deviceBag
    || (hardwareId && await store.bags.findOne({ userId: targetUserId, hardwareId: { eq: String(hardwareId) } }))
    || await store.bags.findOne({ userId: targetUserId });

  const securityAlert = isOpened && !!(bag && bag.guardMode);
  const activityRecord = activity(targetUserId, activityType, null,
    isOpened ? "Backpack zipper opened" : "Backpack zipper secured and closed", eventTimestamp);

  await transaction(async (t) => {
    if (bag) await t.bags.update(bag.id, { isOpen: isOpened, lastEventAt: eventTimestamp });
    await t.activities.insert(activityRecord);
    if (securityAlert) {
      await t.activities.insert(activity(targetUserId, 'SECURITY_ALERT', null, `${bag.name} was opened while guard mode was on`, eventTimestamp));
    }
  });

  // A security alert replaces the ordinary "bag opened" notification
  const notification = securityAlert
    ? await dispatchNotification({
      userId: targetUserId,
      type: 'SECURITY_ALERT',
      title: `🚨 ${bag.name} was opened`,
      message: `Your bag was opened while guard mode was on. If this wasn't you, check it now.`,
      data: { bagId: bag.id, bagName: bag.name, timestamp: eventTimestamp }
    })
    : await dispatchNotification({
      userId: targetUserId,
      type: activityType,
      title: isOpened ? "Bag Opened" : "Bag Closed",
      message: isOpened ? "Your backpack was opened." : "Your backpack was closed.",
      data: {
        event: activityType,
        bagId: bag ? bag.id : null,
        hardwareId: hardwareId || (bag ? bag.hardwareId : null),
        timestamp: eventTimestamp
      }
    });

  res.json({
    success: true,
    event: activityType,
    timestamp: eventTimestamp,
    isOpen: isOpened,
    guardMode: !!(bag && bag.guardMode),
    securityAlert,
    activity: activityRecord,
    notification
  });
};

app.post('/bag/event', requireUserOrDevice, handleBagEvent);
app.post('/api/bag/event', requireUserOrDevice, handleBagEvent);

// ----------------------------------------------------
// GUARD (SECURITY) MODE
// While it's on, opening the bag raises a security alert.
// It can be switched in the app or on the bag (ESP32 serial 'g').
// ----------------------------------------------------
async function setGuardMode(bag, guardMode, source) {
  const updated = await transaction(async (t) => {
    const saved = await t.bags.update(bag.id, { guardMode, guardChangedAt: nowIso(), updatedAt: nowIso() });
    await t.activities.insert(activity(bag.userId, guardMode ? 'GUARD_ON' : 'GUARD_OFF', null,
      `Guard mode turned ${guardMode ? 'on' : 'off'} for ${bag.name}${source === 'device' ? ' (on the bag)' : ''}`));
    return saved;
  });
  return updated;
}

// ----------------------------------------------------
// CONNECTING A BAG'S ESP32 WITH A SHORT CODE
// Instead of copying the 40-character device key, the app shows a one-time
// code (e.g. K7QX-M2PA, valid 10 minutes). It's typed on the bag's setup page
// (or sent as LINK:<code> over USB) and the ESP32 swaps it for the key.
// ----------------------------------------------------
const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const LINK_CODE_MS = 10 * 60 * 1000;
const hashLinkCode = (code) => crypto.createHash('sha256').update(`beepack-link:${code}`).digest('hex');
const cleanLinkCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function newLinkCode() {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => LINK_CODE_ALPHABET[b % LINK_CODE_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

app.post('/api/user/bags/:id/link-code', requireAuth, async (req, res) => {
  const bag = await store.bags.findOne({ id: req.params.id, userId: req.user.id });
  if (!bag) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }
  const code = newLinkCode();
  const expiresAt = new Date(Date.now() + LINK_CODE_MS).toISOString();
  ensureDeviceKey(bag);
  await store.bags.save({ ...bag, linkCodeHash: hashLinkCode(cleanLinkCode(code)), linkCodeExpiresAt: expiresAt });
  res.json({ success: true, code, expiresAt });
});

// ESP32: swap a link code for this bag's device key (works once)
app.post('/api/device/link', async (req, res) => {
  const code = cleanLinkCode(req.body.code);
  if (code.length !== 8) {
    return res.status(400).json({ success: false, error: "Enter the 8-character code shown in the app." });
  }
  const bag = await store.bags.findOne({ linkCodeHash: { eq: hashLinkCode(code) } });
  if (!bag || !bag.linkCodeExpiresAt || new Date(bag.linkCodeExpiresAt) < new Date()) {
    return res.status(404).json({ success: false, error: "That code isn't valid or has expired. Get a new one in the app." });
  }
  // One use only: clear it (the update only succeeds if the code is still there)
  const [claimed] = await store.bags.updateWhere(
    { id: bag.id, linkCodeHash: { eq: hashLinkCode(code) } },
    { linkCodeHash: null, linkCodeExpiresAt: null, deviceLinkedAt: nowIso() }
  );
  if (!claimed) {
    return res.status(404).json({ success: false, error: "That code was already used. Get a new one in the app." });
  }
  await store.activities.insert(activity(bag.userId, 'DEVICE_LINKED', null, `A BeePack device was connected to ${bag.name}`));
  res.json({ success: true, deviceKey: claimed.deviceKey, bag: { id: claimed.id, name: claimed.name } });
});

// App: turn guard mode on or off for one of your bags
app.post('/api/user/bags/:id/guard', requireAuth, async (req, res) => {
  const { guardMode } = req.body;
  if (typeof guardMode !== 'boolean') {
    return res.status(400).json({ success: false, error: "guardMode must be true or false." });
  }
  const bag = await store.bags.findOne({ id: req.params.id, userId: req.user.id });
  if (!bag) {
    return res.status(404).json({ success: false, error: "Bag not found or unauthorized" });
  }
  const updated = !!bag.guardMode === guardMode ? bag : await setGuardMode(bag, guardMode, 'app');
  res.json({ success: true, bag: updated });
});

// ESP32: what the bag needs to know (its items and guard mode), asked at start-up
app.get('/api/device/status', requireDevice, async (req, res) => {
  const bag = req.deviceBag;
  const items = (await store.items.find({ userId: bag.userId, bagId: bag.id })).filter(isPaired);
  res.json({
    success: true,
    bag: { id: bag.id, name: bag.name },
    guardMode: !!bag.guardMode,
    isOpen: typeof bag.isOpen === 'boolean' ? bag.isOpen : null,
    registered: deviceItemList(items)
  });
});

// ESP32: guard mode switched on the bag itself. Without { guardMode } it toggles.
app.post('/api/device/guard', requireDevice, async (req, res) => {
  const bag = req.deviceBag;
  const wanted = typeof req.body.guardMode === 'boolean' ? req.body.guardMode : !bag.guardMode;
  const updated = !!bag.guardMode === wanted ? bag : await setGuardMode(bag, wanted, 'device');
  res.json({ success: true, guardMode: !!updated.guardMode });
});

// ----------------------------------------------------
// PHONE NOTIFICATIONS (push, Firebase Cloud Messaging)
// ----------------------------------------------------
app.get('/api/push/config', (req, res) => {
  res.json({ success: true, enabled: push.isConfigured() });
});

// The app sends its phone's push token after the user allows notifications
app.post('/api/push/register', requireAuth, async (req, res) => {
  const { token, platform } = req.body;
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return res.status(400).json({ success: false, error: "A push token is required." });
  }
  await push.registerToken(req.user.id, token, platform);
  res.json({ success: true, enabled: push.isConfigured() });
});

// Signing out on a phone stops its notifications
app.post('/api/push/unregister', requireAuth, async (req, res) => {
  const { token } = req.body;
  if (typeof token === 'string' && token) await push.unregisterToken(req.user.id, token);
  res.json({ success: true });
});

app.post('/api/push/test', requireAuth, async (req, res) => {
  if (!push.isConfigured()) {
    return res.status(503).json({ success: false, error: "Phone notifications aren't set up on this server yet." });
  }
  if ((await store.pushTokens.count({ userId: req.user.id })) === 0) {
    return res.status(404).json({ success: false, error: "No phone is set up yet. Open the BeePack app on your phone and allow notifications." });
  }
  const result = await push.sendPushToUser(req.user.id, {
    title: 'BeePack notifications are on',
    body: "You'll get alerts here when something's missing from your bag or it's opened in guard mode.",
    data: { type: 'TEST' }
  });
  res.json({ success: result.sent > 0, ...result });
});

// 7. Reminders: POST /reminders, GET /reminders, DELETE /reminders/:id, POST /reminders/:id/trigger
const handleCreateReminder = async (req, res) => {
  const { itemId, reminderTime, message } = req.body;
  if (!reminderTime) {
    return res.status(400).json({ success: false, error: "reminderTime is required." });
  }

  const due = new Date(reminderTime);
  if (isNaN(due.getTime())) {
    return res.status(400).json({ success: false, error: "Invalid reminderTime date format." });
  }

  const userId = req.user.id;
  const item = itemId ? await store.items.findOne({ id: itemId, userId }) : null;
  if (itemId && !item) {
    return res.status(404).json({ success: false, error: "Item not found." });
  }

  const reminderId = newId('rem');
  const reminderRecord = {
    reminderId,
    id: reminderId,
    userId,
    itemId: itemId || null,
    reminderTime: due.toISOString(),
    status: "PENDING",
    message: message || (item ? `Pack your ${item.name}` : "Backpack reminder"),
    createdAt: nowIso()
  };

  await transaction(async (t) => {
    await t.reminders.insert(reminderRecord);
    await t.activities.insert(activity(userId, "REMINDER_CREATED", itemId, reminderRecord.message));
  });
  refreshScheduler(); // so it fires on time

  res.status(201).json({
    success: true,
    reminder: {
      reminderId: reminderRecord.reminderId,
      userId: reminderRecord.userId,
      itemId: reminderRecord.itemId,
      reminderTime: reminderRecord.reminderTime,
      status: reminderRecord.status
    }
  });
};

const handleGetReminders = async (req, res) => {
  const { status } = req.query;
  let reminders = await store.reminders.find({ userId: req.user.id });
  if (status) {
    reminders = reminders.filter(r => String(r.status).toUpperCase() === String(status).toUpperCase());
  }

  res.json({
    success: true,
    reminders: reminders.map(r => ({
      reminderId: r.reminderId || r.id,
      userId: r.userId,
      itemId: r.itemId,
      reminderTime: r.reminderTime,
      status: r.status,
      message: r.message
    }))
  });
};

const handleDeleteReminder = async (req, res) => {
  const [cancelled] = await store.reminders.updateWhere({ id: req.params.id, userId: req.user.id }, { status: "CANCELLED" });
  if (!cancelled) {
    return res.status(404).json({ success: false, error: "Reminder not found" });
  }
  refreshScheduler();
  res.json({ success: true, message: "Reminder cancelled successfully" });
};

// Trigger reminder immediately (dispatches notification and email)
const handleTriggerReminder = async (req, res) => {
  const [reminder] = await store.reminders.updateWhere(
    { id: req.params.id, userId: req.user.id },
    { status: "FIRED", firedAt: nowIso() }
  );
  if (!reminder) {
    return res.status(404).json({ success: false, error: "Reminder not found" });
  }

  const item = reminder.itemId ? await store.items.findOne({ id: reminder.itemId, userId: reminder.userId }) : null;
  const itemName = item ? item.name : "Tracked Belonging";

  const notification = await dispatchNotification({
    userId: reminder.userId,
    type: "REMINDER_FIRED",
    title: `Reminder: ${itemName}`,
    message: reminder.message || `Don't forget to pack your ${itemName}!`,
    data: {
      reminderId: reminder.reminderId || reminder.id,
      itemId: reminder.itemId
    }
  });

  res.json({
    success: true,
    message: `Reminder fired successfully and email sent to user.`,
    reminder,
    notification
  });
};

app.post('/reminders', requireAuth, handleCreateReminder);
app.post('/api/reminders', requireAuth, handleCreateReminder);
app.get('/reminders', requireAuth, handleGetReminders);
app.get('/api/reminders', requireAuth, handleGetReminders);
app.delete('/reminders/:id', requireAuth, handleDeleteReminder);
app.delete('/api/reminders/:id', requireAuth, handleDeleteReminder);
app.post('/reminders/:id/trigger', requireAuth, handleTriggerReminder);
app.post('/api/reminders/:id/trigger', requireAuth, handleTriggerReminder);

// 7b. Email Notifications Outbox & Testing APIs
app.get('/api/emails', requireAuth, async (req, res) => {
  let emails = await store.sentEmails.find({ userId: req.user.id });
  const { type } = req.query;
  if (type) {
    emails = emails.filter(e => e.type === String(type).toUpperCase());
  }
  res.json({ success: true, count: emails.length, emails });
});

app.get('/api/emails/:id', requireAuth, async (req, res) => {
  const email = await store.sentEmails.findOne({ id: req.params.id, userId: req.user.id });
  if (!email) {
    return res.status(404).json({ success: false, error: "Email not found" });
  }
  if (req.query.format === 'html') {
    res.setHeader('Content-Type', 'text/html');
    return res.send(email.html);
  }
  res.json({ success: true, email });
});

app.post('/api/emails/test', requireAuth, async (req, res) => {
  try {
    const { type = 'BAG_OPENED' } = req.body;
    const user = req.user;
    const to = user.email; // test emails only ever go to the signed-in user
    const userName = user.name;
    const bag = (await store.bags.findOne({ userId: user.id })) || { name: 'My Bag', hardwareId: '' };

    let result;
    if (type === 'BAG_CLOSED') {
      result = await sendBagClosedEmail({ userId: user.id, timeZone: user.timeZone, to, userName, bagName: bag.name, timestamp: nowIso(), hardwareId: bag.hardwareId });
    } else if (type === 'REMINDER' || type === 'REMINDER_FIRED') {
      result = await sendReminderEmail({ userId: user.id, timeZone: user.timeZone, to, userName, itemName: 'Laptop Charger', reminderMessage: 'Pack charger before leaving for evening lab!', dueTime: nowIso(), bagName: bag.name });
    } else {
      result = await sendBagOpenedEmail({ userId: user.id, timeZone: user.timeZone, to, userName, bagName: bag.name, timestamp: nowIso(), hardwareId: bag.hardwareId });
    }

    res.json({ success: true, message: `Test email (${type}) sent successfully to ${to}`, email: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8. GET /activity & /api/activity (Timeline feed)
const handleGetActivity = async (req, res) => {
  const { limit = 50, type } = req.query;
  let activities = await store.activities.find({ userId: req.user.id });
  if (type) {
    activities = activities.filter(a => String(a.type).toUpperCase() === String(type).toUpperCase());
  }

  activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const count = Math.min(parseInt(limit, 10) || 50, 100);
  const sliced = activities.slice(0, count).map(a => ({
    activityId: a.activityId || a.id,
    userId: a.userId,
    type: a.type,
    itemId: a.itemId,
    timestamp: a.timestamp,
    details: a.details
  }));

  res.json({ success: true, activities: sliced });
};

app.get('/activity', requireAuth, handleGetActivity);
app.get('/api/activity', requireAuth, handleGetActivity);

// 9. GET & PUT /notifications/settings
const NOTIFICATION_SETTING_KEYS = ['emailEnabled', 'pushEnabled', 'notifyOnMissing', 'notifyOnSecurityAlert', 'notifyOnBagEvents', 'notifyOnItemRemoved', 'notifyOnReminders'];

const handleGetNotificationSettings = async (req, res) => {
  const { settings } = await getOrCreateNotificationSettings(req.user.id);
  res.json({ success: true, settings });
};

const handleUpdateNotificationSettings = async (req, res) => {
  const changes = pickDefined(req.body, NOTIFICATION_SETTING_KEYS);
  const { settings, created } = await getOrCreateNotificationSettings(req.user.id, changes);
  if (!created) {
    Object.assign(settings, changes, { updatedAt: nowIso() });
    await store.notificationSettings.save(settings);
  }
  res.json({ success: true, settings });
};

app.get('/notifications/settings', requireAuth, handleGetNotificationSettings);
app.get('/api/notifications/settings', requireAuth, handleGetNotificationSettings);
app.put('/notifications/settings', requireAuth, handleUpdateNotificationSettings);
app.put('/api/notifications/settings', requireAuth, handleUpdateNotificationSettings);

// 10. Interactive API Documentation & Postman Export
app.get('/docs/postman', (req, res) => {
  const collectionPath = path.join(__dirname, 'beepack_postman_collection.json');
  if (fs.existsSync(collectionPath)) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="beepack_postman_collection.json"');
    return res.sendFile(collectionPath);
  }
  res.status(404).json({ success: false, error: "Postman collection not found" });
});

app.get('/docs', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>BeePack API Documentation — Person 2</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #090D16;
      --card: #121826;
      --border: #1E293B;
      --accent: #00E5FF;
      --accent-dim: rgba(0, 229, 255, 0.12);
      --green: #10B981;
      --amber: #F59E0B;
      --purple: #8B5CF6;
      --text: #F1F5F9;
      --text-muted: #94A3B8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Outfit', sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 40px 20px;
    }
    .container { max-width: 1000px; margin: 0 auto; }
    header {
      margin-bottom: 36px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 700;
      text-transform: uppercase;
      background: var(--accent-dim);
      color: var(--accent);
      border: 1px solid rgba(0, 229, 255, 0.3);
    }
    h1 { font-size: 2.2rem; font-weight: 700; margin-top: 8px; }
    p.subtitle { color: var(--text-muted); font-size: 1.05rem; }
    .btn-download {
      background: linear-gradient(135deg, #00E5FF, #0088FF);
      color: #000;
      font-weight: 700;
      padding: 10px 18px;
      border-radius: 8px;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      transition: opacity 0.2s;
    }
    .btn-download:hover { opacity: 0.9; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 24px;
      margin-bottom: 24px;
    }
    .card h2 { font-size: 1.3rem; margin-bottom: 12px; color: var(--accent); }
    .endpoint {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 8px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.95rem;
    }
    .method {
      padding: 3px 8px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 0.8rem;
    }
    .post { background: rgba(16, 185, 129, 0.15); color: #10B981; border: 1px solid rgba(16, 185, 129, 0.3); }
    .get { background: rgba(0, 229, 255, 0.15); color: #00E5FF; border: 1px solid rgba(0, 229, 255, 0.3); }
    .put { background: rgba(245, 158, 11, 0.15); color: #F59E0B; border: 1px solid rgba(245, 158, 11, 0.3); }
    .delete { background: rgba(239, 68, 68, 0.15); color: #EF4444; border: 1px solid rgba(239, 68, 68, 0.3); }
    pre {
      background: #060910;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.85rem;
      color: #38BDF8;
      overflow-x: auto;
      margin-top: 8px;
    }
    .state-machine {
      display: flex;
      align-items: center;
      justify-content: space-around;
      background: #080D1A;
      border: 1px dashed var(--accent);
      border-radius: 10px;
      padding: 20px;
      margin: 16px 0;
      text-align: center;
    }
    .node {
      background: var(--card);
      border: 1px solid var(--border);
      padding: 10px 18px;
      border-radius: 8px;
      font-weight: 700;
    }
    .arrow { color: var(--accent); font-size: 1.5rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <span class="badge">Person 2: Backend & APIs</span>
        <h1>BeePack Backend APIs</h1>
        <p class="subtitle">"Beep before you leave." Shared Contracts & Hardware/Frontend Specifications.</p>
      </div>
      <a href="/docs/postman" class="btn-download">
        <span>📦</span> Download Postman Collection
      </a>
    </header>

    <div class="card">
      <h2>Authentication</h2>
      <p style="color: var(--text-muted); margin-bottom: 8px;"><strong>Sign in with Google:</strong> get a Google ID token (Google Identity Services on the web, native Google sign-in in the app) and send it to <code>POST /api/auth/google</code> as <code>{ "idToken": "…" }</code> (or <code>POST /auth/verify</code>). The server checks it with Google. <code>GET /api/auth/config</code> returns the Google client ID to use. In development only, <code>{ "email", "name" }</code> without a token is also accepted.</p>
      <p style="color: var(--text-muted); margin-bottom: 8px;"><strong>App requests:</strong> send the returned token on every other request as <code>Authorization: Bearer &lt;token&gt;</code>. A user can only access their own data; a <code>userId</code> in the query, body or path must be the signed-in user (otherwise 403).</p>
      <p style="color: var(--text-muted); margin-bottom: 8px;"><strong>ESP32 requests</strong> (<code>/api/hardware/scan</code>, <code>/rfid/scan</code>, <code>/bag/event</code>): send the bag's device key as <code>X-Device-Key</code>. The key identifies the bag and its owner. Get it from <code>GET /api/user/bags</code> (field <code>deviceKey</code>) or in the app under Settings → Device &amp; server.</p>
      <p style="color: var(--text-muted);">Errors are JSON: <code>{ "success": false, "error": "…" }</code> with 400 (bad input), 401 (not signed in / bad device key), 403 (not yours), 404 (not found) or 503 (server unavailable).</p>
    </div>

    <div class="card">
      <h2>Guard Mode, Alerts &amp; Phone Notifications</h2>
      <p style="color: var(--text-muted); margin-bottom: 8px;">Opening a bag while guard mode is on raises a <code>SECURITY_ALERT</code>. A hardware scan on a bag day with items missing raises <code>MISSING_ITEM</code>. Alerts go to the user's phones (Firebase Cloud Messaging) and email, following their notification settings.</p>
      <div style="margin-bottom: 10px;">
        <div class="endpoint"><span class="method post">POST</span> <span>/api/user/bags/:id/guard</span></div>
        <pre>// App (Bearer token). Body: { "guardMode": true }</pre>
      </div>
      <div style="margin-bottom: 10px;">
        <div class="endpoint"><span class="method get">GET</span> <span>/api/device/status</span></div>
        <div class="endpoint"><span class="method post">POST</span> <span>/api/device/guard</span></div>
        <pre>// ESP32 (X-Device-Key). Status -> { bag, guardMode, isOpen, registered: [{ uid, name }] }
// Guard: { "guardMode": true } sets it, an empty body toggles it</pre>
      </div>
      <div>
        <div class="endpoint"><span class="method get">GET</span> <span>/api/push/config</span></div>
        <div class="endpoint"><span class="method post">POST</span> <span>/api/push/register</span></div>
        <div class="endpoint"><span class="method post">POST</span> <span>/api/push/unregister</span></div>
        <div class="endpoint"><span class="method post">POST</span> <span>/api/push/test</span></div>
        <pre>// App (Bearer token). Register: { "token": "&lt;FCM token&gt;", "platform": "android" }
// /api/bag/event replies with { isOpen, guardMode, securityAlert }; /api/hardware/scan with { registered, guardMode }</pre>
      </div>
    </div>

    <div class="card">
      <h2>Core Item State Machine</h2>
      <p style="color: var(--text-muted); margin-bottom: 8px;">Hardware scans directly trigger transitions between IN_BAG and REMOVED:</p>
      <div class="state-machine">
        <div class="node" style="color: var(--green);">IN_BAG</div>
        <div class="arrow">⇄</div>
        <div class="node" style="color: var(--amber);">REMOVED</div>
      </div>
      <p style="font-size: 0.9rem; color: var(--text-muted);">
        Every scan to <code>POST /rfid/scan</code> looks up the item UID, toggles the state, records an Activity entry (<code>ITEM_REMOVED</code> or <code>ITEM_RETURNED</code>), and dispatches notifications.
      </p>
    </div>

    <div class="card">
      <h2>Hardware Endpoints (ESP32 Integration)</h2>
      <p style="color: var(--text-muted); margin-bottom: 12px;">Only two endpoints are used by the ESP32 hardware:</p>

      <div style="margin-bottom: 16px;">
        <div class="endpoint">
          <span class="method post">POST</span>
          <span>/rfid/scan</span>
          <span style="color: var(--text-muted); font-size: 0.85rem;">— Trigger on item RFID scan</span>
        </div>
        <pre>{
  "uid": "E2801160",
  "timestamp": "2026-09-12T10:50:00.000Z",
  "hardwareId": "ESP32-BAG-01"
}</pre>
      </div>

      <div>
        <div class="endpoint">
          <span class="method post">POST</span>
          <span>/bag/event</span>
          <span style="color: var(--text-muted); font-size: 0.85rem;">— Zipper Open/Close event</span>
        </div>
        <pre>{
  "event": "OPEN", // or "CLOSE"
  "timestamp": "2026-09-12T10:50:00.000Z",
  "hardwareId": "ESP32-BAG-01"
}</pre>
      </div>
    </div>

    <div class="card">
      <h2>Frontend REST API Endpoints</h2>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method post">POST</span> <span>/auth/verify</span></div>
        <pre>// Body: { "idToken": "&lt;Google ID token&gt;" } -> Returns { success: true, token, user }</pre>
      </div>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method get">GET</span> <span>/users/:id/profile</span></div>
        <div class="endpoint"><span class="method put">PUT</span> <span>/users/:id/profile</span></div>
      </div>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method get">GET</span> <span>/items</span></div>
        <div class="endpoint"><span class="method post">POST</span> <span>/items</span></div>
        <div class="endpoint"><span class="method put">PUT</span> <span>/items/:id</span></div>
        <div class="endpoint"><span class="method delete">DELETE</span> <span>/items/:id</span></div>
      </div>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method post">POST</span> <span>/rfid/register</span></div>
        <pre>// Body: { "itemId": "item_01", "rfidUid": "E2801160" }</pre>
      </div>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method post">POST</span> <span>/reminders</span></div>
        <div class="endpoint"><span class="method get">GET</span> <span>/reminders</span></div>
      </div>
      <div style="margin-bottom: 16px;">
        <div class="endpoint"><span class="method get">GET</span> <span>/activity</span></div>
      </div>
      <div>
        <div class="endpoint"><span class="method get">GET</span> <span>/notifications/settings</span></div>
        <div class="endpoint"><span class="method put">PUT</span> <span>/notifications/settings</span></div>
      </div>
    </div>
  </div>
</body>
</html>`);
});



// ----------------------------------------------------
// LEGACY BACKWARD COMPATIBILITY (Landing page demo)
// ----------------------------------------------------

// The address the phone app and the ESP32 should use to reach this server.
// Hosted: APP_URL. Running on a laptop: its addresses on the local network.
function serverAddresses() {
  if (process.env.APP_URL) return [process.env.APP_URL.replace(/\/+$/, '')];
  // Neon Function: its public address is built from the branch it runs on
  if (process.env.NEON_BRANCH_ID && process.env.NEON_FUNCTION_HOST_SUFFIX && process.env.BEEPACK_FUNCTION_SLUG) {
    return [`https://${process.env.NEON_BRANCH_ID}-${process.env.BEEPACK_FUNCTION_SLUG}${process.env.NEON_FUNCTION_HOST_SUFFIX}`];
  }
  const addresses = [];
  for (const list of Object.values(require('os').networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) addresses.push(`http://${a.address}:${PORT}`);
    }
  }
  return addresses;
}

app.get('/api/connect-info', (req, res) => {
  // A laptop's network addresses are only shared while developing
  const hosted = !!process.env.APP_URL;
  if (!hosted && process.env.NODE_ENV === 'production') return res.json({ success: true, addresses: [] });
  res.json({ success: true, addresses: serverAddresses() });
});

// Public reachability check (used by the app's "Test Connection" and by hosts).
// Add ?deep=1 to also check the database; plain checks don't touch it, so
// uptime pings don't keep a hosted database (Neon) awake.
app.get('/api/health', async (req, res) => {
  if (!req.query.deep) {
    return res.json({ success: true, service: 'beepack', time: nowIso() });
  }
  try {
    await database.db.query('SELECT 1');
    res.json({ success: true, service: 'beepack', database: 'ok', time: nowIso() });
  } catch (err) {
    res.status(503).json({ success: false, service: 'beepack', database: 'unavailable', time: nowIso() });
  }
});

app.get('/api/lists', async (req, res) => {
  res.json({ success: true, lists: await store.lists.find() });
});

app.get('/api/items', requireAuth, handleGetItems);

app.get('/api/scans', requireAuth, async (req, res) => {
  res.json({ success: true, scans: await store.scans.find({ userId: req.user.id }, { limit: 20 }) });
});

// Same as /api/bag/check
app.post('/api/scans', requireAuth, handleBagCheck);

app.get('/api/analytics', requireAuth, async (req, res) => {
  const userId = req.user.id;
  const [scans, totalItems, totalBags] = await Promise.all([
    store.scans.find({ userId }),
    store.items.count({ userId }),
    store.bags.count({ userId })
  ]);
  const totalScans = scans.length;
  const perfectScans = scans.filter(s => s.isAllPresent).length;

  res.json({
    success: true,
    analytics: {
      total_scans: totalScans,
      perfect_scans: perfectScans,
      overall_readiness_pct: totalScans > 0 ? Math.round((perfectScans / totalScans) * 100) : 100,
      total_tracked_items: totalItems,
      total_bags: totalBags,
      last_scan: scans[0] || null
    }
  });
});

// Reset database
// Wipes all data, so it only exists when explicitly enabled (tests / local dev)
app.post('/api/reset-db', async (req, res) => {
  if (process.env.ALLOW_DB_RESET !== 'true') {
    return res.status(404).json({ success: false, error: "Not found" });
  }
  await database.reset();
  res.json({ success: true, message: "Database reset to defaults" });
});

// Neon Function Trigger: fires due reminders on a schedule (the online server
// isn't running all the time, so it can't keep its own timer). Neon strips
// x-neon-* headers sent by anyone else, so this header proves the call is
// Neon's own; it must match the invocation id in the body.
app.post('/api/internal/reminders', async (req, res) => {
  const invocation = req.headers['x-neon-trigger-invocation-id'];
  if (process.env.BEEPACK_RUNTIME !== 'neon-function' || !invocation || invocation !== (req.body && req.body.invocation_id)) {
    return res.status(404).json({ success: false, error: 'Not found' });
  }
  const fired = await checkPendingReminders();
  res.json({ success: true, fired: fired.length });
});

// Unknown API routes answer with JSON, not the web page
const API_PREFIXES = ['/api', '/auth', '/users', '/items', '/rfid', '/bag', '/reminders', '/activity', '/notifications'];
app.all('*', (req, res, next) => {
  if (API_PREFIXES.some(p => req.path === p || req.path.startsWith(p + '/'))) {
    return res.status(404).json({ success: false, error: `Not found: ${req.method} ${req.path}` });
  }
  next();
});

// Single Page App Fallback
app.get('*', (req, res) => {
  if (!hasFrontend) {
    return res.json({ success: true, service: 'beepack', message: 'BeePack API. Use the BeePack app.', docs: '/docs' });
  }
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

// Errors become JSON (never an HTML page with a stack trace)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: "Request body isn't valid JSON." });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request body is too large.' });
  }
  if (err && err.message === 'Database unavailable') {
    return res.status(503).json({ success: false, error: 'The server is temporarily unavailable. Try again shortly.' });
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'Something went wrong on the server.' });
});

// Start background reminder scheduler & server when run directly
let server = null;
if (require.main === module) {
  database.ready()
    .then((client) => {
      const where = client.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : 'local PostgreSQL (PGlite, database/data/pgdata)';
      console.log(`  Database: ${where}`);
      console.log(`  Google sign-in: ${google.isConfigured() ? 'on' : 'not configured (set GOOGLE_CLIENT_ID)'}`);
      console.log(`  Phone notifications: ${push.isConfigured() ? 'on (Firebase)' : 'not configured (set FIREBASE_SERVICE_ACCOUNT_FILE)'}`);
      if (process.env.NODE_ENV === 'production' && client.kind !== 'postgres') {
        console.warn('  !! Production without DATABASE_URL: data is stored on this machine only.');
      }
      // Development: database apps can connect to the local database (this computer only)
      const viewerPort = Number(process.env.BEEPACK_DB_VIEWER_PORT || 5433);
      if (client.kind === 'pglite' && process.env.NODE_ENV !== 'production' && viewerPort) {
        return database.openLocalViewerPort(viewerPort)
          .then((port) => {
            if (port) console.log(`  View data: npm run db:view  (or a database app: localhost:${port}, user/password postgres, SSL off)`);
          })
          .catch((err) => console.warn(`  Database viewer port ${viewerPort} not available: ${err.message}`));
      }
    })
    .catch(() => { /* already logged; requests answer 503 until it works */ });

  startScheduler();
  setInterval(() => sessions.deleteExpired().catch(() => {}), 6 * 3600 * 1000).unref();

  server = app.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`  BeePack Server Running!`);
    console.log(`  URL:      http://localhost:${PORT}`);
    console.log(`  API Base: http://localhost:${PORT}/api`);
    console.log(`  Docs:     http://localhost:${PORT}/docs`);
    const phone = serverAddresses().filter(a => !/localhost/.test(a));
    if (phone.length) console.log(`  Phone app & ESP32 address: ${phone.join('  or  ')}`);
    console.log(`======================================================\n`);
  });

  // Close the database cleanly on shutdown (the local database must be closed
  // to keep its files consistent)
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n${signal} received, shutting down...`);
    server.close();
    database.close().catch(() => {}).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// Online server (Neon Function): start the reminder timer on the first request.
// It only runs while the function is awake; the scheduled trigger covers the rest.
let backgroundStarted = false;
function startBackgroundWork() {
  if (backgroundStarted) return;
  backgroundStarted = true;
  startScheduler();
}

module.exports = { app, server, startBackgroundWork };
