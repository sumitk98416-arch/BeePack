/**
 * BeePack Reminder Scheduler
 * Fires reminders when their time comes.
 *
 * Instead of asking the database every few seconds, it looks up the next due
 * reminder and sleeps until then (re-checking at least every few hours, and
 * whenever a reminder is added or changed). That lets a hosted database such
 * as Neon go to sleep while nobody is using BeePack.
 */

const crypto = require('crypto');
const { store } = require('../database');
const { dispatchNotification } = require('./notifications');

const MAX_SLEEP_MS = Number(process.env.REMINDER_RECHECK_MS) || 6 * 3600 * 1000;
const RETRY_MS = 60 * 1000;

let timer = null;
let enabled = false;
let running = false;
let again = false;

/**
 * Fires every pending reminder that is due. Each reminder is claimed with a
 * single UPDATE (PENDING -> FIRED), so it fires once even if two servers run.
 * Returns the fired reminders; `nextDueAt` (ms, or null) is set on the result.
 */
async function checkPendingReminders() {
  const now = new Date();
  const pending = await store.reminders.find({ status: 'PENDING' });
  const fired = [];
  let nextDueAt = null;

  for (const reminder of pending) {
    const due = new Date(reminder.reminderTime);
    if (isNaN(due.getTime())) continue;
    if (due > now) {
      nextDueAt = nextDueAt === null ? due.getTime() : Math.min(nextDueAt, due.getTime());
      continue;
    }

    const [claimed] = await store.reminders.updateWhere({ id: reminder.id, status: 'PENDING' }, { status: 'FIRED', firedAt: now.toISOString() });
    if (!claimed) continue; // another server got it first
    fired.push(claimed);

    const item = claimed.itemId ? await store.items.findOne({ id: claimed.itemId, userId: claimed.userId }) : null;
    const itemName = item ? item.name : "Tracked Item";

    if (await store.users.get(claimed.userId)) {
      await store.activities.insert({
        activityId: `act_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        id: `act_${Date.now()}`,
        userId: claimed.userId,
        type: "REMINDER_FIRED",
        itemId: claimed.itemId || null,
        timestamp: now.toISOString(),
        details: claimed.message || `Reminder due for ${itemName}`
      });
    }

    await dispatchNotification({
      userId: claimed.userId,
      type: "REMINDER_FIRED",
      title: `Reminder: ${itemName}`,
      message: claimed.message || `Don't forget to pack your ${itemName}!`,
      data: {
        reminderId: claimed.reminderId || claimed.id,
        itemId: claimed.itemId
      }
    });
  }

  fired.nextDueAt = nextDueAt;
  return fired;
}

function sleepUntil(ms) {
  clearTimeout(timer);
  timer = setTimeout(tick, Math.max(1000, Math.min(ms, MAX_SLEEP_MS)));
  if (timer.unref) timer.unref();
}

async function tick() {
  if (!enabled) return;
  if (running) { again = true; return; }
  running = true;
  try {
    const result = await checkPendingReminders();
    sleepUntil(result.nextDueAt === null ? MAX_SLEEP_MS : result.nextDueAt - Date.now());
  } catch (err) {
    console.error("Error in reminder scheduler:", err.message);
    sleepUntil(RETRY_MS);
  } finally {
    running = false;
    if (again) { again = false; tick(); }
  }
}

// Call after a reminder is added, cancelled or fired from the app
function refreshScheduler() {
  if (enabled) tick();
}

function startScheduler() {
  enabled = true;
  tick();
}

function stopScheduler() {
  enabled = false;
  clearTimeout(timer);
  timer = null;
}

module.exports = {
  checkPendingReminders,
  refreshScheduler,
  startScheduler,
  stopScheduler
};
