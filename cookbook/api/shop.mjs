/* The Cookbook's door. A buyer arrives from Stripe at /open?k=<ticket>, gets a cookie, and lands in the kitchen.
   This repository is public, so the paid files in ../private are encrypted. The ticket is the only thing that opens them,
   and it lives on the $33 payment link in Stripe (the redirect address and the invoice footer). Nothing here is secret.
   To retire a link: make a new ticket, put it in Stripe, set DOOR to its public key, and seal the files again. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'private');
const COOKIE = 'cookbook', YEAR = 60 * 60 * 24 * 365;
const FILES = {
  cookbook: ['cookbook.enc', 'application/pdf', 'The-WISH-WELL-Cookbook.pdf'],
  cards: ['cards.enc', 'application/pdf', 'WISH-WELL-Recipe-Cards.pdf'],
  dice: ['kitchen.enc', 'text/html; charset=utf-8', 'Dice-WISH-WELL-Cookbook.html'],
};
const DOOR = '71ccdad1325d412426650247fe1d62c2ae27d15259989faf2a1318fa0b77ae04';
const spki = raw => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), raw]), format: 'der', type: 'spki' });
/* The private key that belongs to this ticket, or null when it isn't the one DOOR was made from. */
const keyFor = t => {
  if (!/^[\w-]{43}$/.test(t || '')) return null;
  const seed = crypto.createHash('sha256').update('cookbook-door:' + t).digest();
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
  return crypto.timingSafeEqual(pub, Buffer.from(DOOR, 'hex')) ? key : null;
};
/* A sealed file is: one-time public key (32) | iv (12) | tag (16) | the file */
const open = (key, name) => {
  const b = fs.readFileSync(path.join(DIR, name)), once = b.subarray(0, 32);
  const shared = crypto.diffieHellman({ privateKey: key, publicKey: spki(once) });
  const k = Buffer.from(crypto.hkdfSync('sha256', shared, once, 'cookbook ' + name, 32));
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(32, 44)); d.setAuthTag(b.subarray(44, 60));
  return Buffer.concat([d.update(b.subarray(60)), d.final()]);
};
const cookie = req => { const m = /(?:^|;\s*)cookbook=([^;]+)/.exec(req.headers.cookie || ''); return m ? m[1] : ''; };

export default (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  const go = to => { res.statusCode = 303; res.setHeader('Location', to); res.end(); };
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.setHeader('Allow', 'GET, HEAD'); return res.end(); }
  const u = new URL(req.url, 'https://cookbook.lorraenmadre.com'), q = u.searchParams;
  const at = /^\/(open|kitchen|files)(?:\/([a-z]+))?\/?$/.exec(u.pathname); // the address as typed, when Vercel passes it on
  const p = at ? { open: 'open', kitchen: 'kitchen', files: 'file' }[at[1]] : q.get('p'), want = (at && at[2]) || q.get('f') || '';
  if (p === 'open') {
    const t = q.get('k') || '';
    if (!keyFor(t)) return go('/?door=link#get');
    res.setHeader('Set-Cookie', `${COOKIE}=${t}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Lax`);
    return go('/kitchen');
  }
  const t = cookie(req), key = keyFor(t);
  if (!key) return go('/?door=closed#get');
  try {
    if (p === 'kitchen') {
      const link = 'https://cookbook.lorraenmadre.com/open?k=' + t;
      const html = open(key, 'kitchen.enc').toString('utf8').replace('<script>/*MYLINK*/</script>', () => `<script>window.MY_LINK=${JSON.stringify(link)}</script>`);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(html);
    }
    const f = Object.prototype.hasOwnProperty.call(FILES, want) && FILES[want];
    if (p === 'file' && f) {
      const b = open(key, f[0]);
      res.setHeader('Content-Type', f[1]); res.setHeader('Content-Length', b.length);
      res.setHeader('Content-Disposition', `attachment; filename="${f[2]}"`);
      return res.end(req.method === 'HEAD' ? undefined : b);
    }
  } catch (e) { console.error('cookbook file', e.message); res.statusCode = 500; return res.end('Something burned in the kitchen. Please try again in a minute.'); }
  res.statusCode = 404; res.end('Not on the menu.');
};
