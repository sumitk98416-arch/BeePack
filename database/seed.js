/**
 * Demo data for development. A new development database starts with it; a new
 * production database starts empty (only the built-in lists).
 */

const DEFAULT_SEED_DATA = {
  users: [
    {
      id: "usr_demo_01",
      userId: "usr_demo_01",
      googleId: "google_10829482910481",
      name: "Alex Rivera",
      username: "alexrivera",
      email: "alex.rivera@example.com",
      avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
      profileImage: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
      useCase: "student",
      emailVerified: true,
      userType: "student",
      onboardingCompleted: true,
      onboardingStep: 6,
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  schedules: [
    {
      id: "sch_demo_01",
      userId: "usr_demo_01",
      day: ["mon", "tue", "wed", "thu", "fri"],
      activeDays: ["mon", "tue", "wed", "thu", "fri"],
      startTime: "08:30",
      endTime: "17:00",
      active: true,
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  bags: [
    {
      id: "bag_demo_01",
      userId: "usr_demo_01",
      name: "My College Bag",
      hardwareId: "ESP32-BAG-01",
      isDefault: true,
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  items: [
    {
      id: "item_01",
      itemId: "item_01",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      name: "Laptop",
      category: "Electronics",
      rfidUid: "E2801160",
      rfidPairedAt: new Date(Date.now() - 14 * 86400000).toISOString(), // demo tags, already paired
      type: "REGULAR",
      status: "IN_BAG",
      importance: "critical",
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: "item_02",
      itemId: "item_02",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      name: "Wallet",
      category: "Personal",
      rfidUid: "5D88C94B",
      rfidPairedAt: new Date(Date.now() - 14 * 86400000).toISOString(), // demo tags, already paired
      type: "REGULAR",
      status: "IN_BAG",
      importance: "critical",
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: "item_03",
      itemId: "item_03",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      name: "Keys",
      category: "Personal",
      rfidUid: "C390E41A",
      rfidPairedAt: new Date(Date.now() - 14 * 86400000).toISOString(), // demo tags, already paired
      type: "REGULAR",
      status: "IN_BAG",
      importance: "critical",
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: "item_04",
      itemId: "item_04",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      name: "Notebook",
      category: "Stationery",
      rfidUid: "A1B2C3D4",
      rfidPairedAt: new Date(Date.now() - 14 * 86400000).toISOString(), // demo tags, already paired
      type: "REGULAR",
      status: "IN_BAG",
      importance: "medium",
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: "item_05",
      itemId: "item_05",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      name: "Charger",
      category: "Electronics",
      rfidUid: "7F3E2A10",
      rfidPairedAt: new Date(Date.now() - 14 * 86400000).toISOString(), // demo tags, already paired
      type: "REGULAR",
      status: "IN_BAG",
      importance: "medium",
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  reminders: [
    {
      reminderId: "rem_demo_01",
      id: "rem_demo_01",
      userId: "usr_demo_01",
      itemId: "item_01",
      reminderTime: new Date(Date.now() + 3600000).toISOString(),
      status: "PENDING",
      message: "Remember to bring Laptop charger before evening lab!"
    }
  ],
  activities: [
    {
      activityId: "act_demo_01",
      id: "act_demo_01",
      userId: "usr_demo_01",
      type: "ITEM_ADDED",
      itemId: "item_01",
      timestamp: new Date(Date.now() - 3600000 * 5).toISOString(),
      details: "Added Laptop to bag inventory"
    },
    {
      activityId: "act_demo_02",
      id: "act_demo_02",
      userId: "usr_demo_01",
      type: "BAG_OPENED",
      itemId: null,
      timestamp: new Date(Date.now() - 3600000 * 3).toISOString(),
      details: "Main zipper opened"
    },
    {
      activityId: "act_demo_03",
      id: "act_demo_03",
      userId: "usr_demo_01",
      type: "BAG_CLOSED",
      itemId: null,
      timestamp: new Date(Date.now() - 3600000 * 2).toISOString(),
      details: "Bag secured and closed"
    }
  ],
  scans: [
    {
      id: "scan_01",
      userId: "usr_demo_01",
      bagId: "bag_demo_01",
      bagName: "My College Bag",
      timestamp: new Date(Date.now() - 3600000 * 2).toISOString(),
      source: "RC522 Proximity Reader",
      scannedUids: ["E2801160", "5D88C94B", "C390E41A", "7F3E2A10"],
      presentCount: 4,
      totalExpected: 5,
      isAllPresent: false,
      missingItems: [
        { id: "item_04", name: "Notebook", rfidUid: "A1B2C3D4", importance: "medium" }
      ],
      unknownUids: [],
      batteryLevel: 92
    }
  ],
  notifications: [
    {
      id: "notif_01",
      userId: "usr_demo_01",
      type: "missing_item_alert",
      recipient: "alex.rivera@example.com",
      subject: "BeePack Alert: 1 item missing before leaving",
      message: "Your bag appears to be missing: Notebook. Make sure you have it before leaving for college today.",
      missingItems: ["Notebook"],
      status: "delivered",
      timestamp: new Date(Date.now() - 3600000 * 2).toISOString()
    }
  ],
  notificationSettings: [
    {
      id: "nset_demo_01",
      userId: "usr_demo_01",
      emailEnabled: true,
      pushEnabled: true,
      notifyOnMissing: true,
      notifyOnBagEvents: true,
      notifyOnItemRemoved: true,
      notifyOnReminders: true,
      dailySummaryEnabled: true,
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  // Legacy backward compatibility for lists
  lists: [
    {
      id: "list-college",
      name: "College List",
      icon: "graduation-cap",
      description: "Daily college classes, lectures and labs",
      is_default: true,
      created_at: new Date(Date.now() - 7 * 86400000).toISOString()
    }
  ]
};

// Production starts with no demo users/bags; development keeps the demo seed.
function initialData() {
  if (process.env.NODE_ENV === 'production') {
    const empty = {};
    Object.keys(DEFAULT_SEED_DATA).forEach((key) => {
      empty[key] = key === 'lists' ? DEFAULT_SEED_DATA.lists : [];
    });
    return empty;
  }
  return DEFAULT_SEED_DATA;
}

module.exports = { DEFAULT_SEED_DATA, initialData };
