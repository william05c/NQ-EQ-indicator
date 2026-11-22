'use strict';

// Shared HTTP GET with an automatic proxy fallback.
//
// WHY THIS EXISTS
// This machine reaches the internet through a local proxy on 127.0.0.1:12334.
// PowerShell's Invoke-WebRequest uses it automatically; Node's https.get and
// curl.exe do not, and connect directly. Direct egress is intermittent - it worked
// for most of one session and then stopped, which silently broke the probe script
// and would have silently broken the daily archiver, the one job that has to keep
// running for months.
//
// Strategy: try direct first (fast when it works), then tunnel through the proxy
// with HTTP CONNECT. Both paths return the same shape, so callers never care.
const http = require('http');
const https = require('https');
const tls = require('tls');

const DEFAULT_PROXY = { host: '127.0.0.1', port: 12334 };
const TIMEOUT = 30000;

function parseUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port ? +u.port : 443,
    path: u.pathname + (u.search || ''),
    secure: u.protocol !== 'http:',
  };
}

function splitResponse(raw) {
  const i = raw.indexOf('\r\n\r\n');
  if (i < 0) return { status: 0, body: raw };
  const head = raw.slice(0, i);
  let body = raw.slice(i + 4);
  const status = +(head.split('\r\n')[0].split(' ')[1] || 0);
  if (/transfer-encoding:\s*chunked/i.test(head)) body = dechunk(body);
  return { status, body };
}

function dechunk(s) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const nl = s.indexOf('\r\n', i);
    if (nl < 0) break;
    const size = parseInt(s.slice(i, nl), 16);
    if (!size || Number.isNaN(size)) break;
    out += s.slice(nl + 2, nl + 2 + size);
    i = nl + 2 + size + 2;
  }
  return out;
}

// proxy target is configurable so this survives the port changing
function proxyConfig() {
  const p = process.env.DSH_PROXY;
  if (p) {
    const [host, port] = p.replace(/^https?:\/\//, '').split(':');
    return { host, port: +port || 12334 };
  }
  return DEFAULT_PROXY;
}

function direct(url) {
  return new Promise((resolve) => {
    const t = parseUrl(url);
    const mod = t.secure ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: TIMEOUT }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
        r.resume();
        const next = new URL(r.headers.location, url).toString();
        resolve(direct(next));
        return;
      }
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => resolve({ status: r.statusCode, body: d, via: 'direct' }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '', error: 'timeout', via: 'direct' }); });
    req.on('error', (e) => resolve({ status: 0, body: '', error: e.message, via: 'direct' }));
  });
}

function viaProxy(url) {
  const t = parseUrl(url);
  const px = proxyConfig();
  return new Promise((resolve) => {
    const req = http.request({
      host: px.host, port: px.port, method: 'CONNECT',
      path: `${t.host}:${t.port}`, headers: { Host: `${t.host}:${t.port}` }, timeout: TIMEOUT,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { resolve({ status: 0, body: '', error: `proxy CONNECT ${res.statusCode}`, via: 'proxy' }); return; }
      const s = t.secure ? tls.connect({ socket, servername: t.host }) : socket;
      const onReady = () => s.write(`GET ${t.path} HTTP/1.1\r\nHost: ${t.host}\r\nUser-Agent: Mozilla/5.0\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
      if (t.secure) s.once('secureConnect', onReady); else onReady();
      let d = '';
      s.on('data', (c) => (d += c));
      s.on('end', () => { const r = splitResponse(d); resolve({ ...r, via: 'proxy' }); });
      s.on('error', (e) => resolve({ status: 0, body: '', error: `tls: ${e.message}`, via: 'proxy' }));
      s.setTimeout(TIMEOUT, () => { s.destroy(); resolve({ status: 0, body: '', error: 'proxy read timeout', via: 'proxy' }); });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '', error: 'proxy connect timeout', via: 'proxy' }); });
    req.on('error', (e) => resolve({ status: 0, body: '', error: e.message, via: 'proxy' }));
    req.end();
  });
}

// Direct first, proxy second. Never throws; always returns a result object.
//
// A 200 with an empty body is a FAILURE, not a success: an intercepting proxy can
// answer 200 and hand back nothing, and a caller that checks only status would
// archive zero bars while reporting health. Callers must be able to treat
// status===200 as "there is a body".
async function get(url) {
  const a = await direct(url);
  if (a.status === 200 && a.body) return a;
  const b = await viaProxy(url);
  if (b.status === 200 && b.body) return b;
  const emptyBut200 = a.status === 200 || b.status === 200;
  return {
    status: 0,
    body: '',
    error: emptyBut200 ? 'both paths returned 200 with an empty body' : (b.error || a.error || 'no response'),
    via: 'failed',
  };
}

async function getJson(url) {
  const r = await get(url);
  if (!r.body) return { ok: false, error: r.error, via: r.via };
  try { return { ok: true, json: JSON.parse(r.body), via: r.via }; }
  catch (e) { return { ok: false, error: `json: ${e.message}`, via: r.via }; }
}

module.exports = { get, getJson };
