/**
 * Email tests: talks to a fake SMTP server that offers no encryption.
 * Checks the password is never sent unencrypted, headers can't be injected,
 * user text is escaped in the HTML, links use APP_URL and times use the
 * recipient's timezone.
 */
const net = require('net');

const PORT = 2527;
Object.assign(process.env, {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(PORT),
  SMTP_USER: 'beepack@example.com',
  SMTP_PASS: 'super-secret-app-password',
  APP_URL: 'https://app.beepack.example'
});
require('./test_helpers'); // throwaway database; must load before the email service
const { sendReminderEmail } = require('./email_service');

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`✓ PASSED: ${message}`);
}

const received = [];
const fakeSmtp = net.createServer((sock) => {
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', (chunk) => {
    const line = chunk.toString();
    received.push(line);
    if (/^(EHLO|HELO)/i.test(line)) sock.write('250-fake\r\n250 AUTH LOGIN PLAIN\r\n');
    else if (/^QUIT/i.test(line)) sock.end('221 bye\r\n');
    else sock.write('250 OK\r\n');
  });
});

fakeSmtp.listen(PORT, async () => {
  console.log('\n--- Email sending ---');
  const email = await sendReminderEmail({
    userId: 'usr_test',
    to: 'owner@example.com',
    userName: 'Owner <b>',
    itemName: 'Laptop\r\nBcc: victim@example.com',
    reminderMessage: 'note <i>',
    dueTime: '2026-11-30T06:58:00Z',
    bagName: 'Bag',
    timeZone: 'Asia/Kolkata'
  });
  const traffic = received.join('');

  assert(!traffic.includes('super-secret-app-password') && !traffic.includes(Buffer.from('super-secret-app-password').toString('base64')),
    'Password is never sent to a server without encryption');
  assert(/fallback/.test(email.deliveryMode), 'The email is kept in the outbox instead');
  assert(!/[\r\n]/.test(email.subject), 'A line break in an item name cannot add email headers');
  assert(email.html.includes('Owner &lt;b&gt;') && email.html.includes('note &lt;i&gt;'), 'Names and notes are escaped in the email HTML');
  assert(email.html.includes('https://app.beepack.example/#dashboard') && !email.html.includes('localhost:3000'), 'Links point to APP_URL');
  assert(email.html.includes('12:28 PM'), "Times are shown in the recipient's timezone (06:58 UTC = 12:28 PM in India)");

  console.log('\n🎉 ALL EMAIL TESTS PASSED!\n');
  fakeSmtp.close();
  process.exit(0);
});
