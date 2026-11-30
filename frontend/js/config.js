/**
 * BeePack app settings.
 *
 * serverUrl: the BeePack server the phone app talks to, e.g.
 *   'https://beepack.onrender.com'. Once your server is online, put its
 *   address here and run `npx cap sync`, so every installed app uses it
 *   (sign-in, your data, the ESP32). Users can still change it in
 *   Settings > Device & server. Leave it empty to keep the app's on-device
 *   demo mode. Not used by the website (it talks to the server it came from).
 *
 * pushNotifications: phone notifications in the app. Turn on (true) after
 *   adding Firebase's android/app/google-services.json (see the README) and
 *   running `npx cap sync`. Without that file, Android can't register for
 *   notifications, so it stays off until then.
 */
window.BEEPACK_CONFIG = {
  serverUrl: '',
  pushNotifications: true
};
