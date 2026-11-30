/**
 * BeePack — Email notifications
 * Sends branded HTML emails through SMTP (Nodemailer) when configured,
 * otherwise records them in the database outbox. Types:
 * - BAG_OPENED, BAG_CLOSED, REMINDER_FIRED, MISSING_ITEM
 */

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { store } = require('../database');

// Read SMTP Configuration from environment
const SMTP_CONFIG = {
  host: process.env.SMTP_HOST || process.env.MAIL_HOST || null,
  port: parseInt(process.env.SMTP_PORT || process.env.MAIL_PORT || '465', 10),
  secure: process.env.SMTP_SECURE === 'true' || process.env.SMTP_PORT === '465' || (!process.env.SMTP_PORT && true),
  user: process.env.SMTP_USER || process.env.GMAIL_USER || null,
  pass: process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || null,
  from: process.env.SMTP_FROM || process.env.MAIL_FROM || 'BeePack <no-reply@beepack.local>'
};

// Where links in emails point (the BeePack web app)
const APP_URL = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

// Escape user-provided text (names, items, notes) before putting it in email HTML
const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Header values must be a single line (a line break would start a new header)
const oneLine = (value) => String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim();

// Times in emails are shown in the recipient's timezone when we know it
function formatTime(ts, timeZone) {
  const opts = { hour: '2-digit', minute: '2-digit' };
  try { return new Date(ts || Date.now()).toLocaleTimeString('en-US', timeZone ? { ...opts, timeZone } : opts); } catch (e) { return new Date(ts || Date.now()).toLocaleTimeString('en-US', opts); }
}
function formatDate(ts, timeZone) {
  const opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
  try { return new Date(ts || Date.now()).toLocaleDateString('en-US', timeZone ? { ...opts, timeZone } : opts); } catch (e) { return new Date(ts || Date.now()).toLocaleDateString('en-US', opts); }
}

/**
 * Send an email over SMTP with Nodemailer, which encodes headers and bodies
 * correctly, verifies the server's certificate, and (requireTLS) never sends
 * the password over an unencrypted connection.
 */
let transporter = null;
function getTransporter() {
  if (!transporter) {
    const secure = SMTP_CONFIG.secure || SMTP_CONFIG.port === 465;
    transporter = nodemailer.createTransport({
      host: SMTP_CONFIG.host,
      port: SMTP_CONFIG.port,
      secure,              // TLS from the start (port 465)
      requireTLS: !secure, // otherwise insist on STARTTLS before logging in
      auth: { user: SMTP_CONFIG.user, pass: SMTP_CONFIG.pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000
    });
  }
  return transporter;
}

async function sendViaSmtp({ from, to, subject, html, text }) {
  if (!SMTP_CONFIG.host || !SMTP_CONFIG.user || !SMTP_CONFIG.pass) {
    throw new Error("SMTP credentials not fully configured");
  }
  const info = await getTransporter().sendMail({ from: from || SMTP_CONFIG.from, to, subject, html, text });
  return { success: true, method: 'smtp_live', messageId: info.messageId };
}

/**
 * Universal Email Dispatcher
 * Transmits live over SMTP if configured; otherwise records delivery in persistent DB outbox with preview.
 */
async function sendEmail({ to, subject, html, text, type = "GENERAL", userId = null, metadata = {} }) {
  const emailId = `eml_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const timestamp = new Date().toISOString();

  const emailRecord = {
    id: emailId,
    userId: userId || null, // never file an email under someone else (e.g. the demo user)
    type,
    from: SMTP_CONFIG.from,
    to: oneLine(to),
    subject: oneLine(subject),
    text: text || "BeePack Alert",
    html,
    metadata,
    status: "delivered",
    deliveryMode: "simulated_local",
    timestamp
  };

  // Attempt live SMTP transmission if credentials are set
  if (SMTP_CONFIG.host && SMTP_CONFIG.user && SMTP_CONFIG.pass) {
    try {
      await sendViaSmtp({
        from: SMTP_CONFIG.from,
        to: emailRecord.to,
        subject: emailRecord.subject,
        html: emailRecord.html,
        text: emailRecord.text
      });
      emailRecord.deliveryMode = "smtp_live";
      console.log(`[EMAIL DISPATCH - LIVE SMTP] Transmitted to ${emailRecord.to} | Subject: ${subject}`);
    } catch (smtpErr) {
      console.warn(`[EMAIL DISPATCH - SMTP WARNING] ${smtpErr.message}. Falling back to recorded outbox delivery.`);
      emailRecord.deliveryMode = "smtp_fallback_recorded";
      emailRecord.deliveryNote = smtpErr.message;
    }
  } else {
    console.log(`\n======================================================`);
    console.log(`[EMAIL DISPATCH - RECORDED DELIVERY]`);
    console.log(`To:      ${emailRecord.to}`);
    console.log(`Subject: ${emailRecord.subject}`);
    console.log(`Type:    ${emailRecord.type}`);
    console.log(`Time:    ${emailRecord.timestamp}`);
    console.log(`======================================================\n`);
  }

  // Persist into database sentEmails collection
  try {
    await store.sentEmails.insert(emailRecord);
  } catch (dbErr) {
    console.error("Failed to save email to db:", dbErr);
  }

  return emailRecord;
}

/**
 * HTML Templates
 */

function buildEmailShell({ title, badgeText, badgeColor, preheader, contentHtml }) {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 0; background-color: #050505; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #E2E8F0; }
    .email-wrapper { max-width: 580px; margin: 20px auto; background: #0E0E0E; border: 1px solid #1E293B; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.8); }
    .email-header { padding: 24px 30px; background: linear-gradient(180deg, #161B22 0%, #0E0E0E 100%); border-bottom: 1px solid #1E293B; display: flex; align-items: center; justify-content: space-between; }
    .logo-text { font-size: 16px; font-weight: 800; letter-spacing: 0.05em; color: #FFFFFF; }
    .logo-accent { color: #00E5FF; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 9999px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; background: ${badgeColor === 'red' ? 'rgba(239, 68, 68, 0.15)' : (badgeColor === 'green' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(0, 229, 255, 0.15)')}; color: ${badgeColor === 'red' ? '#F87171' : (badgeColor === 'green' ? '#4ADE80' : '#00E5FF')}; border: 1px solid ${badgeColor === 'red' ? '#EF4444' : (badgeColor === 'green' ? '#22C55E' : '#00E5FF')}; }
    .email-body { padding: 32px 30px; }
    .headline { font-size: 22px; font-weight: 700; color: #FFFFFF; margin: 0 0 12px; line-height: 1.3; }
    .description { font-size: 14px; line-height: 1.6; color: #94A3B8; margin: 0 0 24px; }
    .info-card { background: #13171F; border: 1px solid #232936; border-radius: 8px; padding: 18px 20px; margin-bottom: 24px; }
    .info-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #1A202C; font-size: 13px; }
    .info-row:last-child { border-bottom: none; }
    .info-label { color: #64748B; }
    .info-value { color: #FFFFFF; font-weight: 600; font-family: monospace; }
    .btn-action { display: inline-block; padding: 12px 24px; background: linear-gradient(135deg, #00E5FF, #00B4D8); color: #030303; font-weight: 700; font-size: 14px; text-decoration: none; border-radius: 9999px; text-align: center; }
    .email-footer { padding: 20px 30px; background: #080A0D; border-top: 1px solid #1A202C; font-size: 12px; color: #475569; text-align: center; }
  </style>
</head>
<body>
  <div style="display: none; max-height: 0px; overflow: hidden;">${preheader || title}</div>
  <div class="email-wrapper">
    <div class="email-header">
      <div class="logo-text">Bee<span class="logo-accent">Pack</span></div>
      <span class="badge">${badgeText}</span>
    </div>
    <div class="email-body">
      ${contentHtml}
    </div>
    <div class="email-footer">
      <p style="margin: 0 0 6px;">IoT RFID Smart Backpack • Live Telemetry & Security Alerts</p>
      <p style="margin: 0;">Connected to ESP32 RC522 Reader • Powered by BeePack v2</p>
    </div>
  </div>
</body>
</html>
  `;
}

/**
 * 1. Bag Opened Email
 */
async function sendBagOpenedEmail({ userId, to, userName, bagName, timestamp, hardwareId, timeZone }) {
  const timeFormatted = formatTime(timestamp, timeZone);
  const dateFormatted = formatDate(timestamp, timeZone);

  const contentHtml = `
    <h1 class="headline">⚠️ Your Backpack Was Opened</h1>
    <p class="description">
      Hello ${esc(userName || 'there')},<br>
      Your smart backpack zipper sensor detected that the bag was <strong>OPENED</strong> at <strong>${timeFormatted}</strong> on ${dateFormatted}.
    </p>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Bag:</span>
        <span class="info-value">${esc(bagName || 'My College Bag')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Event:</span>
        <span class="info-value" style="color: #F87171;">BAG_OPENED</span>
      </div>
      <div class="info-row">
        <span class="info-label">Hardware Sensor:</span>
        <span class="info-value">${esc(hardwareId || 'ESP32-BAG-01')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Detection Time:</span>
        <span class="info-value">${timeFormatted}</span>
      </div>
    </div>

    <p style="font-size: 13px; color: #94A3B8; margin-bottom: 24px;">
      If you did not open your bag or left it unattended in a public area, please verify your belongings immediately.
    </p>

    <a href="${APP_URL}/#dashboard" class="btn-action">Check Bag Inventory on Dashboard →</a>
  `;

  return sendEmail({
    userId,
    to,
    type: "BAG_OPENED",
    subject: `⚠️ Alert: Your BeePack was OPENED (${timeFormatted})`,
    text: `Alert: Your BeePack (${bagName || 'My Bag'}) was OPENED at ${timeFormatted}. Check your belongings on your dashboard.`,
    html: buildEmailShell({
      title: "Bag Opened Alert",
      badgeText: "Security Alert",
      badgeColor: "red",
      preheader: `Your BeePack was opened at ${timeFormatted}.`,
      contentHtml
    }),
    metadata: { bagName, timestamp, hardwareId }
  });
}

/**
 * 2. Bag Closed Email
 */
async function sendBagClosedEmail({ userId, to, userName, bagName, timestamp, hardwareId, timeZone }) {
  const timeFormatted = formatTime(timestamp, timeZone);
  const dateFormatted = formatDate(timestamp, timeZone);

  const contentHtml = `
    <h1 class="headline">🔒 Backpack Secured & Closed</h1>
    <p class="description">
      Hello ${esc(userName || 'there')},<br>
      Your smart backpack zipper sensor confirmed that the bag was <strong>CLOSED & SECURED</strong> at <strong>${timeFormatted}</strong> on ${dateFormatted}.
    </p>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Bag:</span>
        <span class="info-value">${esc(bagName || 'My College Bag')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Status:</span>
        <span class="info-value" style="color: #4ADE80;">BAG_CLOSED (Secured)</span>
      </div>
      <div class="info-row">
        <span class="info-label">Hardware Sensor:</span>
        <span class="info-value">${esc(hardwareId || 'ESP32-BAG-01')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Time:</span>
        <span class="info-value">${timeFormatted}</span>
      </div>
    </div>

    <p style="font-size: 13px; color: #94A3B8; margin-bottom: 24px;">
      Your RFID antenna is active and monitoring all registered essentials. Have a great, worry-free trip!
    </p>

    <a href="${APP_URL}/#dashboard" class="btn-action">Open BeePack Dashboard →</a>
  `;

  return sendEmail({
    userId,
    to,
    type: "BAG_CLOSED",
    subject: `🔒 Confirmation: Your BeePack is CLOSED (${timeFormatted})`,
    text: `Confirmation: Your BeePack was closed and secured at ${timeFormatted}.`,
    html: buildEmailShell({
      title: "Bag Closed Confirmation",
      badgeText: "Secured",
      badgeColor: "green",
      preheader: `Your BeePack was securely closed at ${timeFormatted}.`,
      contentHtml
    }),
    metadata: { bagName, timestamp, hardwareId }
  });
}

/**
 * 3. Reminder Email
 */
async function sendReminderEmail({ userId, to, userName, itemName, reminderMessage, dueTime, bagName, timeZone }) {
  const timeFormatted = dueTime 
    ? formatTime(dueTime, timeZone)
    : 'Now';

  const contentHtml = `
    <h1 class="headline">⏰ Don't Forget to Pack: ${esc(itemName || 'Your Item')}</h1>
    <p class="description">
      Hello ${esc(userName || 'there')},<br>
      This is your scheduled packing reminder for <strong>${esc(itemName || 'your essential item')}</strong>.
    </p>

    <div class="info-card" style="border-left: 4px solid #00E5FF;">
      <div style="font-size: 14px; font-weight: 600; color: #FFFFFF; margin-bottom: 8px;">Reminder Note:</div>
      <div style="font-size: 13px; color: #E2E8F0; line-height: 1.5; font-style: italic;">
        "${reminderMessage ? esc(reminderMessage) : `Remember to pack your ${esc(itemName || 'item')} into ${esc(bagName || 'your backpack')}!`}"
      </div>
    </div>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Item to Pack:</span>
        <span class="info-value" style="color: #00E5FF;">${esc(itemName || 'Tracked Item')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Target Bag:</span>
        <span class="info-value">${esc(bagName || 'My College Bag')}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Scheduled Time:</span>
        <span class="info-value">${timeFormatted}</span>
      </div>
    </div>

    <a href="${APP_URL}/#dashboard" class="btn-action">Check Bag & Confirm Packed →</a>
  `;

  return sendEmail({
    userId,
    to,
    type: "REMINDER_FIRED",
    subject: `⏰ Reminder: Don't forget to pack ${itemName || 'your item'}!`,
    text: `Packing Reminder: ${itemName}. ${reminderMessage || 'Make sure to pack it before leaving!'}`,
    html: buildEmailShell({
      title: "Packing Reminder Alert",
      badgeText: "Packing Reminder",
      badgeColor: "cyan",
      preheader: `Reminder: Don't forget to pack ${esc(itemName)}!`,
      contentHtml
    }),
    metadata: { itemName, reminderMessage, dueTime }
  });
}

/**
 * 4. Missing Items Email (the bag's scan found items missing on a bag day)
 */
async function sendMissingItemsEmail({ userId, to, userName, bagName, missingItems = [], timestamp, timeZone }) {
  const timeFormatted = formatTime(timestamp, timeZone);
  const names = missingItems.map((n) => String(n));
  const listHtml = names.map((n) => `
      <div class="info-row">
        <span class="info-label">Missing:</span>
        <span class="info-value" style="color: #F87171;">${esc(n)}</span>
      </div>`).join('');

  const contentHtml = `
    <h1 class="headline">🎒 ${names.length === 1 ? '1 item is' : `${names.length} items are`} not in your bag</h1>
    <p class="description">
      Hello ${esc(userName || 'there')},<br>
      Your bag <strong>${esc(bagName || 'My Bag')}</strong> was checked at <strong>${timeFormatted}</strong> and these items weren't found inside.
    </p>
    <div class="info-card">${listHtml}</div>
    <a href="${APP_URL}/#dashboard" class="btn-action">Open BeePack →</a>
  `;

  return sendEmail({
    userId,
    to,
    type: "MISSING_ITEM",
    subject: oneLine(`BeePack: ${names.length === 1 ? names[0] : `${names.length} items`} missing from ${bagName || 'your bag'}`),
    text: `Missing from ${bagName || 'your bag'}: ${names.join(', ')}.`,
    html: buildEmailShell({
      title: "Missing Items",
      badgeText: "Missing items",
      badgeColor: "red",
      preheader: `Missing: ${names.join(', ')}`,
      contentHtml
    }),
    metadata: { bagName, missingItems: names, timestamp }
  });
}

/**
 * 5. Security Alert Email (bag opened while guard mode was on)
 */
async function sendSecurityAlertEmail({ userId, to, userName, bagName, timestamp, timeZone }) {
  const timeFormatted = formatTime(timestamp, timeZone);
  const dateFormatted = formatDate(timestamp, timeZone);

  const contentHtml = `
    <h1 class="headline">🚨 Your bag was opened while guard mode was on</h1>
    <p class="description">
      Hello ${esc(userName || 'there')},<br>
      <strong>${esc(bagName || 'Your bag')}</strong> was opened at <strong>${timeFormatted}</strong> on ${dateFormatted} while guard mode was on.
      If this wasn't you, check your bag now.
    </p>
    <a href="${APP_URL}/#dashboard" class="btn-action">Open BeePack →</a>
  `;

  return sendEmail({
    userId,
    to,
    type: "SECURITY_ALERT",
    subject: oneLine(`🚨 Security alert: ${bagName || 'your bag'} was opened (${timeFormatted})`),
    text: `Security alert: ${bagName || 'your bag'} was opened at ${timeFormatted} while guard mode was on.`,
    html: buildEmailShell({
      title: "Security Alert",
      badgeText: "Security alert",
      badgeColor: "red",
      preheader: `${bagName || 'Your bag'} was opened at ${timeFormatted} while guard mode was on.`,
      contentHtml
    }),
    metadata: { bagName, timestamp }
  });
}

module.exports = {
  sendEmail,
  sendBagOpenedEmail,
  sendBagClosedEmail,
  sendReminderEmail,
  sendMissingItemsEmail,
  sendSecurityAlertEmail,
  SMTP_CONFIG
};
