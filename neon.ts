import { defineConfig } from "@neon/config/v1";

// BeePack on Neon: the Postgres database, the online server (a Neon Function
// next to the database) and a scheduled reminder check.
// Deploy: neon deploy --env .env.deploy   (that file holds the secrets below; never commit it)

export default defineConfig({
  auth: false,

  functions: {
    // The BeePack API (the same Express server as `npm start`), at
    // https://<branch id>-api.compute.<region>.aws.neon.tech
    api: {
      name: "BeePack API",
      source: "backend/function.mjs",
      env: {
        NODE_ENV: "production",
        // Email-only sign-in (no password: anyone could type anyone's email).
        // Off: users sign in with Google. Only for testing, set "true".
        ALLOW_DEMO_LOGIN: { value: process.env.ALLOW_DEMO_LOGIN ?? "false", required: true },
        // Firebase server key for phone notifications (base64 of the .json)
        FIREBASE_SERVICE_ACCOUNT: { value: process.env.FIREBASE_SERVICE_ACCOUNT, required: true },
        // Optional: Google sign-in and real email delivery
        GOOGLE_CLIENT_ID: { value: process.env.GOOGLE_CLIENT_ID, required: false },
        GOOGLE_IOS_CLIENT_ID: { value: process.env.GOOGLE_IOS_CLIENT_ID, required: false },
        SMTP_HOST: { value: process.env.SMTP_HOST, required: false },
        SMTP_PORT: { value: process.env.SMTP_PORT, required: false },
        SMTP_USER: { value: process.env.SMTP_USER, required: false },
        SMTP_PASS: { value: process.env.SMTP_PASS, required: false },
        SMTP_FROM: { value: process.env.SMTP_FROM, required: false },
      },
    },
  },

  triggers: {
    // Fire due reminders. Every 30 minutes: often enough, while letting the
    // database sleep in between (free plan compute hours). While the app is
    // in use, reminders also fire on time from the server's own timer.
    reminders: {
      type: "schedule",
      function: "api",
      cron: "*/30 * * * *",
      functionPath: "/api/internal/reminders",
    },
  },

  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
