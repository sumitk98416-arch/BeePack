/**
 * BeePack (BeePack) — Bundled On-Device Backend & Local JSON Database Engine
 *
 * Enables the Capacitor Android/iOS mobile app to run 100% self-contained with the
 * exact same API routes, JSON database schema, email templates, and reminder scheduler
 * as backend/server.js — while transparently using a live Node/Express server when
 * served over HTTP or when a remote backend URL is configured.
 */
(function (global) {
  'use strict';

  const DB_STORAGE_KEY = 'rb_local_database_v2';
  const SESSIONS_STORAGE_KEY = 'rb_local_sessions_v2';
  const SERVER_URL_STORAGE_KEY = 'rb_backend_url';

  // The server the app uses: one set in Settings, else the one built into the
  // app (frontend/js/config.js), else none (on-device demo mode)
  function serverUrl() {
    const saved = global.localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (saved) return saved;
    const config = global.BEEPACK_CONFIG || {};
    return typeof config.serverUrl === 'string' ? config.serverUrl.trim() : '';
  }

  function createDefaultSeedData() {
    const now = Date.now();
    const daysAgo = (d) => new Date(now - d * 86400000).toISOString();
    const hoursAgo = (h) => new Date(now - h * 3600000).toISOString();
    const nowIso = new Date(now).toISOString();

    return {
      users: [
        {
          id: 'usr_demo_01',
          userId: 'usr_demo_01',
          googleId: 'google_10829482910481',
          name: 'Alex Rivera',
          username: 'alexrivera',
          email: 'alex.rivera@example.com',
          avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
          profileImage: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
          useCase: 'student',
          emailVerified: true,
          userType: 'student',
          onboardingCompleted: true,
          onboardingStep: 6,
          createdAt: daysAgo(14),
          updatedAt: nowIso
        }
      ],
      schedules: [
        {
          id: 'sch_demo_01',
          userId: 'usr_demo_01',
          day: ['mon', 'tue', 'wed', 'thu', 'fri'],
          activeDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
          startTime: '08:30',
          endTime: '17:00',
          active: true,
          createdAt: daysAgo(14),
          updatedAt: nowIso
        }
      ],
      bags: [
        {
          id: 'bag_demo_01',
          userId: 'usr_demo_01',
          name: 'My College Bag',
          hardwareId: 'ESP32-BAG-01',
          isDefault: true,
          createdAt: daysAgo(14),
          updatedAt: nowIso
        }
      ],
      items: [
        {
          id: 'item_01', itemId: 'item_01', userId: 'usr_demo_01', bagId: 'bag_demo_01',
          name: 'Laptop', category: 'Electronics', rfidUid: 'E2801160',
          type: 'REGULAR', status: 'IN_BAG', importance: 'critical',
          createdAt: daysAgo(14), updatedAt: nowIso
        },
        {
          id: 'item_02', itemId: 'item_02', userId: 'usr_demo_01', bagId: 'bag_demo_01',
          name: 'Wallet', category: 'Personal', rfidUid: '5D88C94B',
          type: 'REGULAR', status: 'IN_BAG', importance: 'critical',
          createdAt: daysAgo(14), updatedAt: nowIso
        },
        {
          id: 'item_03', itemId: 'item_03', userId: 'usr_demo_01', bagId: 'bag_demo_01',
          name: 'Keys', category: 'Personal', rfidUid: 'C390E41A',
          type: 'REGULAR', status: 'IN_BAG', importance: 'critical',
          createdAt: daysAgo(14), updatedAt: nowIso
        },
        {
          id: 'item_04', itemId: 'item_04', userId: 'usr_demo_01', bagId: 'bag_demo_01',
          name: 'Notebook', category: 'Stationery', rfidUid: 'A1B2C3D4',
          type: 'REGULAR', status: 'IN_BAG', importance: 'medium',
          createdAt: daysAgo(14), updatedAt: nowIso
        },
        {
          id: 'item_05', itemId: 'item_05', userId: 'usr_demo_01', bagId: 'bag_demo_01',
          name: 'Charger', category: 'Electronics', rfidUid: '7F3E2A10',
          type: 'REGULAR', status: 'IN_BAG', importance: 'medium',
          createdAt: daysAgo(14), updatedAt: nowIso
        }
      ],
      reminders: [
        {
          reminderId: 'rem_demo_01',
          id: 'rem_demo_01',
          userId: 'usr_demo_01',
          itemId: 'item_01',
          reminderTime: new Date(now + 3600000).toISOString(),
          status: 'PENDING',
          message: 'Remember to bring Laptop charger before evening lab!'
        }
      ],
      activities: [
        {
          activityId: 'act_demo_01', id: 'act_demo_01', userId: 'usr_demo_01',
          type: 'ITEM_ADDED', itemId: 'item_01', timestamp: hoursAgo(5),
          details: 'Added Laptop to bag inventory'
        },
        {
          activityId: 'act_demo_02', id: 'act_demo_02', userId: 'usr_demo_01',
          type: 'BAG_OPENED', itemId: null, timestamp: hoursAgo(3),
          details: 'Main zipper opened'
        },
        {
          activityId: 'act_demo_03', id: 'act_demo_03', userId: 'usr_demo_01',
          type: 'BAG_CLOSED', itemId: null, timestamp: hoursAgo(2),
          details: 'Bag secured and closed'
        }
      ],
      scans: [
        {
          id: 'scan_01',
          userId: 'usr_demo_01',
          bagId: 'bag_demo_01',
          bagName: 'My College Bag',
          timestamp: hoursAgo(2),
          source: 'RC522 Proximity Reader',
          scannedUids: ['E2801160', '5D88C94B', 'C390E41A', '7F3E2A10'],
          presentCount: 4,
          totalExpected: 5,
          isAllPresent: false,
          missingItems: [{ id: 'item_04', name: 'Notebook', rfidUid: 'A1B2C3D4', importance: 'medium' }],
          unknownUids: [],
          batteryLevel: 92
        }
      ],
      notifications: [
        {
          id: 'notif_01',
          userId: 'usr_demo_01',
          type: 'missing_item_alert',
          recipient: 'alex.rivera@example.com',
          subject: 'BeePack Alert: 1 item missing before leaving',
          message: 'Your bag appears to be missing: Notebook. Make sure you have it before leaving for college today.',
          missingItems: ['Notebook'],
          status: 'delivered',
          timestamp: hoursAgo(2)
        }
      ],
      notificationSettings: [
        {
          id: 'nset_demo_01',
          userId: 'usr_demo_01',
          emailEnabled: true,
          pushEnabled: true,
          notifyOnMissing: true,
          notifyOnBagEvents: true,
          notifyOnItemRemoved: true,
          notifyOnReminders: true,
          dailySummaryEnabled: true,
          createdAt: daysAgo(14),
          updatedAt: nowIso
        }
      ],
      sentEmails: [],
      lists: [
        {
          id: 'list-college',
          name: 'College List',
          icon: 'graduation-cap',
          description: 'Daily college classes, lectures and labs',
          is_default: true,
          created_at: daysAgo(7)
        }
      ]
    };
  }

  function getDb() {
    try {
      const raw = global.localStorage.getItem(DB_STORAGE_KEY);
      if (!raw) {
        const seed = createDefaultSeedData();
        saveDb(seed);
        return seed;
      }
      const data = JSON.parse(raw);
      const seed = createDefaultSeedData();
      if (!data.users) data.users = seed.users;
      if (!data.schedules) data.schedules = seed.schedules;
      if (!data.bags) data.bags = seed.bags;
      if (!data.items) data.items = seed.items;
      if (!data.reminders) data.reminders = seed.reminders;
      if (!data.activities) data.activities = seed.activities;
      if (!data.scans) data.scans = seed.scans;
      if (!data.notifications) data.notifications = seed.notifications;
      if (!data.notificationSettings) data.notificationSettings = seed.notificationSettings;
      if (!data.sentEmails) data.sentEmails = [];
      if (!data.lists) data.lists = seed.lists;

      data.items.forEach((item) => {
        if (!item.itemId) item.itemId = item.id;
        if (!item.id) item.id = item.itemId;
        if (!item.type) item.type = 'REGULAR';
        if (!item.status) item.status = 'IN_BAG';
      });
      data.users.forEach((user) => {
        if (!user.userId) user.userId = user.id;
        if (!user.id) user.id = user.userId;
        if (!user.username) user.username = user.email ? user.email.split('@')[0] : 'user';
        if (!user.avatar) user.avatar = user.profileImage || '';
        if (!user.useCase) user.useCase = user.userType || 'student';
      });
      data.schedules.forEach((sch) => {
        if (sch.active === undefined) sch.active = true;
        if (!sch.day && sch.activeDays) sch.day = sch.activeDays;
        if (!sch.activeDays && sch.day) sch.activeDays = Array.isArray(sch.day) ? sch.day : [sch.day];
      });
      return data;
    } catch (e) {
      return createDefaultSeedData();
    }
  }

  function saveDb(data) {
    try {
      global.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('Local DB save warning:', e);
    }
  }

  function getSessions() {
    try {
      const raw = global.localStorage.getItem(SESSIONS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveSessions(sessionsObj) {
    try {
      global.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessionsObj));
    } catch (e) {}
  }

  function randomHex(bytesLen) {
    let out = '';
    const arr = new Uint8Array(bytesLen);
    if (global.crypto && global.crypto.getRandomValues) {
      global.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < bytesLen; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    arr.forEach((b) => { out += b.toString(16).padStart(2, '0'); });
    return out;
  }

  function createSession(userId) {
    const token = `tok_${randomHex(24)}`;
    const sessions = getSessions();
    sessions[token] = {
      userId,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 86400000
    };
    saveSessions(sessions);
    return token;
  }

  function resolveSessionUser(headers) {
    const authHeader = headers['authorization'] || headers['Authorization'] || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.substring(7)
      : (headers['x-session-token'] || headers['X-Session-Token'] || null);
    if (!token) return { token: null, user: null, error: 'Authentication required. No session token provided.' };

    const sessions = getSessions();
    const session = sessions[token];
    if (!session || session.expiresAt < Date.now()) {
      if (session) {
        delete sessions[token];
        saveSessions(sessions);
      }
      return { token, user: null, error: 'Invalid or expired session. Please sign in again.' };
    }

    const db = getDb();
    const user = db.users.find((u) => u.id === session.userId || u.userId === session.userId);
    if (!user) return { token, user: null, error: 'User account not found.' };
    return { token, user, error: null };
  }

  function parseFirebaseToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(b64));
    } catch (e) {
      return null;
    }
  }

  function buildEmailShell({ title, badgeText, badgeColor, preheader, contentHtml }) {
    const badgeBg = badgeColor === 'red' ? 'rgba(239, 68, 68, 0.15)' : (badgeColor === 'green' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(0, 229, 255, 0.15)');
    const badgeFg = badgeColor === 'red' ? '#F87171' : (badgeColor === 'green' ? '#4ADE80' : '#00E5FF');
    const badgeBorder = badgeColor === 'red' ? '#EF4444' : (badgeColor === 'green' ? '#22C55E' : '#00E5FF');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { margin:0; padding:0; background:#050505; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; color:#E2E8F0; }
    .email-wrapper { max-width:580px; margin:20px auto; background:#0E0E0E; border:1px solid #1E293B; border-radius:12px; overflow:hidden; }
    .email-header { padding:24px 30px; background:linear-gradient(180deg,#161B22 0%,#0E0E0E 100%); border-bottom:1px solid #1E293B; display:flex; align-items:center; justify-content:space-between; }
    .logo-text { font-size:16px; font-weight:800; letter-spacing:0.05em; color:#FFFFFF; }
    .logo-accent { color:#00E5FF; }
    .badge { display:inline-block; padding:4px 10px; border-radius:9999px; font-size:11px; font-weight:700; text-transform:uppercase; background:${badgeBg}; color:${badgeFg}; border:1px solid ${badgeBorder}; }
    .email-body { padding:32px 30px; }
    .headline { font-size:22px; font-weight:700; color:#FFFFFF; margin:0 0 12px; line-height:1.3; }
    .description { font-size:14px; line-height:1.6; color:#94A3B8; margin:0 0 24px; }
    .info-card { background:#13171F; border:1px solid #232936; border-radius:8px; padding:18px 20px; margin-bottom:24px; }
    .info-row { display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid #1A202C; font-size:13px; }
    .info-row:last-child { border-bottom:none; }
    .info-label { color:#64748B; }
    .info-value { color:#FFFFFF; font-weight:600; font-family:monospace; }
    .btn-action { display:inline-block; padding:12px 24px; background:linear-gradient(135deg,#00E5FF,#00B4D8); color:#030303; font-weight:700; font-size:14px; text-decoration:none; border-radius:9999px; }
    .email-footer { padding:20px 30px; background:#080A0D; border-top:1px solid #1A202C; font-size:12px; color:#475569; text-align:center; }
  </style>
</head>
<body>
  <div style="display:none;max-height:0;overflow:hidden;">${preheader || title}</div>
  <div class="email-wrapper">
    <div class="email-header">
      <div class="logo-text">Bee<span class="logo-accent">Pack</span></div>
      <span class="badge">${badgeText}</span>
    </div>
    <div class="email-body">${contentHtml}</div>
    <div class="email-footer">
      <p style="margin:0 0 6px;">IoT RFID Smart Backpack • Live Telemetry & Security Alerts</p>
      <p style="margin:0;">Connected to ESP32 RC522 Reader • Powered by BeePack v2</p>
    </div>
  </div>
</body>
</html>`;
  }

  function recordEmail({ userId, to, subject, html, text, type = 'GENERAL', metadata = {} }) {
    const emailRecord = {
      id: `eml_${Date.now()}_${randomHex(3)}`,
      userId: userId || 'usr_demo_01',
      type,
      from: 'BeePack <no-reply@beepack.local>',
      to: to || 'user@example.com',
      subject,
      text: text || 'BeePack Alert',
      html,
      metadata,
      status: 'delivered',
      deliveryMode: 'on_device_outbox',
      timestamp: new Date().toISOString()
    };
    const db = getDb();
    if (!db.sentEmails) db.sentEmails = [];
    db.sentEmails.unshift(emailRecord);
    if (db.sentEmails.length > 200) db.sentEmails = db.sentEmails.slice(0, 200);
    saveDb(db);
    return emailRecord;
  }

  function sendBagOpenedEmail({ userId, to, userName, bagName, timestamp, hardwareId }) {
    const d = new Date(timestamp || Date.now());
    const timeFormatted = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateFormatted = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const contentHtml = `
      <h1 class="headline">⚠️ Your Backpack Was Opened</h1>
      <p class="description">Hello ${userName || 'there'},<br>Your smart backpack zipper sensor detected that the bag was <strong>OPENED</strong> at <strong>${timeFormatted}</strong> on ${dateFormatted}.</p>
      <div class="info-card">
        <div class="info-row"><span class="info-label">Bag:</span><span class="info-value">${bagName || 'My College Bag'}</span></div>
        <div class="info-row"><span class="info-label">Event:</span><span class="info-value" style="color:#F87171;">BAG_OPENED</span></div>
        <div class="info-row"><span class="info-label">Hardware Sensor:</span><span class="info-value">${hardwareId || 'ESP32-BAG-01'}</span></div>
        <div class="info-row"><span class="info-label">Detection Time:</span><span class="info-value">${timeFormatted}</span></div>
      </div>
      <a href="#dashboard" class="btn-action">Check Bag Inventory on Dashboard →</a>`;
    return recordEmail({
      userId, to, type: 'BAG_OPENED',
      subject: `⚠️ Alert: Your BeePack was OPENED (${timeFormatted})`,
      text: `Alert: Your BeePack (${bagName || 'My Bag'}) was OPENED at ${timeFormatted}.`,
      html: buildEmailShell({ title: 'Bag Opened Alert', badgeText: 'Security Alert', badgeColor: 'red', preheader: `Your BeePack was opened at ${timeFormatted}.`, contentHtml }),
      metadata: { bagName, timestamp, hardwareId }
    });
  }

  function sendBagClosedEmail({ userId, to, userName, bagName, timestamp, hardwareId }) {
    const d = new Date(timestamp || Date.now());
    const timeFormatted = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateFormatted = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const contentHtml = `
      <h1 class="headline">🔒 Backpack Secured & Closed</h1>
      <p class="description">Hello ${userName || 'there'},<br>Your smart backpack zipper sensor confirmed that the bag was <strong>CLOSED & SECURED</strong> at <strong>${timeFormatted}</strong> on ${dateFormatted}.</p>
      <div class="info-card">
        <div class="info-row"><span class="info-label">Bag:</span><span class="info-value">${bagName || 'My College Bag'}</span></div>
        <div class="info-row"><span class="info-label">Status:</span><span class="info-value" style="color:#4ADE80;">BAG_CLOSED (Secured)</span></div>
        <div class="info-row"><span class="info-label">Hardware Sensor:</span><span class="info-value">${hardwareId || 'ESP32-BAG-01'}</span></div>
        <div class="info-row"><span class="info-label">Time:</span><span class="info-value">${timeFormatted}</span></div>
      </div>
      <a href="#dashboard" class="btn-action">Open BeePack Dashboard →</a>`;
    return recordEmail({
      userId, to, type: 'BAG_CLOSED',
      subject: `🔒 Confirmation: Your BeePack is CLOSED (${timeFormatted})`,
      text: `Confirmation: Your BeePack was closed and secured at ${timeFormatted}.`,
      html: buildEmailShell({ title: 'Bag Closed Confirmation', badgeText: 'Secured', badgeColor: 'green', preheader: `Your BeePack was securely closed at ${timeFormatted}.`, contentHtml }),
      metadata: { bagName, timestamp, hardwareId }
    });
  }

  function sendReminderEmail({ userId, to, userName, itemName, reminderMessage, dueTime, bagName }) {
    const timeFormatted = dueTime ? new Date(dueTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Now';
    const contentHtml = `
      <h1 class="headline">⏰ Don't Forget to Pack: ${itemName || 'Your Item'}</h1>
      <p class="description">Hello ${userName || 'there'},<br>This is your scheduled packing reminder for <strong>${itemName || 'your essential item'}</strong>.</p>
      <div class="info-card" style="border-left:4px solid #00E5FF;">
        <div style="font-size:14px;font-weight:600;color:#FFFFFF;margin-bottom:8px;">Reminder Note:</div>
        <div style="font-size:13px;color:#E2E8F0;line-height:1.5;font-style:italic;">"${reminderMessage || `Remember to pack your ${itemName || 'item'}!`}"</div>
      </div>
      <div class="info-card">
        <div class="info-row"><span class="info-label">Item to Pack:</span><span class="info-value" style="color:#00E5FF;">${itemName || 'Tracked Item'}</span></div>
        <div class="info-row"><span class="info-label">Target Bag:</span><span class="info-value">${bagName || 'My College Bag'}</span></div>
        <div class="info-row"><span class="info-label">Scheduled Time:</span><span class="info-value">${timeFormatted}</span></div>
      </div>
      <a href="#dashboard" class="btn-action">Check Bag & Confirm Packed →</a>`;
    return recordEmail({
      userId, to, type: 'REMINDER_FIRED',
      subject: `⏰ Reminder: Don't forget to pack ${itemName || 'your item'}!`,
      text: `Packing Reminder: ${itemName}. ${reminderMessage || 'Make sure to pack it before leaving!'}`,
      html: buildEmailShell({ title: 'Packing Reminder Alert', badgeText: 'Packing Reminder', badgeColor: 'cyan', preheader: `Reminder: Don't forget to pack ${itemName}!`, contentHtml }),
      metadata: { itemName, reminderMessage, dueTime }
    });
  }

  function dispatchNotification({ userId, type, title, message, data = {} }) {
    const db = getDb();
    const user = db.users.find((u) => u.userId === userId || u.id === userId) || db.users[0];
    const settings = db.notificationSettings.find((n) => n.userId === userId || n.id === userId) || {
      emailEnabled: true, pushEnabled: true, notifyOnMissing: true,
      notifyOnBagEvents: true, notifyOnItemRemoved: true, notifyOnReminders: true
    };

    let shouldDispatch = true;
    if ((type === 'BAG_OPENED' || type === 'BAG_CLOSED') && settings.notifyOnBagEvents === false) shouldDispatch = false;
    else if ((type === 'ITEM_REMOVED' || type === 'ITEM_RETURNED') && settings.notifyOnItemRemoved === false) shouldDispatch = false;
    else if ((type === 'REMINDER_CREATED' || type === 'REMINDER_FIRED') && settings.notifyOnReminders === false) shouldDispatch = false;
    else if (type === 'MISSING_ITEM' && settings.notifyOnMissing === false) shouldDispatch = false;

    const recipientEmail = (user && user.email) ? user.email : 'alex.rivera@example.com';
    const recipientName = (user && user.name) ? user.name : 'Alex Rivera';

    const notificationRecord = {
      id: `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      userId: user ? (user.userId || user.id) : (userId || 'usr_demo_01'),
      type,
      title: title || `BeePack Alert: ${type}`,
      message: message || `Notification for event: ${type}`,
      recipient: recipientEmail,
      data,
      status: shouldDispatch ? 'delivered' : 'suppressed_by_preference',
      timestamp: new Date().toISOString()
    };

    db.notifications.unshift(notificationRecord);
    if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
    saveDb(db);

    if (shouldDispatch && settings.emailEnabled !== false) {
      const uid = user ? (user.userId || user.id) : userId;
      const bag = (db.bags || []).find((b) => b.userId === uid) || { name: 'My College Bag', hardwareId: 'ESP32-BAG-01' };
      if (type === 'BAG_OPENED') {
        const emailRec = sendBagOpenedEmail({ userId: uid, to: recipientEmail, userName: recipientName, bagName: (data && data.bagName) || bag.name, timestamp: notificationRecord.timestamp, hardwareId: (data && data.hardwareId) || bag.hardwareId });
        notificationRecord.emailSent = true;
        notificationRecord.emailId = emailRec.id;
      } else if (type === 'BAG_CLOSED') {
        const emailRec = sendBagClosedEmail({ userId: uid, to: recipientEmail, userName: recipientName, bagName: (data && data.bagName) || bag.name, timestamp: notificationRecord.timestamp, hardwareId: (data && data.hardwareId) || bag.hardwareId });
        notificationRecord.emailSent = true;
        notificationRecord.emailId = emailRec.id;
      } else if (type === 'REMINDER_FIRED') {
        const item = (db.items || []).find((i) => i.id === data.itemId || i.itemId === data.itemId) || { name: 'Essential Item' };
        const emailRec = sendReminderEmail({ userId: uid, to: recipientEmail, userName: recipientName, itemName: item.name, reminderMessage: message, dueTime: notificationRecord.timestamp, bagName: bag.name });
        notificationRecord.emailSent = true;
        notificationRecord.emailId = emailRec.id;
      }
    }

    return notificationRecord;
  }

  function checkPendingReminders() {
    const db = getDb();
    if (!Array.isArray(db.reminders)) return [];
    const now = new Date();
    const fired = [];
    db.reminders.forEach((reminder) => {
      if (reminder.status === 'PENDING') {
        const dueTime = new Date(reminder.reminderTime);
        if (!isNaN(dueTime.getTime()) && dueTime <= now) {
          reminder.status = 'FIRED';
          reminder.firedAt = now.toISOString();
          fired.push(reminder);
          const item = (db.items || []).find((i) => i.itemId === reminder.itemId || i.id === reminder.itemId);
          const itemName = item ? item.name : 'Tracked Item';
          if (!db.activities) db.activities = [];
          db.activities.unshift({
            activityId: `act_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            id: `act_${Date.now()}`,
            userId: reminder.userId,
            type: 'REMINDER_CREATED',
            itemId: reminder.itemId || null,
            timestamp: now.toISOString(),
            details: reminder.message || `Reminder due for ${itemName}`
          });
          dispatchNotification({
            userId: reminder.userId,
            type: 'REMINDER_FIRED',
            title: `Reminder: ${itemName}`,
            message: reminder.message || `Don't forget to pack your ${itemName}!`,
            data: { reminderId: reminder.reminderId || reminder.id, itemId: reminder.itemId }
          });
        }
      }
    });
    if (fired.length > 0) saveDb(db);
    return fired;
  }

  // Mirrors findBagForHardware() in backend/server.js: prefer the user's own bag,
  // then the most recently registered bag for this hardware (not the demo seed).
  function findBagForHardware(db, hardwareId, userId) {
    const bags = db.bags || [];
    if (hardwareId && userId) {
      const own = bags.find((b) => b.hardwareId === hardwareId && b.userId === userId);
      if (own) return own;
    }
    if (hardwareId) {
      for (let i = bags.length - 1; i >= 0; i--) {
        if (bags[i].hardwareId === hardwareId) return bags[i];
      }
    }
    return null;
  }

  function normalizeUid(uid) {
    return String(uid || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  }

  function findItemWithUid(db, userId, uid, exceptItemId = null) {
    return (db.items || []).find((i) => i.userId === userId && normalizeUid(i.rfidUid) === uid && i.id !== exceptItemId);
  }

  function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function normalizeHeaders(hdrs) {
    const out = {};
    if (!hdrs) return out;
    if (typeof Headers !== 'undefined' && hdrs instanceof Headers) {
      hdrs.forEach((v, k) => { out[k] = v; });
    } else if (Array.isArray(hdrs)) {
      hdrs.forEach(([k, v]) => { out[k] = v; });
    } else {
      Object.keys(hdrs).forEach((k) => { out[k] = hdrs[k]; });
    }
    return out;
  }

  function handleLocalApi(method, pathWithQuery, rawBody, rawHeaders) {
    const upperMethod = (method || 'GET').toUpperCase();
    const urlObj = new URL(pathWithQuery, 'http://localhost');
    const pathname = urlObj.pathname;
    const query = urlObj.searchParams;
    const headers = normalizeHeaders(rawHeaders);

    let body = {};
    if (rawBody && typeof rawBody === 'string') {
      try { body = JSON.parse(rawBody); } catch (e) { body = {}; }
    } else if (rawBody && typeof rawBody === 'object') {
      body = rawBody;
    }

    const authResult = resolveSessionUser(headers);
    const reqUser = authResult.user;
    const requireAuthFail = () => jsonResponse(401, { success: false, error: authResult.error || 'Unauthorized' });

    // --- AUTH ---
    // On-device demo mode has no server to check Google sign-in, so it offers
    // a local profile (email) only. Data stays on this phone.
    if (upperMethod === 'GET' && pathname === '/api/auth/config') {
      return jsonResponse(200, { success: true, google: null, emailSignIn: true, onDevice: true });
    }

    if (upperMethod === 'POST' && pathname === '/api/auth/google') {
      let { googleId, email, name, profileImage, credential, idToken } = body;
      if (credential || idToken) {
        const decoded = parseFirebaseToken(credential || idToken);
        if (decoded) {
          if (decoded.email) email = decoded.email;
          if (decoded.name && !name) name = decoded.name;
          if (decoded.picture && !profileImage) profileImage = decoded.picture;
          if (decoded.sub && !googleId) googleId = decoded.sub;
        }
      }
      if (!email || !email.includes('@')) {
        return jsonResponse(400, { success: false, error: 'Valid Google email address is required.' });
      }
      const normalizedEmail = email.trim().toLowerCase();
      const db = getDb();
      let user = db.users.find((u) => u.email.toLowerCase() === normalizedEmail);
      let isFirstLogin = false;

      if (!user) {
        isFirstLogin = true;
        const userId = `usr_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const finalName = (name && name.trim()) || normalizedEmail.split('@')[0];
        const finalAvatar = profileImage || `https://ui-avatars.com/api/?name=${encodeURIComponent(finalName)}&background=00E5FF&color=000&bold=true`;
        user = {
          id: userId, userId, googleId: googleId || `goog_${Date.now()}`,
          name: finalName, username: normalizedEmail.split('@')[0], email: normalizedEmail,
          avatar: finalAvatar, profileImage: finalAvatar, emailVerified: true,
          useCase: 'student', userType: 'student', onboardingCompleted: false, onboardingStep: 2,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        };
        db.users.push(user);
        db.schedules.push({
          id: `sch_${Date.now()}`, userId: user.id,
          day: ['mon', 'tue', 'wed', 'thu', 'fri'], activeDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
          startTime: '08:30', endTime: '17:00', active: true,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        });
        db.notificationSettings.push({
          id: `nset_${Date.now()}`, userId: user.id,
          emailEnabled: true, pushEnabled: true, notifyOnMissing: true,
          notifyOnBagEvents: true, notifyOnItemRemoved: true, notifyOnReminders: true,
          dailySummaryEnabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        });
        saveDb(db);
      } else {
        user.updatedAt = new Date().toISOString();
        if (profileImage) { user.profileImage = profileImage; user.avatar = profileImage; }
        if (name && !user.name) user.name = name;
        saveDb(db);
      }

      const token = createSession(user.id);
      return jsonResponse(200, {
        success: true,
        token,
        user: {
          id: user.id, name: user.name, email: user.email, profileImage: user.profileImage,
          emailVerified: user.emailVerified, userType: user.userType,
          onboardingCompleted: user.onboardingCompleted, onboardingStep: user.onboardingStep
        },
        isFirstLogin,
        redirectTo: user.onboardingCompleted ? '/dashboard' : '/onboarding'
      });
    }

    if (upperMethod === 'GET' && pathname === '/api/auth/me') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      const schedule = db.schedules.find((s) => s.userId === reqUser.id) || null;
      const bags = db.bags.filter((b) => b.userId === reqUser.id);
      const items = db.items.filter((i) => i.userId === reqUser.id);
      const notificationSettings = db.notificationSettings.find((n) => n.userId === reqUser.id) || null;
      return jsonResponse(200, {
        success: true, user: reqUser, schedule,
        bagsCount: bags.length, itemsCount: items.length, notificationSettings
      });
    }

    if (upperMethod === 'POST' && pathname === '/api/auth/logout') {
      if (authResult.token) {
        const sessions = getSessions();
        delete sessions[authResult.token];
        saveSessions(sessions);
      }
      return jsonResponse(200, { success: true, message: 'Logged out successfully' });
    }

    if (upperMethod === 'POST' && (pathname === '/auth/verify' || pathname === '/api/auth/verify')) {
      const { idToken, email, name, username, avatar, useCase } = body;
      let verifiedEmail = email;
      let verifiedName = name;
      let verifiedAvatar = avatar;
      let tokenUid = null;
      if (idToken) {
        const decoded = parseFirebaseToken(idToken);
        if (decoded) {
          if (decoded.email) verifiedEmail = decoded.email;
          if (decoded.name && !verifiedName) verifiedName = decoded.name;
          if (decoded.picture && !verifiedAvatar) verifiedAvatar = decoded.picture;
          if (decoded.user_id || decoded.sub) tokenUid = decoded.user_id || decoded.sub;
        }
      }
      if (!verifiedEmail && !tokenUid) {
        return jsonResponse(400, { success: false, error: 'Valid Firebase idToken or email is required.' });
      }
      const db = getDb();
      const normalizedEmail = (verifiedEmail || '').trim().toLowerCase();
      let user = db.users.find((u) =>
        (normalizedEmail && u.email && u.email.toLowerCase() === normalizedEmail) ||
        (tokenUid && (u.googleId === tokenUid || u.userId === tokenUid || u.id === tokenUid))
      );
      let isNew = false;
      if (!user) {
        isNew = true;
        const userId = tokenUid || `usr_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const finalName = (verifiedName && verifiedName.trim()) || (normalizedEmail ? normalizedEmail.split('@')[0] : 'User');
        const finalUsername = (username && username.trim()) || (normalizedEmail ? normalizedEmail.split('@')[0] : userId);
        const finalAvatar = verifiedAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(finalName)}&background=00E5FF&color=000&bold=true`;
        user = {
          id: userId, userId, googleId: tokenUid || `goog_${Date.now()}`, name: finalName,
          username: finalUsername, email: normalizedEmail || `${userId}@example.com`,
          avatar: finalAvatar, profileImage: finalAvatar, useCase: useCase || 'student',
          userType: useCase || 'student', emailVerified: true, onboardingCompleted: true,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        };
        db.users.push(user);
        db.schedules.push({ id: `sch_${Date.now()}`, userId, day: ['mon', 'tue', 'wed', 'thu', 'fri'], activeDays: ['mon', 'tue', 'wed', 'thu', 'fri'], startTime: '08:30', endTime: '17:00', active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        db.bags.push({ id: `bag_${Date.now()}`, userId, name: 'My College Bag', hardwareId: 'ESP32-BAG-01', isDefault: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        db.notificationSettings.push({ id: `nset_${Date.now()}`, userId, emailEnabled: true, pushEnabled: true, notifyOnMissing: true, notifyOnBagEvents: true, notifyOnItemRemoved: true, notifyOnReminders: true, dailySummaryEnabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        saveDb(db);
      }
      const token = createSession(user.userId || user.id);
      return jsonResponse(200, { success: true, token, isNew, user: { userId: user.userId || user.id, id: user.userId || user.id, name: user.name, email: user.email, username: user.username, avatar: user.avatar || user.profileImage, useCase: user.useCase || user.userType } });
    }

    // --- ONBOARDING ---
    if (upperMethod === 'PUT' && pathname === '/api/onboarding/user-type') {
      if (!reqUser) return requireAuthFail();
      const validTypes = ['employee', 'student', 'worker', 'other'];
      if (!body.userType || !validTypes.includes(body.userType.toLowerCase())) {
        return jsonResponse(400, { success: false, error: "Valid userType is required ('employee', 'student', 'worker', 'other')" });
      }
      const db = getDb();
      const user = db.users.find((u) => u.id === reqUser.id);
      user.userType = body.userType.toLowerCase();
      user.useCase = user.userType;
      user.onboardingStep = Math.max(user.onboardingStep || 2, 3);
      user.updatedAt = new Date().toISOString();
      saveDb(db);
      return jsonResponse(200, { success: true, user, nextStep: 3 });
    }

    if (upperMethod === 'PUT' && pathname === '/api/onboarding/schedule') {
      if (!reqUser) return requireAuthFail();
      const { activeDays = ['mon', 'tue', 'wed', 'thu', 'fri'], startTime = '08:30', endTime = '17:30' } = body;
      const validDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const cleanedDays = (Array.isArray(activeDays) ? activeDays : []).map((d) => d.toLowerCase().substring(0, 3)).filter((d) => validDays.includes(d));
      const db = getDb();
      let schedule = db.schedules.find((s) => s.userId === reqUser.id);
      if (schedule) {
        schedule.activeDays = cleanedDays;
        schedule.day = cleanedDays;
        schedule.startTime = startTime;
        schedule.endTime = endTime;
        schedule.updatedAt = new Date().toISOString();
      } else {
        schedule = { id: `sch_${Date.now()}`, userId: reqUser.id, day: cleanedDays, activeDays: cleanedDays, startTime, endTime, active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        db.schedules.push(schedule);
      }
      const user = db.users.find((u) => u.id === reqUser.id);
      if (user) { user.onboardingStep = Math.max(user.onboardingStep || 3, 4); user.updatedAt = new Date().toISOString(); }
      saveDb(db);
      return jsonResponse(200, { success: true, schedule, nextStep: 4 });
    }

    if (upperMethod === 'POST' && pathname === '/api/onboarding/bag') {
      if (!reqUser) return requireAuthFail();
      const { name = 'My Everyday Bag', hardwareId = 'ESP32-BAG-01' } = body;
      if (!name || !name.trim()) return jsonResponse(400, { success: false, error: 'Bag name is required' });
      const db = getDb();
      const existing = db.bags.filter((b) => b.userId === reqUser.id);
      const newBag = {
        id: `bag_${Date.now()}`, userId: reqUser.id, name: name.trim(),
        hardwareId: hardwareId || `ESP32-BAG-${Math.floor(Math.random() * 1000)}`,
        isDefault: existing.length === 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      };
      db.bags.push(newBag);
      const user = db.users.find((u) => u.id === reqUser.id);
      if (user) { user.onboardingStep = Math.max(user.onboardingStep || 4, 5); user.updatedAt = new Date().toISOString(); }
      saveDb(db);
      return jsonResponse(201, { success: true, bag: newBag, nextStep: 5 });
    }

    if (upperMethod === 'POST' && pathname === '/api/onboarding/items') {
      if (!reqUser) return requireAuthFail();
      const { bagId, items = [] } = body;
      const db = getDb();
      const targetBag = db.bags.find((b) => b.id === bagId && b.userId === reqUser.id) || db.bags.find((b) => b.userId === reqUser.id);
      if (!targetBag) return jsonResponse(404, { success: false, error: 'Bag not found for this user.' });
      if (!Array.isArray(items) || items.length === 0) return jsonResponse(400, { success: false, error: 'Items array is required' });
      const createdItems = [];
      items.forEach((itemData) => {
        if (!itemData.name || !itemData.name.trim()) return;
        const cleanUid = (itemData.rfidUid || `TAG_${randomHex(4).toUpperCase()}`).trim().toUpperCase().replace(/[^0-9A-F]/g, '');
        const itemId = `item_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const newItem = {
          id: itemId, itemId, userId: reqUser.id, bagId: targetBag.id,
          name: itemData.name.trim(), category: itemData.category || 'General',
          rfidUid: cleanUid, type: 'REGULAR', status: 'IN_BAG',
          rfidPairedAt: typeof itemData.rfidPairedAt === 'string' ? itemData.rfidPairedAt : null,
          importance: itemData.importance || 'critical',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        };
        db.items.push(newItem);
        createdItems.push(newItem);
      });
      const user = db.users.find((u) => u.id === reqUser.id);
      if (user) { user.onboardingStep = 6; user.updatedAt = new Date().toISOString(); }
      saveDb(db);
      return jsonResponse(201, { success: true, items: createdItems, nextStep: 6 });
    }

    if (upperMethod === 'POST' && pathname === '/api/onboarding/complete') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      const user = db.users.find((u) => u.id === reqUser.id);
      user.onboardingCompleted = true;
      user.onboardingStep = 6;
      user.updatedAt = new Date().toISOString();
      saveDb(db);
      return jsonResponse(200, { success: true, message: 'Onboarding completed successfully!', user, redirectTo: '/dashboard' });
    }

    // --- USER RESOURCES ---
    if (pathname === '/api/user/bags' && upperMethod === 'GET') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      const userBags = db.bags.filter((b) => b.userId === reqUser.id).map((bag) => ({
        ...bag,
        itemsCount: db.items.filter((i) => i.bagId === bag.id).length
      }));
      return jsonResponse(200, { success: true, bags: userBags });
    }

    if (pathname === '/api/user/bags' && upperMethod === 'POST') {
      if (!reqUser) return requireAuthFail();
      const { name, hardwareId } = body;
      if (!name || !name.trim()) return jsonResponse(400, { success: false, error: 'Bag name is required' });
      const db = getDb();
      const userBags = db.bags.filter((b) => b.userId === reqUser.id);
      const newBag = {
        id: `bag_${Date.now()}`, userId: reqUser.id, name: name.trim(),
        hardwareId: hardwareId || `ESP32-BAG-${Math.floor(Math.random() * 1000)}`,
        isDefault: userBags.length === 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      };
      db.bags.push(newBag);
      saveDb(db);
      return jsonResponse(201, { success: true, bag: newBag });
    }

    // Guard mode (on-device: saved with the bag; no ESP32 can reach the phone in this mode)
    const guardMatch = pathname.match(/^\/api\/user\/bags\/([^/]+)\/guard$/);
    if (guardMatch && upperMethod === 'POST') {
      if (!reqUser) return requireAuthFail();
      if (typeof body.guardMode !== 'boolean') return jsonResponse(400, { success: false, error: 'guardMode must be true or false.' });
      const db = getDb();
      const bag = db.bags.find((b) => b.id === decodeURIComponent(guardMatch[1]) && b.userId === reqUser.id);
      if (!bag) return jsonResponse(404, { success: false, error: 'Bag not found or unauthorized' });
      if (!!bag.guardMode !== body.guardMode) {
        bag.guardMode = body.guardMode;
        bag.updatedAt = new Date().toISOString();
        db.activities = db.activities || [];
        db.activities.unshift({
          activityId: `act_${Date.now()}`, id: `act_${Date.now()}`, userId: reqUser.id,
          type: body.guardMode ? 'GUARD_ON' : 'GUARD_OFF', itemId: null, timestamp: new Date().toISOString(),
          details: `Guard mode turned ${body.guardMode ? 'on' : 'off'} for ${bag.name}`
        });
        saveDb(db);
      }
      return jsonResponse(200, { success: true, bag });
    }

    // Phone notifications need the BeePack server (Firebase); not in on-device mode
    if (pathname === '/api/push/config' && upperMethod === 'GET') {
      return jsonResponse(200, { success: true, enabled: false });
    }
    if ((pathname === '/api/push/register' || pathname === '/api/push/unregister') && upperMethod === 'POST') {
      return jsonResponse(200, { success: true, enabled: false });
    }

    const bagIdMatch = pathname.match(/^\/api\/user\/bags\/([^/]+)$/);
    if (bagIdMatch) {
      if (!reqUser) return requireAuthFail();
      const bagId = bagIdMatch[1];
      const db = getDb();
      const bagIndex = db.bags.findIndex((b) => b.id === bagId && b.userId === reqUser.id);
      if (bagIndex === -1) return jsonResponse(404, { success: false, error: 'Bag not found or unauthorized' });
      if (upperMethod === 'PUT') {
        const { name, hardwareId, isDefault } = body;
        if (isDefault) db.bags.filter((b) => b.userId === reqUser.id).forEach((b) => { b.isDefault = false; });
        db.bags[bagIndex] = {
          ...db.bags[bagIndex],
          name: name ? name.trim() : db.bags[bagIndex].name,
          hardwareId: hardwareId ? hardwareId.trim() : db.bags[bagIndex].hardwareId,
          isDefault: isDefault !== undefined ? isDefault : db.bags[bagIndex].isDefault,
          updatedAt: new Date().toISOString()
        };
        saveDb(db);
        return jsonResponse(200, { success: true, bag: db.bags[bagIndex] });
      }
      if (upperMethod === 'DELETE') {
        db.bags.splice(bagIndex, 1);
        const removedIds = db.items.filter((i) => i.bagId === bagId).flatMap((i) => [i.id, i.itemId]);
        db.items = db.items.filter((i) => i.bagId !== bagId);
        db.scans = db.scans.filter((s) => s.bagId !== bagId);
        db.reminders = (db.reminders || []).filter((r) => !removedIds.includes(r.itemId));
        saveDb(db);
        return jsonResponse(200, { success: true, message: 'Bag and associated items deleted' });
      }
    }

    if (pathname === '/api/user/items' && upperMethod === 'GET') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      const bagId = query.get('bagId');
      let userItems = db.items.filter((i) => i.userId === reqUser.id);
      if (bagId) userItems = userItems.filter((i) => i.bagId === bagId);
      return jsonResponse(200, { success: true, items: userItems });
    }

    if (pathname === '/api/user/items' && upperMethod === 'POST') {
      if (!reqUser) return requireAuthFail();
      const { bagId, name, category, rfidUid, importance } = body;
      if (!name || !name.trim()) return jsonResponse(400, { success: false, error: 'Item name is required' });
      const db = getDb();
      const targetBag = db.bags.find((b) => b.id === bagId && b.userId === reqUser.id) || db.bags.find((b) => b.userId === reqUser.id);
      if (!targetBag) return jsonResponse(404, { success: false, error: 'Valid bag not found for this user' });
      const userUid = normalizeUid(rfidUid);
      if (userUid) {
        const clash = findItemWithUid(db, reqUser.id, userUid);
        if (clash) return jsonResponse(409, { success: false, error: `Tag ${userUid} is already paired with "${clash.name}".` });
      }
      const cleanUid = userUid || normalizeUid(`TAG_${randomHex(4).toUpperCase()}`);
      const id = `item_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const newItem = {
        id, itemId: id, userId: reqUser.id, bagId: targetBag.id,
        name: name.trim(), category: category || 'General', rfidUid: cleanUid,
        rfidPairedAt: userUid ? new Date().toISOString() : null,
        type: 'REGULAR', status: 'IN_BAG', importance: importance || 'medium',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      };
      db.items.push(newItem);
      saveDb(db);
      return jsonResponse(201, { success: true, item: newItem });
    }

    const userItemMatch = pathname.match(/^\/api\/user\/items\/([^/]+)$/);
    if (userItemMatch) {
      if (!reqUser) return requireAuthFail();
      const id = userItemMatch[1];
      const db = getDb();
      const idx = db.items.findIndex((i) => i.id === id && i.userId === reqUser.id);
      if (idx === -1) return jsonResponse(404, { success: false, error: 'Item not found or unauthorized' });
      if (upperMethod === 'PUT') {
        const { name, category, rfidUid, importance, bagId } = body;
        if (bagId && !db.bags.some((b) => b.id === bagId && b.userId === reqUser.id)) {
          return jsonResponse(404, { success: false, error: 'Bag not found or unauthorized' });
        }
        let cleanUid = db.items[idx].rfidUid;
        let rfidPairedAt = db.items[idx].rfidPairedAt || null;
        if (rfidUid) {
          cleanUid = normalizeUid(rfidUid);
          if (!cleanUid) return jsonResponse(400, { success: false, error: 'RFID UID must be hexadecimal (e.g. 04A23B9F).' });
          const clash = findItemWithUid(db, reqUser.id, cleanUid, id);
          if (clash) return jsonResponse(409, { success: false, error: `Tag ${cleanUid} is already paired with "${clash.name}".` });
          if (cleanUid !== normalizeUid(db.items[idx].rfidUid) || !rfidPairedAt) rfidPairedAt = new Date().toISOString();
        }
        db.items[idx] = {
          ...db.items[idx],
          name: name ? name.trim() : db.items[idx].name,
          category: category || db.items[idx].category,
          rfidUid: cleanUid,
          rfidPairedAt,
          importance: importance || db.items[idx].importance,
          bagId: bagId || db.items[idx].bagId,
          updatedAt: new Date().toISOString()
        };
        saveDb(db);
        return jsonResponse(200, { success: true, item: db.items[idx] });
      }
      if (upperMethod === 'DELETE') {
        const [removed] = db.items.splice(idx, 1);
        db.reminders = (db.reminders || []).filter((r) => r.itemId !== removed.id && r.itemId !== removed.itemId);
        saveDb(db);
        return jsonResponse(200, { success: true, message: 'Item deleted' });
      }
    }

    if (pathname === '/api/user/schedule' && upperMethod === 'GET') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      let schedule = db.schedules.find((s) => s.userId === reqUser.id);
      if (!schedule) {
        schedule = { id: `sch_${Date.now()}`, userId: reqUser.id, day: ['mon', 'tue', 'wed', 'thu', 'fri'], activeDays: ['mon', 'tue', 'wed', 'thu', 'fri'], startTime: '08:30', endTime: '17:30', active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        db.schedules.push(schedule);
        saveDb(db);
      }
      const daysOfWeek = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
      const todayCode = daysOfWeek[new Date().getDay()];
      return jsonResponse(200, { success: true, schedule, isTodayActive: schedule.activeDays.includes(todayCode), todayCode });
    }

    if (pathname === '/api/user/schedule' && upperMethod === 'PUT') {
      if (!reqUser) return requireAuthFail();
      const { activeDays, startTime, endTime } = body;
      const db = getDb();
      let schedule = db.schedules.find((s) => s.userId === reqUser.id);
      if (!schedule) {
        schedule = { id: `sch_${Date.now()}`, userId: reqUser.id, day: activeDays || ['mon', 'tue', 'wed', 'thu', 'fri'], activeDays: activeDays || ['mon', 'tue', 'wed', 'thu', 'fri'], startTime: startTime || '08:30', endTime: endTime || '17:30', active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        db.schedules.push(schedule);
      } else {
        if (activeDays) { schedule.activeDays = activeDays; schedule.day = activeDays; }
        if (startTime) schedule.startTime = startTime;
        if (endTime) schedule.endTime = endTime;
        schedule.updatedAt = new Date().toISOString();
      }
      saveDb(db);
      return jsonResponse(200, { success: true, schedule });
    }

    if (pathname === '/api/user/profile' && upperMethod === 'PUT') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      const user = db.users.find((u) => u.id === reqUser.id);
      if (!user) return jsonResponse(404, { success: false, error: 'User not found' });
      if (body.name) user.name = body.name.trim();
      if (body.userType) { user.userType = body.userType; user.useCase = body.userType; }
      if (body.profileImage) { user.profileImage = body.profileImage; user.avatar = body.profileImage; }
      user.updatedAt = new Date().toISOString();
      saveDb(db);
      return jsonResponse(200, { success: true, user });
    }

    if (pathname === '/api/user/notifications/settings' && upperMethod === 'GET') {
      if (!reqUser) return requireAuthFail();
      const db = getDb();
      let settings = db.notificationSettings.find((n) => n.userId === reqUser.id);
      if (!settings) {
        settings = { id: `nset_${Date.now()}`, userId: reqUser.id, emailEnabled: true, notifyOnMissing: true, dailySummaryEnabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        db.notificationSettings.push(settings);
        saveDb(db);
      }
      return jsonResponse(200, { success: true, settings });
    }

    if (pathname === '/api/user/notifications/settings' && upperMethod === 'PUT') {
      if (!reqUser) return requireAuthFail();
      const { emailEnabled, notifyOnMissing, dailySummaryEnabled } = body;
      const db = getDb();
      let settings = db.notificationSettings.find((n) => n.userId === reqUser.id);
      if (!settings) {
        settings = { id: `nset_${Date.now()}`, userId: reqUser.id, emailEnabled: emailEnabled !== undefined ? emailEnabled : true, notifyOnMissing: notifyOnMissing !== undefined ? notifyOnMissing : true, dailySummaryEnabled: dailySummaryEnabled !== undefined ? dailySummaryEnabled : true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        db.notificationSettings.push(settings);
      } else {
        if (emailEnabled !== undefined) settings.emailEnabled = emailEnabled;
        if (notifyOnMissing !== undefined) settings.notifyOnMissing = notifyOnMissing;
        if (dailySummaryEnabled !== undefined) settings.dailySummaryEnabled = dailySummaryEnabled;
        settings.updatedAt = new Date().toISOString();
      }
      saveDb(db);
      return jsonResponse(200, { success: true, settings });
    }

    // --- BAG CHECK & HARDWARE SCAN ---
    if (upperMethod === 'POST' && (pathname === '/api/bag/check' || pathname === '/api/scans')) {
      const { bagId, scannedUids = [], scanned_uids, source = 'RC522 Proximity Tap', forceActiveOverride = false, batteryLevel = 94, battery_level } = body;
      const uidsInput = scannedUids.length ? scannedUids : (scanned_uids || []);
      const db = getDb();
      const userId = reqUser ? reqUser.id : (db.users[0] ? db.users[0].id : 'usr_demo_01');
      const user = db.users.find((u) => u.id === userId) || db.users[0];
      let bag = bagId ? db.bags.find((b) => b.id === bagId && b.userId === userId) : null;
      if (!bag) bag = db.bags.find((b) => b.userId === userId && b.isDefault) || db.bags.find((b) => b.userId === userId) || db.bags[0];

      const schedule = db.schedules.find((s) => s.userId === userId) || { activeDays: ['mon', 'tue', 'wed', 'thu', 'fri'] };
      const daysOfWeek = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
      const todayCode = daysOfWeek[new Date().getDay()];
      const isTodayActive = schedule.activeDays.includes(todayCode);

      const expectedItems = db.items.filter((i) => i.bagId === (bag ? bag.id : '') && i.userId === userId);
      const cleanScannedUids = uidsInput.map((uid) => String(uid).trim().toUpperCase().replace(/[^0-9A-Z_-]/g, '')).filter(Boolean);

      const presentItems = [];
      const missingItems = [];
      const recognizedUids = [];
      expectedItems.forEach((item) => {
        if (cleanScannedUids.includes(item.rfidUid.toUpperCase())) {
          presentItems.push(item);
          recognizedUids.push(item.rfidUid.toUpperCase());
        } else {
          missingItems.push(item);
        }
      });
      const unknownUids = cleanScannedUids.filter((uid) => !recognizedUids.includes(uid));

      const scanRecord = {
        id: `scan_${Date.now()}`,
        userId: user ? user.id : 'usr_demo_01',
        bagId: bag ? bag.id : 'bag_demo_01',
        bagName: bag ? bag.name : 'My Bag',
        timestamp: new Date().toISOString(),
        source,
        scannedUids: cleanScannedUids,
        presentCount: presentItems.length,
        totalExpected: expectedItems.length,
        isAllPresent: missingItems.length === 0,
        missingItems: missingItems.map((m) => ({ id: m.id, name: m.name, rfidUid: m.rfidUid, importance: m.importance })),
        unknownUids,
        batteryLevel: battery_level || batteryLevel,
        isTodayActive
      };
      db.scans.unshift(scanRecord);
      if (db.scans.length > 100) db.scans = db.scans.slice(0, 100);

      let notificationRecord = null;
      const notifSettings = db.notificationSettings.find((n) => n.userId === userId) || { emailEnabled: true, notifyOnMissing: true };
      if (missingItems.length > 0 && (isTodayActive || forceActiveOverride) && notifSettings.emailEnabled && notifSettings.notifyOnMissing) {
        const missingNames = missingItems.map((m) => m.name).join(', ');
        notificationRecord = {
          id: `notif_${Date.now()}`, userId: user.id, type: 'missing_item_alert', recipient: user.email,
          subject: 'BeePack Alert: You might be forgetting something!',
          message: `Your bag appears to be missing: ${missingNames}. Make sure you have ${missingItems.length > 1 ? 'them' : 'it'} before leaving.`,
          missingItems: missingItems.map((m) => m.name), status: 'delivered', timestamp: new Date().toISOString()
        };
        db.notifications.unshift(notificationRecord);
        if (db.notifications.length > 50) db.notifications = db.notifications.slice(0, 50);
      }
      saveDb(db);

      return jsonResponse(200, {
        success: true, scan: scanRecord, isTodayActive, todayCode,
        bagName: bag ? bag.name : 'My Bag',
        summary: {
          total: expectedItems.length, present: presentItems.length, missing: missingItems.length,
          unknownCount: unknownUids.length,
          percentage: expectedItems.length > 0 ? Math.round((presentItems.length / expectedItems.length) * 100) : 100,
          isAllPresent: missingItems.length === 0, missingItems, presentItems, unknownUids
        },
        notification: notificationRecord
      });
    }

    // Tag pairing needs scans from the ESP32, which only reach the Node server.
    if (pathname === '/api/rfid/capture') {
      if (!reqUser) return requireAuthFail();
      if (upperMethod === 'POST') {
        return jsonResponse(409, {
          success: false,
          code: 'SERVER_REQUIRED',
          error: 'Pairing with the bag\'s reader needs the server connection. Set it in Settings → Device & Server, or enter the tag UID by hand.'
        });
      }
      if (upperMethod === 'GET') return jsonResponse(200, { success: true, capture: { status: 'idle' } });
      if (upperMethod === 'DELETE') return jsonResponse(200, { success: true });
    }

    if (upperMethod === 'POST' && pathname === '/api/hardware/scan') {
      const { hardwareId, tags = [], battery = 95 } = body;
      const db = getDb();
      const bag = findBagForHardware(db, hardwareId) || db.bags[db.bags.length - 1];
      if (!bag) return jsonResponse(404, { success: false, error: 'No bag registered for this hardware. Complete onboarding first.' });
      const user = db.users.find((u) => u.id === bag.userId) || db.users[0];
      const expectedItems = db.items.filter((i) => i.bagId === bag.id);
      const cleanUids = tags.map((t) => String(t).trim().toUpperCase().replace(/[^0-9A-F]/g, ''));
      const presentItems = expectedItems.filter((i) => cleanUids.includes(i.rfidUid.toUpperCase()));
      const missingItems = expectedItems.filter((i) => !cleanUids.includes(i.rfidUid.toUpperCase()));
      const scanRecord = {
        id: `scan_hw_${Date.now()}`, userId: user.id, bagId: bag.id, bagName: bag.name,
        timestamp: new Date().toISOString(), source: 'ESP32 + RC522 (Hardware RFID)',
        scannedUids: cleanUids, presentCount: presentItems.length, totalExpected: expectedItems.length,
        isAllPresent: missingItems.length === 0,
        missingItems: missingItems.map((m) => ({ id: m.id, name: m.name, rfidUid: m.rfidUid })),
        unknownUids: cleanUids.filter((uid) => !expectedItems.some((i) => i.rfidUid.toUpperCase() === uid)),
        batteryLevel: battery
      };
      db.scans.unshift(scanRecord);
      saveDb(db);
      return jsonResponse(200, { success: true, message: 'Hardware scan recorded', scan: scanRecord });
    }

    if (upperMethod === 'GET' && pathname === '/api/user/scans') {
      const db = getDb();
      const userId = reqUser ? reqUser.id : (db.users[0] ? db.users[0].id : null);
      const scans = userId ? db.scans.filter((s) => s.userId === userId) : db.scans;
      return jsonResponse(200, { success: true, scans: scans.slice(0, 30) });
    }

    if (upperMethod === 'POST' && pathname === '/api/notifications/send-missing-alert') {
      const { missingItems = [], bagName = 'My Bag', recipientEmail } = body;
      const db = getDb();
      const user = reqUser || db.users[0];
      const targetEmail = recipientEmail || (user ? user.email : 'user@example.com');
      const missingList = Array.isArray(missingItems) ? missingItems.join(', ') : missingItems;
      const notif = {
        id: `notif_${Date.now()}`, userId: user ? user.id : 'usr_demo_01', type: 'missing_item_alert',
        recipient: targetEmail, subject: 'BeePack Alert: You might be forgetting something!',
        message: `Your bag (${bagName}) appears to be missing: ${missingList || 'essential items'}. Make sure you have everything before leaving!`,
        missingItems: Array.isArray(missingItems) ? missingItems : [missingItems],
        status: 'delivered', timestamp: new Date().toISOString()
      };
      db.notifications.unshift(notif);
      saveDb(db);
      return jsonResponse(200, { success: true, message: `Notification successfully sent to ${targetEmail}`, notification: notif });
    }

    if (upperMethod === 'GET' && pathname === '/api/notifications/history') {
      const db = getDb();
      const userId = reqUser ? reqUser.id : (db.users[0] ? db.users[0].id : null);
      const notifs = userId ? db.notifications.filter((n) => n.userId === userId) : db.notifications;
      return jsonResponse(200, { success: true, notifications: notifs.slice(0, 20) });
    }

    // --- PERSON 2 SHARED CONTRACT ENDPOINTS ---
    if (upperMethod === 'POST' && (pathname === '/rfid/scan' || pathname === '/api/rfid/scan')) {
      const { uid, timestamp, hardwareId } = body;
      if (!uid) return jsonResponse(400, { success: false, error: 'RFID UID is required.' });
      const cleanUid = String(uid).trim().toUpperCase().replace(/[^0-9A-F]/g, '');
      const db = getDb();
      const item = db.items.find((i) => (i.rfidUid || '').toUpperCase() === cleanUid);
      const scanTimestamp = timestamp || new Date().toISOString();
      if (!item) {
        return jsonResponse(200, { success: true, recognized: false, uid: cleanUid, message: 'Unregistered RFID tag scanned. No item matched.', timestamp: scanTimestamp });
      }
      const prevStatus = item.status || 'IN_BAG';
      const newStatus = prevStatus === 'IN_BAG' ? 'REMOVED' : 'IN_BAG';
      const activityType = newStatus === 'REMOVED' ? 'ITEM_REMOVED' : 'ITEM_RETURNED';
      item.status = newStatus;
      item.updatedAt = scanTimestamp;
      const activityRecord = {
        activityId: `act_${Date.now()}_${Math.floor(Math.random() * 1000)}`, id: `act_${Date.now()}`,
        userId: item.userId, type: activityType, itemId: item.itemId || item.id, timestamp: scanTimestamp,
        details: activityType === 'ITEM_REMOVED' ? `${item.name} was removed from the bag` : `${item.name} was returned to the bag`
      };
      if (!db.activities) db.activities = [];
      db.activities.unshift(activityRecord);
      saveDb(db);
      const notification = dispatchNotification({
        userId: item.userId, type: activityType,
        title: activityType === 'ITEM_REMOVED' ? `${item.name} Removed` : `${item.name} Returned`,
        message: activityType === 'ITEM_REMOVED' ? `${item.name} has been removed from your backpack.` : `${item.name} is safely back inside your backpack.`,
        data: { itemId: item.itemId || item.id, rfidUid: cleanUid, status: newStatus, hardwareId: hardwareId || null, timestamp: scanTimestamp }
      });
      return jsonResponse(200, {
        success: true, recognized: true,
        item: { itemId: item.itemId || item.id, userId: item.userId, name: item.name, rfidUid: item.rfidUid, type: item.type, status: item.status },
        transition: { from: prevStatus, to: newStatus },
        activity: activityRecord, notification, eventType: activityType, timestamp: scanTimestamp
      });
    }

    if (upperMethod === 'POST' && (pathname === '/bag/event' || pathname === '/api/bag/event')) {
      const { event, timestamp, hardwareId, userId } = body;
      if (!event) return jsonResponse(400, { success: false, error: "Event ('OPEN' or 'CLOSE') is required." });
      const rawEvent = String(event).toUpperCase();
      const isOpened = rawEvent.includes('OPEN');
      const activityType = isOpened ? 'BAG_OPENED' : 'BAG_CLOSED';
      const eventTimestamp = timestamp || new Date().toISOString();
      const db = getDb();
      let targetUserId = userId || (reqUser ? (reqUser.userId || reqUser.id) : null);
      const bag = findBagForHardware(db, hardwareId, targetUserId);
      if (!targetUserId) targetUserId = bag ? bag.userId : (db.users[0] ? db.users[0].userId : 'usr_demo_01');
      const activityRecord = {
        activityId: `act_${Date.now()}_${Math.floor(Math.random() * 1000)}`, id: `act_${Date.now()}`,
        userId: targetUserId, type: activityType, itemId: null, timestamp: eventTimestamp,
        details: isOpened ? 'Backpack zipper opened' : 'Backpack zipper secured and closed'
      };
      if (!db.activities) db.activities = [];
      db.activities.unshift(activityRecord);
      saveDb(db);
      const notification = dispatchNotification({
        userId: targetUserId, type: activityType,
        title: isOpened ? 'Bag Opened' : 'Bag Closed',
        message: isOpened ? 'Your backpack was opened.' : 'Your backpack was closed.',
        data: { event: activityType, hardwareId: hardwareId || (bag ? bag.hardwareId : null), timestamp: eventTimestamp }
      });
      return jsonResponse(200, { success: true, event: activityType, timestamp: eventTimestamp, activity: activityRecord, notification });
    }

    if (pathname === '/reminders' || pathname === '/api/reminders') {
      if (upperMethod === 'POST') {
        const { userId, itemId, reminderTime, message } = body;
        if (!reminderTime) return jsonResponse(400, { success: false, error: 'reminderTime is required.' });
        const due = new Date(reminderTime);
        if (isNaN(due.getTime())) return jsonResponse(400, { success: false, error: 'Invalid reminderTime date format.' });
        const db = getDb();
        const targetUserId = userId || (reqUser ? (reqUser.userId || reqUser.id) : (db.users[0] ? db.users[0].userId : 'usr_demo_01'));
        const item = itemId ? db.items.find((i) => i.itemId === itemId || i.id === itemId) : null;
        const reminderId = `rem_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const reminderRecord = {
          reminderId, id: reminderId, userId: targetUserId, itemId: itemId || null,
          reminderTime: due.toISOString(), status: 'PENDING',
          message: message || (item ? `Pack your ${item.name}` : 'Backpack reminder'),
          createdAt: new Date().toISOString()
        };
        if (!db.reminders) db.reminders = [];
        db.reminders.push(reminderRecord);
        if (!db.activities) db.activities = [];
        db.activities.unshift({
          activityId: `act_${Date.now()}_${Math.floor(Math.random() * 1000)}`, id: `act_${Date.now()}`,
          userId: targetUserId, type: 'REMINDER_CREATED', itemId: itemId || null,
          timestamp: new Date().toISOString(), details: reminderRecord.message
        });
        saveDb(db);
        return jsonResponse(201, { success: true, reminder: reminderRecord });
      }
      if (upperMethod === 'GET') {
        const db = getDb();
        const targetUserId = query.get('userId') || (reqUser ? (reqUser.userId || reqUser.id) : null);
        const status = query.get('status');
        let reminders = db.reminders || [];
        if (targetUserId) reminders = reminders.filter((r) => r.userId === targetUserId);
        if (status) reminders = reminders.filter((r) => r.status.toUpperCase() === status.toUpperCase());
        return jsonResponse(200, {
          success: true,
          reminders: reminders.map((r) => ({ reminderId: r.reminderId || r.id, userId: r.userId, itemId: r.itemId, reminderTime: r.reminderTime, status: r.status, message: r.message }))
        });
      }
    }

    const remTriggerMatch = pathname.match(/^\/(?:api\/)?reminders\/([^/]+)\/trigger$/);
    if (remTriggerMatch && upperMethod === 'POST') {
      const id = remTriggerMatch[1];
      const db = getDb();
      const reminder = (db.reminders || []).find((r) => r.reminderId === id || r.id === id);
      if (!reminder) return jsonResponse(404, { success: false, error: 'Reminder not found' });
      reminder.status = 'FIRED';
      reminder.firedAt = new Date().toISOString();
      const item = (db.items || []).find((i) => i.id === reminder.itemId || i.itemId === reminder.itemId);
      const itemName = item ? item.name : 'Tracked Belonging';
      saveDb(db);
      const notification = dispatchNotification({
        userId: reminder.userId, type: 'REMINDER_FIRED',
        title: `Reminder: ${itemName}`,
        message: reminder.message || `Don't forget to pack your ${itemName}!`,
        data: { reminderId: reminder.reminderId || reminder.id, itemId: reminder.itemId }
      });
      return jsonResponse(200, { success: true, message: 'Reminder fired successfully and email sent to user.', reminder, notification });
    }

    const remIdMatch = pathname.match(/^\/(?:api\/)?reminders\/([^/]+)$/);
    if (remIdMatch && upperMethod === 'DELETE') {
      const id = remIdMatch[1];
      const db = getDb();
      const idx = (db.reminders || []).findIndex((r) => r.reminderId === id || r.id === id);
      if (idx === -1) return jsonResponse(404, { success: false, error: 'Reminder not found' });
      db.reminders[idx].status = 'CANCELLED';
      saveDb(db);
      return jsonResponse(200, { success: true, message: 'Reminder cancelled successfully' });
    }

    if (pathname === '/api/emails' && upperMethod === 'GET') {
      const db = getDb();
      let emails = db.sentEmails || [];
      const targetUserId = reqUser ? (reqUser.userId || reqUser.id) : null;
      if (targetUserId) emails = emails.filter((e) => e.userId === targetUserId || !e.userId);
      const type = query.get('type');
      if (type) emails = emails.filter((e) => e.type === type.toUpperCase());
      return jsonResponse(200, { success: true, count: emails.length, emails });
    }

    const emailIdMatch = pathname.match(/^\/api\/emails\/([^/]+)$/);
    if (emailIdMatch && upperMethod === 'GET' && emailIdMatch[1] !== 'test') {
      const db = getDb();
      const email = (db.sentEmails || []).find((e) => e.id === emailIdMatch[1]);
      if (!email) return jsonResponse(404, { success: false, error: 'Email not found' });
      return jsonResponse(200, { success: true, email });
    }

    const userProfileMatch = pathname.match(/^\/(?:api\/)?users\/([^/]+)\/profile$/);
    if (userProfileMatch) {
      const id = userProfileMatch[1];
      const db = getDb();
      const user = db.users.find((u) => u.userId === id || u.id === id);
      if (!user) return jsonResponse(404, { success: false, error: 'User not found' });
      if (upperMethod === 'GET') {
        const schedule = db.schedules.find((s) => s.userId === user.userId || s.userId === user.id) || null;
        const items = db.items.filter((i) => i.userId === user.userId || i.userId === user.id);
        const bags = db.bags.filter((b) => b.userId === user.userId || b.userId === user.id);
        return jsonResponse(200, {
          success: true,
          user: { userId: user.userId || user.id, id: user.userId || user.id, name: user.name, email: user.email, username: user.username, avatar: user.avatar || user.profileImage, useCase: user.useCase || user.userType },
          schedule: schedule ? { userId: schedule.userId, day: schedule.day || schedule.activeDays, startTime: schedule.startTime, endTime: schedule.endTime, active: schedule.active !== undefined ? schedule.active : true } : null,
          itemsCount: items.length,
          bagsCount: bags.length
        });
      }
      if (upperMethod === 'PUT') {
        const { name, username, avatar, useCase, day, startTime, endTime, active } = body;
        if (name) user.name = name.trim();
        if (username) user.username = username.trim();
        if (avatar) { user.avatar = avatar; user.profileImage = avatar; }
        if (useCase) { user.useCase = useCase; user.userType = useCase; }
        user.updatedAt = new Date().toISOString();
        let schedule = db.schedules.find((s) => s.userId === user.userId || s.userId === user.id);
        if (day !== undefined || startTime !== undefined || endTime !== undefined || active !== undefined) {
          if (!schedule) {
            schedule = { id: `sch_${Date.now()}`, userId: user.userId || user.id, day: day || ['mon', 'tue', 'wed', 'thu', 'fri'], activeDays: day || ['mon', 'tue', 'wed', 'thu', 'fri'], startTime: startTime || '08:30', endTime: endTime || '17:00', active: active !== undefined ? active : true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
            db.schedules.push(schedule);
          } else {
            if (day !== undefined) { schedule.day = Array.isArray(day) ? day : [day]; schedule.activeDays = schedule.day; }
            if (startTime !== undefined) schedule.startTime = startTime;
            if (endTime !== undefined) schedule.endTime = endTime;
            if (active !== undefined) schedule.active = active;
            schedule.updatedAt = new Date().toISOString();
          }
        }
        saveDb(db);
        return jsonResponse(200, {
          success: true,
          user: { userId: user.userId || user.id, id: user.userId || user.id, name: user.name, email: user.email, username: user.username, avatar: user.avatar || user.profileImage, useCase: user.useCase || user.userType },
          schedule: schedule ? { userId: schedule.userId, day: schedule.day || schedule.activeDays, startTime: schedule.startTime, endTime: schedule.endTime, active: schedule.active !== undefined ? schedule.active : true } : null
        });
      }
    }

    if (upperMethod === 'POST' && (pathname === '/rfid/register' || pathname === '/api/rfid/register')) {
      const { itemId, rfidUid } = body;
      if (!itemId || !rfidUid) return jsonResponse(400, { success: false, error: 'Both itemId and rfidUid are required.' });
      const cleanUid = String(rfidUid).trim().toUpperCase().replace(/[^0-9A-F]/g, '');
      if (!cleanUid) return jsonResponse(400, { success: false, error: 'Valid hexadecimal RFID UID is required.' });
      const db = getDb();
      const item = db.items.find((i) => i.itemId === itemId || i.id === itemId);
      if (!item) return jsonResponse(404, { success: false, error: 'Item not found.' });
      item.rfidUid = cleanUid;
      item.updatedAt = new Date().toISOString();
      saveDb(db);
      return jsonResponse(200, { success: true, message: 'RFID UID successfully linked to item', item: { itemId: item.itemId || item.id, userId: item.userId, name: item.name, rfidUid: item.rfidUid, type: item.type, status: item.status } });
    }

    if (pathname === '/notifications/settings' || pathname === '/api/notifications/settings') {
      const db = getDb();
      const targetUserId = query.get('userId') || body.userId || (reqUser ? (reqUser.userId || reqUser.id) : 'usr_demo_01');
      let settings = (db.notificationSettings || []).find((n) => n.userId === targetUserId);
      if (upperMethod === 'GET') {
        if (!settings) {
          settings = { id: `nset_${Date.now()}`, userId: targetUserId, emailEnabled: true, pushEnabled: true, notifyOnMissing: true, notifyOnBagEvents: true, notifyOnItemRemoved: true, notifyOnReminders: true, dailySummaryEnabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
          db.notificationSettings.push(settings);
          saveDb(db);
        }
        return jsonResponse(200, { success: true, settings });
      }
      if (upperMethod === 'PUT') {
        const { emailEnabled, pushEnabled, notifyOnMissing, notifyOnSecurityAlert, notifyOnBagEvents, notifyOnItemRemoved, notifyOnReminders } = body;
        if (!settings) {
          settings = { id: `nset_${Date.now()}`, userId: targetUserId, emailEnabled: emailEnabled !== undefined ? emailEnabled : true, pushEnabled: pushEnabled !== undefined ? pushEnabled : true, notifyOnMissing: notifyOnMissing !== undefined ? notifyOnMissing : true, notifyOnSecurityAlert: notifyOnSecurityAlert !== undefined ? notifyOnSecurityAlert : true, notifyOnBagEvents: notifyOnBagEvents !== undefined ? notifyOnBagEvents : true, notifyOnItemRemoved: notifyOnItemRemoved !== undefined ? notifyOnItemRemoved : true, notifyOnReminders: notifyOnReminders !== undefined ? notifyOnReminders : true, dailySummaryEnabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
          db.notificationSettings.push(settings);
        } else {
          if (emailEnabled !== undefined) settings.emailEnabled = emailEnabled;
          if (pushEnabled !== undefined) settings.pushEnabled = pushEnabled;
          if (notifyOnMissing !== undefined) settings.notifyOnMissing = notifyOnMissing;
          if (notifyOnSecurityAlert !== undefined) settings.notifyOnSecurityAlert = notifyOnSecurityAlert;
          if (notifyOnBagEvents !== undefined) settings.notifyOnBagEvents = notifyOnBagEvents;
          if (notifyOnItemRemoved !== undefined) settings.notifyOnItemRemoved = notifyOnItemRemoved;
          if (notifyOnReminders !== undefined) settings.notifyOnReminders = notifyOnReminders;
          settings.updatedAt = new Date().toISOString();
        }
        saveDb(db);
        return jsonResponse(200, { success: true, settings });
      }
    }

    if (pathname === '/api/emails/test' && upperMethod === 'POST') {
      const { type = 'BAG_OPENED', recipient } = body;
      const db = getDb();
      const user = reqUser || db.users[0];
      const to = recipient || (user ? user.email : 'alex.rivera@example.com');
      const userName = user ? user.name : 'Alex Rivera';
      const userId = user ? (user.userId || user.id) : 'usr_demo_01';
      const bag = (db.bags && db.bags[0]) || { name: 'My College Bag', hardwareId: 'ESP32-BAG-01' };
      let result;
      if (type === 'BAG_CLOSED') {
        result = sendBagClosedEmail({ userId, to, userName, bagName: bag.name, timestamp: new Date().toISOString(), hardwareId: bag.hardwareId });
      } else if (type === 'REMINDER' || type === 'REMINDER_FIRED') {
        result = sendReminderEmail({ userId, to, userName, itemName: 'Laptop Charger', reminderMessage: 'Pack charger before leaving for evening lab!', dueTime: new Date().toISOString(), bagName: bag.name });
      } else {
        result = sendBagOpenedEmail({ userId, to, userName, bagName: bag.name, timestamp: new Date().toISOString(), hardwareId: bag.hardwareId });
      }
      return jsonResponse(200, { success: true, message: `Test email (${type}) sent successfully to ${to}`, email: result });
    }

    if ((pathname === '/activity' || pathname === '/api/activity') && upperMethod === 'GET') {
      const db = getDb();
      const targetUserId = query.get('userId') || (reqUser ? (reqUser.userId || reqUser.id) : null);
      const type = query.get('type');
      const limit = Math.min(parseInt(query.get('limit') || '50', 10) || 50, 100);
      let activities = db.activities || [];
      if (targetUserId) activities = activities.filter((a) => a.userId === targetUserId);
      if (type) activities = activities.filter((a) => a.type.toUpperCase() === type.toUpperCase());
      activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      return jsonResponse(200, {
        success: true,
        activities: activities.slice(0, limit).map((a) => ({ activityId: a.activityId || a.id, userId: a.userId, type: a.type, itemId: a.itemId, timestamp: a.timestamp, details: a.details }))
      });
    }

    if ((pathname === '/items' || pathname === '/api/items') && upperMethod === 'GET') {
      const db = getDb();
      let items = db.items || [];
      const uid = query.get('userId') || (reqUser ? (reqUser.userId || reqUser.id) : null);
      if (uid) items = items.filter((i) => i.userId === uid);
      if (query.get('bagId')) items = items.filter((i) => i.bagId === query.get('bagId'));
      return jsonResponse(200, { success: true, items });
    }

    if (pathname === '/api/lists' && upperMethod === 'GET') {
      const db = getDb();
      return jsonResponse(200, { success: true, lists: db.lists || [] });
    }

    if (pathname === '/api/scans' && upperMethod === 'GET') {
      const db = getDb();
      return jsonResponse(200, { success: true, scans: (db.scans || []).slice(0, 20) });
    }

    if (pathname === '/api/analytics' && upperMethod === 'GET') {
      const db = getDb();
      const totalScans = db.scans.length;
      const perfectScans = db.scans.filter((s) => s.isAllPresent).length;
      return jsonResponse(200, {
        success: true,
        analytics: {
          total_scans: totalScans,
          perfect_scans: perfectScans,
          overall_readiness_pct: totalScans > 0 ? Math.round((perfectScans / totalScans) * 100) : 100,
          total_tracked_items: db.items.length,
          total_bags: db.bags.length,
          last_scan: db.scans[0] || null
        }
      });
    }

    if (pathname === '/api/reset-db' && upperMethod === 'POST') {
      saveDb(createDefaultSeedData());
      saveSessions({});
      return jsonResponse(200, { success: true, message: 'Database reset to defaults' });
    }

    return jsonResponse(404, { success: false, error: `Endpoint not found: ${upperMethod} ${pathname}` });
  }

  function isNativeMobileApp() {
    if (global.Capacitor && typeof global.Capacitor.isNativePlatform === 'function') {
      return global.Capacitor.isNativePlatform();
    }
    const proto = (global.location && global.location.protocol) || '';
    return proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:';
  }

  function isApiUrl(urlStr) {
    if (typeof urlStr !== 'string') return false;
    return /^\/(api|rfid|bag|reminders|activity|notifications|auth\/verify|users|items)(\/|\?|$)/.test(urlStr);
  }

  function serverUnreachable() {
    return jsonResponse(503, {
      success: false,
      offline: true,
      error: "Can't reach the BeePack server. Check your connection and try again."
    });
  }

  function installFetchInterceptor() {
    if (typeof global.fetch !== 'function') return;
    const originalFetch = global.fetch.bind(global);

    global.fetch = async function (input, init = {}) {
      const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      if (!isApiUrl(urlStr)) {
        return originalFetch(input, init);
      }

      const method = (init && init.method) || (typeof input === 'object' && input.method) || 'GET';
      const body = (init && init.body) || null;
      const headers = (init && init.headers) || {};

      // If the app uses a server, an unreachable server is reported as an error.
      // (Silently switching to the on-device database would show made-up data
      // and keep the user's changes off the server.)
      // (the website always talks to the server it was loaded from)
      const configuredServerUrl = isNativeMobileApp() ? serverUrl() : global.localStorage.getItem(SERVER_URL_STORAGE_KEY);
      if (configuredServerUrl) {
        try {
          const target = configuredServerUrl.replace(/\/+$/, '') + urlStr;
          return await originalFetch(target, init);
        } catch (err) {
          return serverUnreachable();
        }
      }

      if (isNativeMobileApp()) {
        return handleLocalApi(method, urlStr, body, headers);
      }

      // Web app served by the BeePack server
      try {
        return await originalFetch(input, init);
      } catch (err) {
        return serverUnreachable();
      }
    };

    // Run client-side reminder scheduler every 10 seconds when running in app/offline mode
    if (typeof global.setInterval === 'function') {
      const timer = global.setInterval(() => {
        if (isNativeMobileApp() && !serverUrl()) {
          try {
            checkPendingReminders();
          } catch (e) {}
        }
      }, 10000);
      if (timer && timer.unref) timer.unref();
    }
  }

  // Ensure initial DB is seeded immediately
  if (typeof global.localStorage !== 'undefined') {
    getDb();
    installFetchInterceptor();
  }

  global.beepackLocalBackend = {
    handleLocalApi,
    getDb,
    saveDb,
    checkPendingReminders,
    isNativeMobileApp,
    setServerUrl: (url) => {
      if (url && url.trim()) global.localStorage.setItem(SERVER_URL_STORAGE_KEY, url.trim());
      else global.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    },
    getServerUrl: () => serverUrl()
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.beepackLocalBackend;
  }
})(typeof window !== 'undefined' ? window : globalThis);
