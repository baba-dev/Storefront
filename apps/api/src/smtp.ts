// Minimal authenticated SMTP client for Cloudflare Workers (implicit TLS only, e.g. mx.bababuilds.com:465).
// Deliberately dependency-free and import-free so it runs unchanged under `node --test`; the socket is injected.
// Outbound port 25 is blocked on Workers, and STARTTLS is not supported: use an implicit-TLS submission port.
export type SmtpConfig = { host: string; port: number; user: string; password: string; from: string };
export type SmtpMessage = { to: string; subject: string; text: string };
export type SmtpDuplex = { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array>; close?: () => unknown };
export type SmtpOpen = (host: string, port: number) => SmtpDuplex;
export class SmtpError extends Error {
  readonly stage: string;
  readonly reply: number | undefined;
  constructor(stage: string, reply?: number) { super('SMTP ' + stage + (reply ? ' ' + reply : '')); this.name = 'SmtpError'; this.stage = stage; this.reply = reply; }
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const SAFE_ADDRESS = /^[^\s<>()\[\]\\,;:"@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** Extract the bare address from `addr` or `Name <addr>`; throws on anything that could inject SMTP commands or headers. */
export function bareAddress(value: string): string {
  if (/[\x00-\x1f\x7f]/.test(value)) throw new SmtpError('address');
  const m = /<([^<>]+)>\s*$/.exec(value);
  const addr = (m ? m[1]! : value).trim();
  if (!SAFE_ADDRESS.test(addr)) throw new SmtpError('address');
  return addr;
}
const headerText = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
const b64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const wrap76 = (s: string) => s.replace(/(.{76})/g, '$1\r\n');
const encodeSubject = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64(enc.encode(s)) + '?=';
const displayFrom = (from: string) => { const t = headerText(from); return t.includes('<') ? t : '<' + t + '>'; };

/** Build an RFC 5322 message. Body is base64, so there is no dot-stuffing or line-length hazard. */
export function buildMessage(cfg: Pick<SmtpConfig, 'from'>, msg: SmtpMessage, date = new Date(), id = crypto.randomUUID()): string {
  const domain = bareAddress(cfg.from).split('@')[1]!;
  return [
    'From: ' + displayFrom(cfg.from),
    'To: <' + bareAddress(msg.to) + '>',
    'Subject: ' + encodeSubject(headerText(msg.subject)),
    'Date: ' + date.toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + id + '@' + domain + '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '', wrap76(b64(enc.encode(msg.text))), '',
  ].join('\r\n');
}

class Replies {
  private buf = '';
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  constructor(stream: ReadableStream<Uint8Array>) { this.reader = stream.getReader(); }
  /** Read one complete (possibly multi-line) reply and return its numeric code. */
  async read(stage: string): Promise<number> {
    for (;;) {
      const lines = this.buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i += 1) {
        const m = /^(\d{3})([ -])/.exec(lines[i]!);
        if (m && m[2] === ' ') { this.buf = lines.slice(i + 1).join('\r\n'); return Number(m[1]); }
      }
      const { value, done } = await this.reader.read();
      if (done) throw new SmtpError(stage);
      this.buf += dec.decode(value, { stream: true });
      if (this.buf.length > 65536) throw new SmtpError(stage);
    }
  }
}

/** Send one message. Rejects with SmtpError (never includes server text, addresses or credentials). */
export async function smtpSend(cfg: SmtpConfig, msg: SmtpMessage, open: SmtpOpen, timeoutMs = 10000): Promise<void> {
  const envelopeFrom = bareAddress(cfg.from), rcpt = bareAddress(msg.to);
  const data = buildMessage(cfg, msg);
  const socket = open(cfg.host, cfg.port);
  const writer = socket.writable.getWriter();
  const replies = new Replies(socket.readable);
  const send = (line: string) => writer.write(enc.encode(line + '\r\n'));
  const expect = async (stage: string, ...ok: number[]) => { const code = await replies.read(stage); if (!ok.includes(code)) throw new SmtpError(stage, code); };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SmtpError('timeout')), timeoutMs); });
  const run = async () => {
    await expect('greeting', 220);
    await send('EHLO storefront.invalid'); await expect('ehlo', 250);
    await send('AUTH PLAIN ' + b64(enc.encode('\0' + cfg.user + '\0' + cfg.password))); await expect('auth', 235);
    await send('MAIL FROM:<' + envelopeFrom + '>'); await expect('mail-from', 250);
    await send('RCPT TO:<' + rcpt + '>'); await expect('rcpt-to', 250, 251);
    await send('DATA'); await expect('data', 354);
    await writer.write(enc.encode(data + '.\r\n')); await expect('accepted', 250);
    await send('QUIT');
  };
  try { await Promise.race([run(), deadline]); }
  catch (e) { throw e instanceof SmtpError ? e : new SmtpError('io'); }
  finally { clearTimeout(timer); try { await socket.close?.(); } catch { /* already closed */ } }
}
