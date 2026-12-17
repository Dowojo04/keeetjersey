// Minimal SMTP client (no dependencies). Supports port 465 (TLS) and 587/25 (STARTTLS),
// AUTH LOGIN, plain-text UTF-8 messages. Works with Gmail (app password), Zoho, Brevo,
// Mailgun, Outlook/Office 365 and most hosting providers' SMTP servers.
'use strict';

const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

function lineReader(socket) {
  let buf = '';
  let lines = [];
  const pending = [];
  const waiters = [];
  let error = null;
  const onData = (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      lines.push(line);
      if (/^\d{3}(?: |$)/.test(line)) {
        const resp = lines;
        lines = [];
        const w = waiters.shift();
        if (w) w.resolve(resp); else pending.push(resp);
      }
    }
  };
  const onErr = (e) => {
    error = error || e;
    while (waiters.length) waiters.shift().reject(error);
  };
  const onClose = () => onErr(new Error('SMTP connection closed'));
  socket.on('data', onData);
  socket.on('error', onErr);
  socket.on('close', onClose);
  return {
    read() {
      if (pending.length) return Promise.resolve(pending.shift());
      if (error) return Promise.reject(error);
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
    detach() {
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('close', onClose);
    },
  };
}

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

async function sendMail(cfg, { to, subject, text, replyTo }) {
  const port = Number(cfg.port) || 587;
  const host = cfg.host;
  const recipients = [].concat(to).filter(Boolean);
  if (!recipients.length) throw new Error('No recipient');

  let socket = await new Promise((resolve, reject) => {
    const s = port === 465
      ? tls.connect({ host, port, servername: host }, () => resolve(s))
      : net.connect({ host, port }, () => resolve(s));
    s.once('error', reject);
    s.setTimeout(25000, () => s.destroy(new Error('SMTP server did not respond in time')));
  });
  let reader = lineReader(socket);
  const step = async (codes, line) => {
    if (line !== undefined) socket.write(line + '\r\n');
    const resp = await reader.read();
    const last = resp[resp.length - 1];
    if (!codes.includes(parseInt(last.slice(0, 3), 10))) throw new Error('SMTP: ' + last);
    return resp;
  };

  try {
    await step([220]);
    let ehlo = await step([250], 'EHLO keeetjersey');
    if (port !== 465 && ehlo.some((l) => /STARTTLS/i.test(l))) {
      await step([220], 'STARTTLS');
      reader.detach();
      socket = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket, servername: host }, () => resolve(t));
        t.once('error', reject);
      });
      reader = lineReader(socket);
      ehlo = await step([250], 'EHLO keeetjersey');
    }
    if (cfg.user) {
      await step([334], 'AUTH LOGIN');
      await step([334], b64(cfg.user));
      await step([235], b64(cfg.pass || ''));
    }
    await step([250], `MAIL FROM:<${clean(cfg.fromEmail)}>`);
    for (const r of recipients) await step([250, 251], `RCPT TO:<${clean(r)}>`);
    await step([354], 'DATA');
    const domain = (cfg.fromEmail.split('@')[1] || 'keeetjersey').trim();
    const headers = [
      `From: ${encodeHeader(clean(cfg.fromName || 'Keeetjersey'))} <${clean(cfg.fromEmail)}>`,
      `To: ${recipients.map(clean).join(', ')}`,
      `Subject: ${encodeHeader(clean(subject))}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${domain}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
    ];
    if (replyTo) headers.push(`Reply-To: ${clean(replyTo)}`);
    const body = b64(String(text).replace(/\r?\n/g, '\r\n')).replace(/.{1,76}/g, '$&\r\n');
    await step([250], headers.join('\r\n') + '\r\n\r\n' + body + '.');
    socket.write('QUIT\r\n');
    socket.end();
  } catch (e) {
    socket.destroy();
    throw e;
  }
}

module.exports = { sendMail };
