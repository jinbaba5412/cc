'use strict';

const express = require('express');
const fs      = require('fs');
const path    = require('path');
const multer  = require('multer');
const crypto  = require('crypto');

const app  = express();
const PORT = process.env.PORT || 3000;

const ROOT         = __dirname;
const DATA_DIR     = path.join(ROOT, 'criccast_data');
const UPLOAD_DIR   = path.join(ROOT, 'criccast_uploads');
const STATE_FILE   = path.join(DATA_DIR, 'score.json');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');

function loadRecords() {
  try { return JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8')); } catch { return []; }
}
function saveRecords(data) {
  fs.writeFileSync(RECORDS_FILE, JSON.stringify(data, null, 2));
}

[DATA_DIR, UPLOAD_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

const htaPath = path.join(DATA_DIR, '.htaccess');
if (!fs.existsSync(htaPath))
  fs.writeFileSync(htaPath, 'Deny from all\nOptions -Indexes\n');

const webRootScore = path.join(ROOT, 'score.json');
if (fs.existsSync(webRootScore)) {
  try {
    if (!fs.existsSync(STATE_FILE)) fs.copyFileSync(webRootScore, STATE_FILE);
    fs.unlinkSync(webRootScore);
    console.log('[CricCast] Moved web-root score.json to criccast_data/');
  } catch (e) {
    console.warn('[CricCast] Could not remove web-root score.json:', e.message);
  }
}

let _mem = { match: null, teams: [], ts: 0 };

function loadFromDisk() {
  try {
    const raw    = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      _mem = parsed;
      console.log('[CricCast] State loaded — match active:', !!(parsed.match && parsed.match.batTeamId), '| teams:', (parsed.teams || []).length);
    }
  } catch { console.log('[CricCast] No saved state — starting fresh.'); }
}

function saveToDisk(data) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(data), 'utf8'); }
  catch (e) { console.error('[CricCast] Disk write error:', e.message); }
}

loadFromDisk();

/* ── SSE client registry ──────────────────────────────────────────────── */

const _sseClients = new Set();

/* Last broadcast event — kept in memory so mobile scoreboards can poll it */
let _lastBroadcast = null;

/**
 * writeSSE — writes to a single SSE response.
 * Disables Nagle buffering once per connection (setNoDelay),
 * then calls res.flush() if compression middleware added it.
 */
function writeSSE(res, chunk) {
  try {
    /* Nagle off — only needed once but safe to call repeatedly */
    if (res.socket && !res.socket._noDelaySet) {
      res.socket.setNoDelay(true);
      res.socket._noDelaySet = true;
    }
    res.write(chunk);
    /* express-compression / zlib adds flush(); call it if present */
    if (typeof res.flush === 'function') res.flush();
  } catch {
    _sseClients.delete(res);
  }
}

/**
 * broadcast — push full state to every connected scoreboard.
 * Uses unnamed SSE event so EventSource.onmessage handles it.
 */
function broadcast(data) {
  if (_sseClients.size === 0) return;
  const msg = 'data: ' + JSON.stringify(data) + '\n\n';
  for (const res of _sseClients) writeSSE(res, msg);
}

/**
 * broadcastEvent — push a lightweight named event ("broadcast")
 * to every scoreboard.  Scoreboards' BroadcastEvents.js listens
 * with addEventListener('broadcast', ...) and fires the animation.
 * This is intentionally separate from the full state update so
 * animations fire immediately without waiting for JSON parsing.
 */
function broadcastEvent(payload) {
  if (_sseClients.size === 0) return;
  const msg = 'event: broadcast\ndata: ' + JSON.stringify(payload) + '\n\n';
  for (const res of _sseClients) writeSSE(res, msg);
}

/* ── Middleware ───────────────────────────────────────────────────────── */

function noCache(res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma',  'no-cache');
  res.set('Expires', '0');
}

app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin',  '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename:    (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, 'img_' + crypto.randomBytes(8).toString('hex') + ext);
  },
});
const upload  = multer({ storage, limits: { fileSize: 8 * 1024 * 1024 } });
const rawBody = express.raw({ type: '*/*', limit: '20mb' });

/* ── State POST handler (shared by /api/state and legacy routes) ────── */

function handleStatePost(req, res) {
  noCache(res);
  const bodyStr = Buffer.isBuffer(req.body)
    ? req.body.toString('utf8')
    : String(req.body || '');
  if (!bodyStr || bodyStr.trim().length < 2)
    return res.status(400).json({ error: 'empty body' });
  let parsed;
  try { parsed = JSON.parse(bodyStr); }
  catch (e) { return res.status(400).json({ error: 'invalid JSON: ' + e.message }); }

  parsed.ts = Math.floor(Date.now() / 1000);
  _mem = parsed;
  saveToDisk(_mem);
  broadcast(_mem);

  console.log('[CricCast] State updated | clients:', _sseClients.size, '| ts:', _mem.ts);
  res.json({ ok: true, clients: _sseClients.size, ts: _mem.ts });
}

/* ── Primary API ──────────────────────────────────────────────────────── */

app.get('/api/ping', (req, res) => {
  noCache(res);
  let canWrite = false;
  try { const t = path.join(DATA_DIR, '.wt'); fs.writeFileSync(t, '1'); fs.unlinkSync(t); canWrite = true; } catch {}
  res.json({
    ok: canWrite,
    node: process.version,
    match_active: !!(_mem.match && _mem.match.batTeamId),
    teams_count:  (_mem.teams || []).length,
    connected_scoreboards: _sseClients.size,
    ts: Math.floor(Date.now() / 1000),
    message: canWrite ? 'Node.js running. SSE stream active.' : 'WARNING: write test failed.',
  });
});

app.get('/api/state', (req, res) => {
  noCache(res);
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(_mem));
});

app.post('/api/state', rawBody, handleStatePost);

/* ── SSE stream ───────────────────────────────────────────────────────── */

app.get('/api/events', (req, res) => {
  noCache(res);
  res.set({
    'Content-Type':      'text/event-stream',
    'Connection':        'keep-alive',
    'X-Accel-Buffering': 'no',    /* tell nginx/caddy NOT to buffer SSE */
  });
  res.flushHeaders();

  /* Disable Nagle immediately so the first frame goes out fast */
  if (res.socket) {
    res.socket.setNoDelay(true);
    res.socket._noDelaySet = true;
  }

  /* Push current state immediately so the scoreboard renders on connect */
  res.write('data: ' + JSON.stringify(_mem) + '\n\n');
  if (typeof res.flush === 'function') res.flush();

  _sseClients.add(res);
  console.log('[CricCast] SSE connected — total:', _sseClients.size);

  /* Keepalive ping every 20 s (was 25 s) — keeps proxies/firewalls alive */
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
      if (typeof res.flush === 'function') res.flush();
    } catch { clearInterval(ping); }
  }, 20000);

  req.on('close', () => {
    clearInterval(ping);
    _sseClients.delete(res);
    console.log('[CricCast] SSE disconnected — remaining:', _sseClients.size);
  });
});

/* ── Broadcast event endpoint ─────────────────────────────────────────
   Controller posts here to push animation events to all scoreboards.
   Body: { type: "FOUR"|"SIX"|"WICKET"|"FIFTY"|"HUNDRED"|"FREEHIT"|"SUPERBALL",
            options?: { batterName, teamColor } }
   Server pushes a named SSE event "broadcast" — ultra-lightweight,
   scoreboards animate immediately without re-rendering the full state.
──────────────────────────────────────────────────────────────────────── */

app.post('/api/broadcast', rawBody, (req, res) => {
  noCache(res);
  const bodyStr = Buffer.isBuffer(req.body)
    ? req.body.toString('utf8')
    : String(req.body || '');
  if (!bodyStr || bodyStr.trim().length < 2)
    return res.status(400).json({ error: 'empty body' });
  let payload;
  try { payload = JSON.parse(bodyStr); }
  catch (e) { return res.status(400).json({ error: 'invalid JSON: ' + e.message }); }

  if (!payload.type)
    return res.status(400).json({ error: 'missing field: type' });

  broadcastEvent(payload);

  /* Save for poll-based fallback — mobile scoreboards that missed the SSE event
     can call GET /api/lastbroadcast every second to catch up */
  _lastBroadcast = { type: payload.type, options: payload.options || {}, ts: Date.now() };

  console.log('[CricCast] Broadcast event:', payload.type, '→', _sseClients.size, 'client(s)');
  res.json({ ok: true, clients: _sseClients.size });
});

/* ── Last broadcast poll endpoint ─────────────────────────────────────
   Mobile scoreboards poll this every ~1s as a fallback for missed SSE events.
   Returns { type, options, ts } or null.  ts is epoch ms — client tracks it
   and triggers animation only when ts changes.
──────────────────────────────────────────────────────────────────────── */
app.get('/api/lastbroadcast', (req, res) => {
  noCache(res);
  res.json(_lastBroadcast || {});
});

/* ── Match Records API ────────────────────────────────────────────────── */

app.get('/api/records', (req, res) => {
  noCache(res);
  res.json(loadRecords());
});

app.post('/api/records', (req, res) => {
  noCache(res);
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    try {
      const record  = JSON.parse(body);
      const records = loadRecords();
      record.id = Date.now().toString();
      records.unshift(record);
      saveRecords(records);
      res.json({ ok: true, id: record.id });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
});

app.delete('/api/records/:id', (req, res) => {
  noCache(res);
  const records = loadRecords().filter(r => r.id !== req.params.id);
  saveRecords(records);
  res.json({ ok: true });
});

/* ── Upload ───────────────────────────────────────────────────────────── */

app.post('/api/upload', (req, res) => {
  upload.single('photo')(req, res, (err) => {
    noCache(res);
    if (err)       return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'no file field named "photo"' });
    res.json({ ok: true, url: 'criccast_uploads/' + req.file.filename });
  });
});

/* ── Legacy compat routes (unchanged) ───────────────────────────────── */

app.get('/update.php', (req, res) => {
  noCache(res);
  if (req.query.action === 'ping') return res.json({
    ok: true, node: process.version,
    match_active: !!(_mem.match && _mem.match.batTeamId),
    teams_count:  (_mem.teams || []).length,
    connected_scoreboards: _sseClients.size,
    score_json_routed: !fs.existsSync(webRootScore),
    ts: Math.floor(Date.now() / 1000),
    message: 'OK (legacy compat — use /api/ping for new installs)',
  });
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(_mem));
});
app.post('/update.php', rawBody, handleStatePost);

app.get('/score.json', (req, res) => {
  noCache(res);
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(_mem));
});

app.get('/sync.php', (req, res) => {
  noCache(res);
  const a = req.query.action || 'state';
  if (a === 'ping')  return res.json({ ok: true, node: process.version });
  if (a === 'state') return res.json({ match: _mem.match || {}, teams: _mem.teams || [], ts: _mem.ts });
  res.status(400).json({ error: 'unknown action' });
});
app.post('/sync.php', (req, res) => {
  if ((req.query.action || '') === 'upload') {
    upload.single('photo')(req, res, (err) => {
      noCache(res);
      if (err)       return res.status(400).json({ error: err.message });
      if (!req.file) return res.status(400).json({ error: 'no file named "photo"' });
      res.json({ ok: true, url: 'criccast_uploads/' + req.file.filename });
    });
    return;
  }
  rawBody(req, res, () => handleStatePost(req, res));
});

/* ── Static files ─────────────────────────────────────────────────────── */

app.use('/criccast_uploads', express.static(UPLOAD_DIR, { maxAge: 0 }));
app.use('/vendor', express.static(path.join(ROOT, 'vendor'), { maxAge: '7d' }));
app.use(express.static(ROOT, { extensions: ['html'], index: 'index.html', maxAge: 0 }));
app.get('*', (req, res) => {
  const html = path.join(ROOT, req.path + '.html');
  if (fs.existsSync(html)) return res.sendFile(html);
  res.sendFile(path.join(ROOT, 'index.html'));
});

/* ── Start ────────────────────────────────────────────────────────────── */

app.listen(PORT, () => {
  console.log('[CricCast] v12 — Server running on port', PORT, '| Node', process.version);
  console.log('[CricCast] API: GET/POST /api/state | GET /api/events | POST /api/broadcast | GET /api/ping');
  console.log('[CricCast] Animations: POST /api/broadcast { type, options } → SSE "broadcast" event to all scoreboards');
});
