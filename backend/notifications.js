/**
 * BeePack Notification Service
 * Records an alert for the user and delivers it by phone notification (push)
 * and email, following their notification settings. Alert types:
 * - MISSING_ITEM        a bag check on a bag day found items missing
 * - SECURITY_ALERT      the bag was opened while guard mode was on
 * - BAG_OPENED / BAG_CLOSED
 * - ITEM_REMOVED / ITEM_RETURNED
 * - REMINDER_FIRED
 */

const crypto = require('crypto');
const { store } = require('../database');
const push = require('./push_service');

const {
  sendBagOpenedEmail,
  sendBagClosedEmail,
  sendReminderEmail,
  sendMissingItemsEmail,
  sendSecurityAlertEmail
} = require('./email_service');

const DEFAULT_SETTINGS = {
  emailEnabled: true,
  pushEnabled: true,
  notifyOnMissing: true,
  notifyOnSecurityAlert: true,
  notifyOnBagEvents: true,
  notifyOnItemRemoved: true,
  notifyOnReminders: true
};

// In-memory subscribers for live SSE/WebSockets or test listeners
const notificationListeners = new Set();

function addNotificationListener(listener) {
  notificationListeners.add(listener);
  return () => notificationListeners.delete(listener);
}

function allowedByPreferences(type, settings) {
  if (type === 'BAG_OPENED' || type === 'BAG_CLOSED') return settings.notifyOnBagEvents !== false;
  if (type === 'ITEM_REMOVED' || type === 'ITEM_RETURNED') return settings.notifyOnItemRemoved !== false;
  if (type === 'REMINDER_CREATED' || type === 'REMINDER_FIRED') return settings.notifyOnReminders !== false;
  if (type === 'MISSING_ITEM') return settings.notifyOnMissing !== false;
  if (type === 'SECURITY_ALERT') return settings.notifyOnSecurityAlert !== false;
  return true;
}

function sendEmailFor(type, common, data, record, bag) {
  if (type === 'BAG_OPENED' || type === 'BAG_CLOSED') {
    const send = type === 'BAG_OPENED' ? sendBagOpenedEmail : sendBagClosedEmail;
    return send({
      ...common,
      bagName: (data && data.bagName) || bag.name,
      timestamp: record.timestamp,
      hardwareId: (data && data.hardwareId) || bag.hardwareId
    });
  }
  if (type === 'REMINDER_FIRED') {
    return sendReminderEmail({
      ...common,
      itemName: data.itemName || 'Essential Item',
      reminderMessage: record.message,
      dueTime: record.timestamp,
      bagName: bag.name
    });
  }
  if (type === 'MISSING_ITEM') {
    return sendMissingItemsEmail({ ...common, bagName: data.bagName || bag.name, missingItems: data.missingItems || [], timestamp: record.timestamp });
  }
  if (type === 'SECURITY_ALERT') {
    return sendSecurityAlertEmail({ ...common, bagName: data.bagName || bag.name, timestamp: record.timestamp });
  }
  return null;
}

/**
 * Record a notification for a user, and send it to their phones and email if
 * their settings allow. Returns the notification record, or null if the user
 * doesn't exist. Sending happens in the background (the request doesn't wait).
 */
async function dispatchNotification({ userId, type, title, message, data = {} }) {
  const user = await store.users.get(userId);
  if (!user) return null; // never fall back to another user or address

  const settings = { ...DEFAULT_SETTINGS, ...((await store.notificationSettings.findOne({ userId: user.id })) || {}) };
  const shouldDispatch = allowedByPreferences(type, settings);
  const recipientEmail = user.email || null;

  const notificationRecord = {
    id: `notif_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    userId: user.id,
    type,
    title: title || `BeePack Alert: ${type}`,
    message: message || `Notification for event: ${type}`,
    recipient: recipientEmail,
    data,
    status: shouldDispatch ? "delivered" : "suppressed_by_preference",
    timestamp: new Date().toISOString()
  };

  await store.notifications.insert(notificationRecord);

  if (shouldDispatch) {
    // Phone notification
    if (settings.pushEnabled !== false && push.isConfigured()) {
      push.sendPushToUser(user.id, {
        title: notificationRecord.title,
        body: notificationRecord.message,
        data: { type, notificationId: notificationRecord.id, bagId: data.bagId },
        urgent: type === 'SECURITY_ALERT'
      })
        .then((r) => (r.sent ? store.notifications.update(notificationRecord.id, { pushSent: r.sent }) : null))
        .catch((err) => console.error(`Failed to send ${type} push notification:`, err.message));
    }

    // Email
    if (settings.emailEnabled !== false && recipientEmail) {
      const bag = (data.bagId && await store.bags.findOne({ id: data.bagId, userId: user.id }))
        || (await store.bags.findOne({ userId: user.id }))
        || { name: 'My Bag', hardwareId: '' };
      const common = { userId: user.id, to: recipientEmail, timeZone: user.timeZone, userName: user.name || '' };
      if (type === 'REMINDER_FIRED' && data.itemId && !data.itemName) {
        const item = await store.items.findOne({ id: data.itemId, userId: user.id });
        data = { ...data, itemName: item ? item.name : undefined };
      }
      const sending = sendEmailFor(type, common, data, notificationRecord, bag);
      if (sending) {
        sending
          .then((emailRec) => store.notifications.update(notificationRecord.id, { emailSent: true, emailId: emailRec.id }))
          .catch((err) => console.error(`Failed to send ${type} email:`, err.message));
      }
    }
  }

  notificationListeners.forEach((listener) => {
    try {
      listener(notificationRecord);
    } catch (e) {
      console.error("Error in notification listener:", e);
    }
  });

  return notificationRecord;
}

module.exports = {
  dispatchNotification,
  addNotificationListener,
  DEFAULT_SETTINGS
};
