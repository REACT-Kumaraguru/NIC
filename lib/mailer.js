'use strict';
// Outgoing email over SMTP. Bulk sends are queued in the database and sent one at a time in the background,
// so a slow mail server never holds up the admin page and a restart resumes where it stopped.

const nodemailer = require('nodemailer');

const PAUSE_MS = 1500; // between messages, to stay inside mail providers' sending limits

function createMailer(db, env) {
  const host = env.SMTP_HOST;
  const port = Number(env.SMTP_PORT) || 465;
  const from = env.MAIL_FROM || env.SMTP_USER;
  const enabled = Boolean(host && env.SMTP_USER && env.SMTP_PASS && from);

  const transport = enabled ? nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 60000
  }) : null;

  const q = {
    next: db.prepare("SELECT * FROM email_messages WHERE status = 'pending' ORDER BY id LIMIT 1"),
    sent: db.prepare("UPDATE email_messages SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?"),
    failed: db.prepare("UPDATE email_messages SET status = 'failed', error = ? WHERE id = ?")
  };

  let running = false;

  function send({ to, cc, subject, body, replyTo }) {
    return transport.sendMail({
      from,
      to,
      cc: cc && cc.length ? cc : undefined,
      replyTo: replyTo || env.MAIL_REPLY_TO || undefined,
      subject,
      text: body
    });
  }

  async function work() {
    if (running || !enabled) return;
    running = true;
    try {
      let msg;
      while ((msg = q.next.get())) {
        try {
          await send({ to: msg.to_addr, cc: JSON.parse(msg.cc_addrs), subject: msg.subject, body: msg.body });
          q.sent.run(new Date().toISOString(), msg.id);
        } catch (err) {
          q.failed.run(String(err.message || err).slice(0, 300), msg.id);
          console.error(`Email to ${msg.to_addr} (${msg.ref}) failed: ${err.message}`);
        }
        await new Promise(r => setTimeout(r, PAUSE_MS));
      }
    } finally {
      running = false;
    }
  }

  return {
    enabled,
    from: enabled ? from : '',
    send,
    // Start (or continue) sending queued messages
    kick: () => { work().catch(err => console.error('Email queue stopped:', err)); }
  };
}

// Fill {placeholders} from an application; unknown ones are left as typed
function fillPlaceholders(template, values) {
  return template.replace(/\{([a-z_]+)\}/g, (m, key) => (Object.hasOwn(values, key) ? values[key] : m));
}

module.exports = { createMailer, fillPlaceholders };
