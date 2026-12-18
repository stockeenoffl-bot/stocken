/**
 * Zonal Edge - Alice Blue gateway (standalone, zero dependencies, Node >= 18)
 * Runs on your VPS. This is the ONLY place that talks to Alice Blue.
 *
 *   GET  ?action=status
 *   GET  ?action=quotes&symbols=NIFTY 50,BANKNIFTY
 *   GET  ?action=history&symbol=NIFTY 50&timeframe=15m&range=1W
 *   GET  ?action=search&q=RELI
 *   GET  ?action=stream&symbols=...        (Server-Sent Events: live quotes)
 *   POST action=generate-session|set-session|disconnect|diagnostics   (admin only)
 *
 * Session is stored on the VPS disk (DATA_DIR/session.json) - no Supabase needed
 * for it. Admin actions are verified against Supabase auth (JWT) + role.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import dns from 'node:dns'
import net from 'node:net'
import tls from 'node:tls'

// Alice Blue whitelists our IP. Always talk over IPv4 so the source IP Alice
// sees is predictable (147.93.19.24) - an IPv6 route would otherwise break auth.
dns.setDefaultResultOrder('ipv4first')
try { if (typeof net.setDefaultAutoSelectFamily === 'function') net.setDefaultAutoSelectFamily(false) } catch { /* older node */ }

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT || 8787)
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*'
const ALICE_BASE = 'https://a3.aliceblueonline.com'
const IST = 19800 // UTC+5:30 in seconds
const SESSION_OPEN = 9 * 3600 + 15 * 60 // 09:15 IST expressed from midnight

const env = (...names) => {
  for (const n of names) if (process.env[n]) return process.env[n]
  return ''
}

// ---------------------------------------------------------------------------
// Instruments. "EXCHANGE:SYMBOL:TOKEN" also works for anything else.
// ---------------------------------------------------------------------------
const idx = (symbol, name, exchange, token) => ({ symbol, name, exchange, token, kind: 'index' })
const eq = (symbol, name, token) => ({ symbol, name, exchange: 'NSE', token, kind: 'equity' })

const INSTRUMENTS = [
  idx('NIFTY 50', 'Nifty 50', 'NSE', '26000'),
  idx('BANKNIFTY', 'Nifty Bank', 'NSE', '26009'),
  idx('FINNIFTY', 'Nifty Financial Services', 'NSE', '26037'),
  idx('MIDCPNIFTY', 'Nifty Midcap Select', 'NSE', '26074'),
  idx('INDIA VIX', 'India VIX', 'NSE', '26017'),
  idx('SENSEX', 'S&P BSE Sensex', 'BSE', '1'),
  eq('RELIANCE', 'Reliance Industries', '2885'),
  eq('TCS', 'Tata Consultancy Services', '11536'),
  eq('HDFCBANK', 'HDFC Bank', '1333'),
  eq('INFY', 'Infosys', '1594'),
  eq('ICICIBANK', 'ICICI Bank', '4963'),
  eq('SBIN', 'State Bank of India', '3045'),
  eq('ITC', 'ITC', '1660'),
  eq('LT', 'Larsen & Toubro', '11483'),
  eq('AXISBANK', 'Axis Bank', '5900'),
  eq('KOTAKBANK', 'Kotak Mahindra Bank', '1922'),
  eq('BHARTIARTL', 'Bharti Airtel', '10604'),
  eq('HINDUNILVR', 'Hindustan Unilever', '1394'),
  eq('MARUTI', 'Maruti Suzuki', '10999'),
  eq('BAJFINANCE', 'Bajaj Finance', '317'),
  eq('TATAMOTORS', 'Tata Motors', '3456'),
  eq('SUNPHARMA', 'Sun Pharma', '3351'),
  eq('WIPRO', 'Wipro', '3787'),
  eq('ADANIENT', 'Adani Enterprises', '25'),
]

const ALIASES = {
  NIFTY: 'NIFTY 50', NIFTY50: 'NIFTY 50', NSEI: 'NIFTY 50',
  NIFTYBANK: 'BANKNIFTY', 'NIFTY BANK': 'BANKNIFTY', NSEBANK: 'BANKNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY', NIFTYFINSERVICE: 'FINNIFTY',
  VIX: 'INDIA VIX', INDIAVIX: 'INDIA VIX',
  BSESN: 'SENSEX', 'BSE SENSEX': 'SENSEX',
}

function resolveInstrument(raw) {
  if (!raw) return null
  const text = String(raw).trim()
  const parts = text.split(':')
  if (parts.length === 3 && /^\d+$/.test(parts[2])) {
    const exchange = parts[0].toUpperCase() === 'BSE' ? 'BSE' : 'NSE'
    const symbol = parts[1].toUpperCase()
    return { symbol: text, name: symbol, exchange, token: parts[2], kind: 'equity' }
  }
  let key = text.toUpperCase()
  key = ALIASES[key] || ALIASES[key.replace(/\s+/g, '')] || key
  return (
    INSTRUMENTS.find((i) => i.symbol === key) ||
    INSTRUMENTS.find((i) => i.symbol.replace(/\s+/g, '') === key.replace(/\s+/g, '')) ||
    null
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

function isMarketOpen() {
  const ist = new Date(Date.now() + IST * 1000)
  const dow = ist.getUTCDay()
  if (dow === 0 || dow === 6) return false
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  return mins >= 9 * 60 && mins <= 15 * 60 + 35
}

function parseTime(t) {
  if (typeof t === 'number' || /^\d+(\.\d+)?$/.test(String(t))) {
    const n = Number(t)
    return Math.floor(n > 1e11 ? n / 1000 : n)
  }
  const s = String(t).trim()
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s.replace(' ', 'T') : s.replace(' ', 'T') + '+05:30'
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000)
}

const MINUTES = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1H': 60, '4H': 240 }
const VALID_TF = ['1m', '5m', '15m', '30m', '1H', '4H', 'D', 'W', 'M']
const RANGE_DAYS = { '1D': 1, '1W': 7, '1M': 31, '3M': 92, '6M': 183, '1Y': 366, '2Y': 731, '5Y': 1827 }
const INTRADAY_MAX_DAYS = { '1m': 7, '5m': 45, '15m': 92, '30m': 150, '1H': 200, '4H': 366 }

function bucketStart(tf, t) {
  const ist = t + IST
  const dayStart = Math.floor(ist / 86400) * 86400
  const mins = MINUTES[tf]
  if (mins) {
    const off = ist - dayStart - SESSION_OPEN
    const b = Math.floor(off / (mins * 60)) * mins * 60
    return dayStart + SESSION_OPEN + b - IST
  }
  if (tf === 'W') {
    const dow = new Date(dayStart * 1000).getUTCDay()
    return dayStart - ((dow + 6) % 7) * 86400 - IST
  }
  if (tf === 'M') {
    const d = new Date(dayStart * 1000)
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - IST
  }
  return dayStart - IST
}

function aggregate(rows, tf) {
  const sorted = [...rows].sort((a, b) => a.time - b.time)
  const out = []
  for (const c of sorted) {
    if (!(c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0)) continue
    const key = tf === '1m' ? c.time : bucketStart(tf, c.time)
    const last = out[out.length - 1]
    if (last && last.time === key) {
      last.high = Math.max(last.high, c.high)
      last.low = Math.min(last.low, c.low)
      last.close = c.close
      last.volume += c.volume
    } else {
      out.push({ ...c, time: key })
    }
  }
  return out
}

// Cache + in-flight de-duplication
const cache = new Map()
const inflight = new Map()
function cached(key, ttlMs, fn) {
  const hit = cache.get(key)
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.data)
  const running = inflight.get(key)
  if (running) return running
  const p = fn().then((data) => {
    cache.set(key, { exp: Date.now() + ttlMs, data })
    if (cache.size > 500) {
      const first = cache.keys().next().value
      if (first) cache.delete(first)
    }
    return data
  }).finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/**
 * Like cached(), but if a refresh comes back empty (rate limit, timeout) it keeps
 * serving the last GOOD value instead of nothing. Real-but-slightly-old data is
 * always better than made-up data.
 */
const lastGood = new Map()
function cachedKeepGood(key, ttlMs, fn, isGood = (d) => Array.isArray(d) ? d.length > 0 : Boolean(d)) {
  return cached(key, ttlMs, async () => {
    const data = await fn()
    if (isGood(data)) {
      lastGood.set(key, data)
      if (lastGood.size > 200) lastGood.delete(lastGood.keys().next().value)
      return data
    }
    return lastGood.get(key) ?? data
  })
}

// ---------------------------------------------------------------------------
// Session (stored on the VPS disk)
// ---------------------------------------------------------------------------
let memSession = null
let sessionInvalid = false
let lastSessionError = ''
const SESSION_FILE = () => path.join(DATA_DIR, 'session.json')

function loadSession() {
  if (memSession) return memSession
  try {
    if (fs.existsSync(SESSION_FILE())) {
      const row = JSON.parse(fs.readFileSync(SESSION_FILE(), 'utf8'))
      if (row && row.userSession) memSession = row
    }
  } catch { /* ignore */ }
  if (!memSession) {
    const manual = env('ALICE_BLUE_USER_SESSION')
    if (manual) memSession = { userId: env('ALICE_BLUE_USER_ID') || 'USER', userSession: manual, createdAt: Date.now() }
  }
  return memSession
}

function saveSession(s) {
  memSession = s
  sessionInvalid = false
  authBlocked = false
  authFormatKnown = false
  lastSessionError = ''
  cache.clear()
  // New daily session: reconnect the live feed with it.
  if (typeof closeFeed === 'function') { closeFeed(); feed.retryAt = 0; feed.attempts = 0 }
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(SESSION_FILE(), JSON.stringify(s, null, 2), { mode: 0o600 })
}

function clearSession() {
  memSession = null
  sessionInvalid = false
  authBlocked = false
  authFormatKnown = false
  lastSessionError = ''
  cache.clear()
  if (typeof closeFeed === 'function') closeFeed('disconnected by admin')
  try { fs.rmSync(SESSION_FILE(), { force: true }) } catch { /* ignore */ }
}

function sessionUsable(s) {
  return Boolean(s) && !sessionInvalid && Date.now() - s.createdAt < 26 * 3600 * 1000
}

// ---------------------------------------------------------------------------
// Alice Blue
// ---------------------------------------------------------------------------
// How the bearer token is formatted. Format 1 ("Bearer <userSession>") is the
// official and only supported format for modern Alice Blue API v2.
let authFormat = 1 // 1: "token", 0: "userId token", 2: "userId:token"
let authFormatKnown = true
function authHeader(s) {
  if (authFormat === 1) return `Bearer ${s.userSession}`
  if (authFormat === 2) return `Bearer ${s.userId}:${s.userSession}`
  return `Bearer ${s.userId} ${s.userSession}`
}

// True when Alice is rejecting because of the DAILY session (needs re-login).
// A bare 401/403 usually means the VPS IP is not whitelisted yet - that is NOT
// a session problem and must not require another login.
let authBlocked = false // IP whitelist / permission problem

// ---------------------------------------------------------------------------
// Rate limiter: Alice Blue allows max 1 request per second per IP, across ALL
// endpoints. Every outgoing Alice call waits for a slot here. Going over the
// limit makes Alice answer "Too Many Requests", which used to freeze the live
// price and break charts. 'high' priority (live quotes) always goes first.
// ---------------------------------------------------------------------------
const ALICE_MIN_GAP_MS = Number(process.env.ALICE_MIN_GAP_MS || 1100)
const aliceQueue = { high: [], normal: [] }
let alicePumping = false
let lastAliceCallAt = 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function aliceSlot(priority = 'normal') {
  return new Promise((resolve) => {
    aliceQueue[priority === 'high' ? 'high' : 'normal'].push(resolve)
    void pumpAliceQueue()
  })
}

async function pumpAliceQueue() {
  if (alicePumping) return
  alicePumping = true
  try {
    while (aliceQueue.high.length || aliceQueue.normal.length) {
      const wait = lastAliceCallAt + ALICE_MIN_GAP_MS - Date.now()
      if (wait > 0) await sleep(wait)
      const next = aliceQueue.high.shift() || aliceQueue.normal.shift()
      lastAliceCallAt = Date.now()
      next()
    }
  } finally {
    alicePumping = false
  }
}

/** Rate-limited fetch to Alice Blue. Retries once (in a fresh slot) on HTTP 429. */
async function aliceFetch(url, init, priority = 'normal') {
  for (let attempt = 0; ; attempt++) {
    await aliceSlot(priority)
    const r = await fetch(url, init)
    if (r.status !== 429 || attempt >= 1) return r
    console.warn('[alice] 429 Too Many Requests - retrying in next slot', url.replace(ALICE_BASE, ''))
  }
}

async function alice(route, body, s, priority = 'normal') {
  const formats = authFormatKnown ? [authFormat] : [1, 0, 2]
  let last = null
  let sawSessionError = false
  let sawAuthRejection = false

  for (const f of formats) {
    const r = await aliceFetch(ALICE_BASE + route, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: f === 1 ? `Bearer ${s.userSession}` : f === 2 ? `Bearer ${s.userId}:${s.userSession}` : `Bearer ${s.userId} ${s.userSession}`,
      },
      body: JSON.stringify(body),
    }, priority)
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* html / empty */ }
    const emsg = String(json?.emsg || json?.message || json?.reason || '')
    last = { status: r.status, ok: r.ok, json, text }

    if (r.ok && r.status < 400) {
      authFormat = f
      authFormatKnown = true
      authBlocked = false
      sessionInvalid = false
      lastSessionError = ''
      return last
    }

    // Classify the failure but keep trying the other auth formats
    if (/session|expired|invalid.*token|token.*invalid|not.*logged|login/i.test(emsg)) {
      sawSessionError = true
    } else if (r.status === 401 || r.status === 403) {
      sawAuthRejection = true
    } else {
      // 5xx / other - no point trying more formats
      lastSessionError = emsg || `HTTP ${r.status}`
      return last
    }
  }

  // Every auth format failed -> decide WHY (login needed vs IP blocked)
  if (sawSessionError) {
    sessionInvalid = true
    lastSessionError = String(last?.json?.emsg || last?.json?.message || 'Alice Blue says the daily session is invalid/expired')
  } else if (sawAuthRejection) {
    authBlocked = true
    lastSessionError = `Alice Blue rejected every auth format (HTTP ${last?.status || 401}). Most likely the VPS IP is not whitelisted in Alice Blue > My Apps. The session itself is still valid - fix the IP and data resumes without re-login.`
  }
  return last || { status: 0, ok: false, json: null, text: '' }
}

function extractRows(json) {
  const arr = Array.isArray(json?.result) ? json.result : Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : []
  const out = []
  for (const r of arr) {
    const time = parseTime(r.time ?? r.t ?? r.datetime ?? r.date)
    const c = {
      time,
      open: num(r.open ?? r.o),
      high: num(r.high ?? r.h),
      low: num(r.low ?? r.l),
      close: num(r.close ?? r.c),
      volume: num(r.volume ?? r.v),
    }
    if (time > 0 && c.close > 0) out.push(c)
  }
  return out
}

// Alice Blue accepts `from`/`to` in ms or seconds depending on the exchange.
// Detecting this ONCE globally meant that after NSE confirmed "ms", every BSE
// (SENSEX) request was also sent in ms - BSE read those as seconds, returned the
// whole archive, and the chart drew "everything at once". Track per exchange.
const unitByExchange = new Map()

/** Reject broken payloads (all bars on one timestamp / span far beyond the window). */
function looksSane(rows, fromSec, toSec) {
  if (!rows.length) return false
  const times = rows.map((r) => r.time)
  const min = Math.min(...times)
  const max = Math.max(...times)
  if (max <= min) return false
  const windowSec = Math.max(3600, toSec - fromSec)
  return max - min <= windowSec * 3 && min >= fromSec - windowSec * 3
}

async function aliceHistoryChunk(inst, resolution, fromSec, toSec, s) {
  const exchange = inst.kind === 'index' ? `${inst.exchange}::index` : inst.exchange
  const known = unitByExchange.get(inst.exchange)
  const units = known ? [known] : ['ms', 's']
  for (const unit of units) {
    const mul = unit === 'ms' ? 1000 : 1
    const res = await alice(
      '/open-api/od/ChartAPIService/api/chart/history',
      { token: inst.token, resolution, from: String(fromSec * mul), to: String(toSec * mul), exchange },
      s
    )
    const rows = extractRows(res.json)
    if (rows.length && looksSane(rows, fromSec, toSec)) {
      unitByExchange.set(inst.exchange, unit)
      return rows
    }
    if (sessionInvalid) break
  }
  return []
}

async function aliceHistory(inst, tf, range) {
  const s = loadSession()
  if (!sessionUsable(s)) return null

  const intraday = Boolean(MINUTES[tf])
  let days = RANGE_DAYS[range] || 7
  let clamped = false
  if (intraday && days > INTRADAY_MAX_DAYS[tf]) {
    days = INTRADAY_MAX_DAYS[tf]
    clamped = true
  }
  const now = Math.floor(Date.now() / 1000)
  const fetchDays = range === '1D' ? 6 : days // 1D = the latest session (handles weekends)
  const from = now - fetchDays * 86400
  const chunkDays = intraday ? 20 : 700
  const resolution = intraday ? '1' : 'D'

  // The raw Alice rows are shared by every timeframe (1m/5m/15m... are all built
  // from 1-minute bars), so 5 users on 5 timeframes cost ONE Alice request, not 5.
  const open = isMarketOpen()
  // Older bars barely change; the newest ones come from the live 1m store.
  const rawTtl = intraday ? (open ? (inst.kind === 'index' ? 60000 : 15000) : 300000) : open ? 60000 : 3600000
  const rows = await cachedKeepGood(`raw:${inst.exchange}:${inst.token}:${resolution}:${fetchDays}`, rawTtl, async () => {
    const chunks = []
    for (let end = now; end > from; end -= chunkDays * 86400) chunks.push([Math.max(from, end - chunkDays * 86400), end])
    const out = []
    // Sequential on purpose: every chunk takes a rate-limit slot anyway.
    for (const [a, b] of chunks) {
      out.push(...(await aliceHistoryChunk(inst, resolution, a, b, s)))
      if (sessionInvalid) return []
    }
    return out
  })
  if (!rows || !rows.length) return null

  let merged = rows
  if (intraday && inst.kind === 'index') {
    wantLive(inst)
    const live = liveBarsFor(inst)
    if (live.length) {
      const cut = live[0].time
      merged = rows.filter((r) => r.time < cut).concat(live)
    }
  }
  // Minutes Alice's history API has not published yet (including the one
  // forming right now) come from live WebSocket ticks.
  if (intraday && merged.length) {
    const extra = tickBarsAfter(inst, merged[merged.length - 1].time)
    if (extra.length) merged = merged.concat(extra)
  }

  let candles = aggregate(merged, tf)
  if (range === '1D' && intraday && candles.length) {
    const lastDay = Math.floor((candles[candles.length - 1].time + IST) / 86400)
    candles = candles.filter((c) => Math.floor((c.time + IST) / 86400) === lastDay)
  }
  return { candles, clamped }
}

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Centralized, Rate-Limited Live Quotes Engine (Alice Blue)
// ---------------------------------------------------------------------------
const quoteStore = new Map()
let lastQuoteFetchTime = 0 // last SUCCESSFUL fetch
let lastQuoteAttemptTime = 0 // last attempt (success or not) - for pacing
let inFlightQuotePromise = null
// A quote older than this while the market is open is flagged stale, so the
// website never paints an old price onto the live candle.
const QUOTE_STALE_MS = 10000

async function fetchAllAliceQuotes() {
  const s = loadSession()
  if (!sessionUsable(s)) return

  // Alice Blue enforces max 1 request/second per IP.
  // We bundle ALL instruments into a single multi/ohlc request.
  const unique = []
  const seen = new Set()
  for (const item of INSTRUMENTS) {
    const key = `${item.exchange}:${item.token}`
    if (!seen.has(key)) {
      seen.add(key)
      unique.push(item)
    }
  }

  try {
    const res = await alice(
      '/open-api/od/ChartAPIService/chart/get/multi/ohlc',
      unique.map((i) => ({ exchange: i.exchange, token: i.token })),
      s,
      'high'
    )
    const rows = Array.isArray(res.json?.result) ? res.json.result : []
    if (!res.ok || !rows.length) {
      console.warn('[quotes] Alice returned no quotes:', res.status, lastSessionError || '')
      return
    }
    let updated = 0
    for (const r of rows) {
      const token = String(r.tk ?? r.token ?? '')
      const exch = String(r.e ?? r.exchange ?? '').toUpperCase()
      const inst =
        unique.find((i) => i.token === token && (!exch || i.exchange === exch)) ||
        unique.find((i) => i.token === token)
      if (!inst) continue
      const ltp = num(r.ltp ?? r.lp)
      if (!ltp) continue
      const openPrice = num(r.open ?? r.o)
      // When previous close is missing or equal to ltp, calculate change relative to today's open price
      let prevClose = num(r.pc ?? r.prevClose ?? r.pdc)
      if (!prevClose || prevClose === ltp) {
        prevClose = openPrice || ltp
      }
      const change = +(ltp - prevClose).toFixed(2)
      const q = {
        symbol: inst.symbol,
        name: inst.name,
        exchange: inst.exchange,
        kind: inst.kind,
        ltp,
        change,
        changePercent: prevClose ? +((change / prevClose) * 100).toFixed(2) : 0,
        open: openPrice || ltp,
        high: num(r.high ?? r.h) || ltp,
        low: num(r.low ?? r.l) || ltp,
        prevClose,
        volume: num(r.volume ?? r.v),
        ts: Date.now(),
        source: 'aliceblue',
      }
      quoteStore.set(inst.symbol, q)
      updated++
      // Also cache aliases (e.g. NIFTY -> NIFTY 50)
      for (const [alias, canonical] of Object.entries(ALIASES)) {
        if (canonical === inst.symbol) quoteStore.set(alias, { ...q, symbol: alias })
      }
    }
    if (updated) lastQuoteFetchTime = Date.now()
  } catch (err) {
    console.error('[quotes-fetch-error]', err?.message || err)
  }
}

// ---------------------------------------------------------------------------
// Live index prices from real 1-minute candles
// ---------------------------------------------------------------------------
// Alice Blue's multi/ohlc endpoint returns a DELAYED snapshot for indices (on
// 18 Dec 2026 it kept saying NIFTY 25,660 with a day high of 25,679 while NIFTY
// traded at 25,770). Painting that onto the chart made the last candle jump
// up and down. For indices we therefore take the price from the newest real
// 1-minute candle and the previous close from daily candles, so the price and
// the chart always agree. (True tick-by-tick needs Alice's WebSocket feed.)
const LIVE_REFRESH_OPEN_MS = 10000
const LIVE_REFRESH_CLOSED_MS = 300000
const LIVE_WANTED_FOR_MS = 60000 // keep refreshing an index for 60s after a request
const LIVE_STALE_AFTER_SEC = 180 // newest finished 1m bar older than this = stale
const liveStore = new Map() // symbol -> { bars, fetchedAt }
const liveWanted = new Map() // symbol -> last requested (ms)
const liveInflight = new Map() // symbol -> Promise
const prevCloseStore = new Map() // symbol -> { close, day, fetchedAt }

const istDay = (sec) => Math.floor((sec + IST) / 86400)

function wantLive(inst) {
  if (inst && inst.kind === 'index') liveWanted.set(inst.symbol, Date.now())
}

function refreshLiveIndex(inst) {
  const running = liveInflight.get(inst.symbol)
  if (running) return running
  const p = (async () => {
    const s = loadSession()
    if (!sessionUsable(s)) return
    const now = Math.floor(Date.now() / 1000)
    // Today's session while open; otherwise the last few days (covers weekends).
    const todayOpen = istDay(now) * 86400 - IST + SESSION_OPEN
    const from = isMarketOpen() ? todayOpen - 60 : now - 4 * 86400
    const rows = await aliceHistoryChunk(inst, '1', from, now, s)
    if (rows.length) {
      rows.sort((a, b) => a.time - b.time)
      const lastDay = istDay(rows[rows.length - 1].time)
      liveStore.set(inst.symbol, { bars: rows.filter((r) => istDay(r.time) === lastDay), fetchedAt: Date.now() })
    }
    // Previous close from daily candles: once an hour is plenty.
    const pc = prevCloseStore.get(inst.symbol)
    if (!pc || Date.now() - pc.fetchedAt > 3600000 || pc.day !== istDay(now)) {
      const days = await aliceHistoryChunk(inst, 'D', now - 15 * 86400, now, s)
      const prior = days.filter((d) => istDay(d.time) < istDay(now)).sort((a, b) => a.time - b.time)
      if (prior.length) prevCloseStore.set(inst.symbol, { close: prior[prior.length - 1].close, day: istDay(now), fetchedAt: Date.now() })
    }
  })()
    .catch((err) => console.error('[live-index]', inst.symbol, err?.message || err))
    .finally(() => liveInflight.delete(inst.symbol))
  liveInflight.set(inst.symbol, p)
  return p
}

/** Kick off refreshes for indices someone asked about recently. Never blocks. */
function pumpLiveIndexes() {
  // With the WebSocket feed healthy, candles only need an occasional top-up.
  const every = !isMarketOpen() ? LIVE_REFRESH_CLOSED_MS : feedHealthy() ? 30000 : LIVE_REFRESH_OPEN_MS
  for (const [symbol, at] of liveWanted) {
    if (Date.now() - at > LIVE_WANTED_FOR_MS) { liveWanted.delete(symbol); continue }
    const inst = resolveInstrument(symbol)
    const live = liveStore.get(symbol)
    if (inst && (!live || Date.now() - live.fetchedAt >= every)) void refreshLiveIndex(inst)
  }
}
setInterval(pumpLiveIndexes, 1000)

/** Index quote built from real 1-minute candles, or null if we have none yet. */
function liveIndexQuote(inst, base) {
  const live = liveStore.get(inst.symbol)
  if (!live || !live.bars.length) return null
  const bars = live.bars
  const last = bars[bars.length - 1]
  const ltp = last.close
  const prevClose = prevCloseStore.get(inst.symbol)?.close || base?.prevClose || bars[0].open
  const change = +(ltp - prevClose).toFixed(2)
  const nowSec = Math.floor(Date.now() / 1000)
  return {
    symbol: inst.symbol,
    name: inst.name,
    exchange: inst.exchange,
    kind: inst.kind,
    ltp,
    change,
    changePercent: prevClose ? +((change / prevClose) * 100).toFixed(2) : 0,
    open: bars[0].open,
    high: Math.max(...bars.map((b) => b.high)),
    low: Math.min(...bars.map((b) => b.low)),
    prevClose,
    volume: base?.volume || 0,
    ts: live.fetchedAt,
    barTime: last.time, // start of the 1-minute candle this price is from
    priceFrom: '1m-candle',
    source: 'aliceblue',
    stale: isMarketOpen() && nowSec - (last.time + 60) > LIVE_STALE_AFTER_SEC,
  }
}

/** Newest 1-minute bars for an index (for merging into chart history). */
function liveBarsFor(inst) {
  return liveStore.get(inst.symbol)?.bars || []
}

// ---------------------------------------------------------------------------
// Alice Blue live WebSocket feed (tick-by-tick prices)
// ---------------------------------------------------------------------------
// Protocol (Alice Blue API docs > Websocket):
//   1. POST /open-api/od/v1/profile/invalidateWsSess  {source:'API', userId}
//   2. POST /open-api/od/v1/profile/createWsSess      {source:'API', userId}
//   3. connect wss://ws1.aliceblueonline.com/NorenWS/ (trailing slash matters: without it nginx 301-redirects and the socket drops with 1006) and send
//      {susertoken: sha256(sha256(session)), t:'c', actid: userId+'_API', uid: userId+'_API', source:'API'}
//      -> {"t":"cf","k":"OK"} (or "failed")
//   4. subscribe {"k":"NSE|26000#BSE|1","t":"t"} -> "tk" acknowledgement, then
//      "tf" ticks that carry ONLY the fields that changed (merge them).
//   5. heartbeat {"k":"","t":"h"} every 50s (no reply).
// Tick fields are strings: lp = last price, c = previous close, o/h/l, v = volume,
// pc = % change, ft = feed time (unix seconds).
const ALICE_WS_URL = process.env.ALICE_WS_URL || 'wss://ws1.aliceblueonline.com/NorenWS/'
const FEED_SILENCE_MS = 30000 // market open + no message this long = reconnect
const FEED_HEALTHY_MS = 20000 // a message within this window = feed is healthy

/**
 * Minimal WebSocket client (text frames, ping/pong, close) for Node versions
 * without a built-in WebSocket (Node 20 on the VPS). Same surface as the
 * browser API: onopen / onmessage({data}) / onerror / onclose, send(), close().
 */
class MiniWebSocket {
  constructor(url) {
    const u = new URL(url)
    const secure = u.protocol === 'wss:'
    const port = Number(u.port) || (secure ? 443 : 80)
    const key = crypto.randomBytes(16).toString('base64')
    this.readyState = 0
    this._closed = false
    const onConnect = () => {
      const p = (u.pathname || '/') + (u.search || '')
      this.sock.write(
        'GET ' + p + ' HTTP/1.1\r\nHost: ' + u.host + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n'
      )
    }
    this.sock = secure
      ? tls.connect({ host: u.hostname, port, servername: u.hostname }, onConnect)
      : net.connect({ host: u.hostname, port }, onConnect)
    let buf = Buffer.alloc(0)
    let frags = []
    this.sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (this.readyState === 0) {
        const end = buf.indexOf('\r\n\r\n')
        if (end < 0) return
        const status = buf.subarray(0, end).toString().split('\r\n')[0]
        if (!/^HTTP\/1\.[01] 101/.test(status)) return this._fail(new Error('WebSocket handshake failed: ' + status))
        buf = buf.subarray(end + 4)
        this.readyState = 1
        this.onopen?.()
      }
      for (;;) {
        if (buf.length < 2) return
        const fin = (buf[0] & 0x80) !== 0
        const op = buf[0] & 0x0f
        let len = buf[1] & 0x7f
        let off = 2
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4 }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10 }
        const masked = (buf[1] & 0x80) !== 0
        let mask = null
        if (masked) { if (buf.length < off + 4) return; mask = buf.subarray(off, off + 4); off += 4 }
        if (buf.length < off + len) return
        const payload = Buffer.from(buf.subarray(off, off + len))
        buf = buf.subarray(off + len)
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
        if (op === 0x8) { this._emitClose(payload.length >= 2 ? payload.readUInt16BE(0) : 1005); return }
        if (op === 0x9) { this._frame(0xa, payload); continue }
        if (op === 0xa) continue
        frags.push(payload)
        if (fin) {
          const data = Buffer.concat(frags).toString('utf8')
          frags = []
          this.onmessage?.({ data })
        }
      }
    })
    this.sock.on('error', (e) => this._fail(e))
    this.sock.on('close', () => this._emitClose(1006))
  }
  _frame(op, payload) {
    if (this.readyState !== 1) return
    const len = payload.length
    let head
    if (len < 126) head = Buffer.from([0x80 | op, 0x80 | len])
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2) }
    else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2) }
    const mask = crypto.randomBytes(4)
    const body = Buffer.from(payload)
    for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3]
    this.sock.write(Buffer.concat([head, mask, body]))
  }
  send(text) { this._frame(0x1, Buffer.from(String(text), 'utf8')) }
  close() {
    try { this._frame(0x8, Buffer.alloc(0)) } catch { /* ignore */ }
    this._emitClose(1000)
  }
  _fail(err) {
    if (this._closed) return
    this.onerror?.(err)
    this._emitClose(1006)
  }
  _emitClose(code) {
    if (this._closed) return
    this._closed = true
    this.readyState = 3
    try { this.sock.destroy() } catch { /* ignore */ }
    this.onclose?.({ code })
  }
}

const NativeWebSocket = typeof globalThis.WebSocket === 'function' && !process.env.ALICE_WS_FORCE_MINI ? globalThis.WebSocket : null

const feed = {
  ws: null,
  state: 'idle', // idle | connecting | open | ready | failed
  connecting: false,
  lastMessageAt: 0,
  readyAt: 0,
  retryAt: 0,
  attempts: 0,
  ticksReceived: 0,
  lastError: '',
  heartbeat: null,
}
const tickStore = new Map() // "EXCH|TOKEN" -> merged tick fields + receivedAt
const tickBars = new Map() // symbol -> 1-minute bars built from ticks (today)

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex')
const feedKey = (inst) => inst.exchange + '|' + inst.token

function feedHealthy() {
  return feed.state === 'ready' && Date.now() - feed.lastMessageAt < FEED_HEALTHY_MS
}

function closeFeed(reason) {
  if (feed.heartbeat) { clearInterval(feed.heartbeat); feed.heartbeat = null }
  const ws = feed.ws
  feed.ws = null
  feed.state = 'idle'
  if (reason) feed.lastError = reason
  if (ws) { try { ws.close() } catch { /* ignore */ } }
}

function scheduleFeedRetry(msg) {
  feed.attempts += 1
  const delay = Math.min(60000, 2000 * 2 ** Math.min(feed.attempts - 1, 5))
  feed.retryAt = Date.now() + delay
  feed.lastError = msg
  console.warn('[feed] ' + msg + ' - retry in ' + Math.round(delay / 1000) + 's')
}

function subscribeAll(ws) {
  const keys = []
  const seen = new Set()
  for (const i of INSTRUMENTS) {
    const k = feedKey(i)
    if (!seen.has(k)) { seen.add(k); keys.push(k) }
  }
  ws.send(JSON.stringify({ k: keys.join('#'), t: 't' }))
}

function onTick(m) {
  const key = String(m.e || '').toUpperCase() + '|' + String(m.tk || '')
  const prev = tickStore.get(key) || {}
  const merged = { ...prev, ...m, receivedAt: Date.now() }
  tickStore.set(key, merged)
  feed.ticksReceived += 1
  const lp = num(merged.lp)
  if (!(lp > 0) || m.lp === undefined) return
  // Build the current 1-minute candle from ticks.
  const inst = INSTRUMENTS.find((i) => feedKey(i) === key)
  if (!inst) return
  const ftSec = Number(m.ft) > 1e9 ? Number(m.ft) : Math.floor(Date.now() / 1000)
  const minute = Math.floor(ftSec / 60) * 60
  let bars = tickBars.get(inst.symbol)
  if (!bars || (bars.length && istDay(bars[0].time) !== istDay(minute))) { bars = []; tickBars.set(inst.symbol, bars) }
  const vol = num(merged.v)
  const last = bars[bars.length - 1]
  if (last && last.time === minute) {
    last.high = Math.max(last.high, lp)
    last.low = Math.min(last.low, lp)
    last.close = lp
    if (vol >= last.volStart) last.volume = vol - last.volStart
  } else if (!last || minute > last.time) {
    bars.push({ time: minute, open: lp, high: lp, low: lp, close: lp, volume: 0, volStart: vol })
    if (bars.length > 500) bars.shift()
  }
}

async function connectFeed() {
  if (feed.connecting || feed.ws) return
  const s = loadSession()
  if (!sessionUsable(s)) return
  feed.connecting = true
  feed.state = 'connecting'
  try {
    const body = { source: 'API', userId: s.userId }
    await alice('/open-api/od/v1/profile/invalidateWsSess', body, s, 'high') // best effort
    const cr = await alice('/open-api/od/v1/profile/createWsSess', body, s, 'high')
    const ok = cr.ok && String(cr.json?.status || cr.json?.stat || '').toLowerCase() === 'ok'
    if (!ok) {
      feed.state = 'failed'
      return scheduleFeedRetry('createWsSess failed: ' + (cr.json?.message || cr.json?.emsg || 'HTTP ' + cr.status))
    }
    const WS = NativeWebSocket || MiniWebSocket
    const ws = new WS(ALICE_WS_URL)
    feed.ws = ws
    feed.state = 'open'
    ws.onopen = () => {
      ws.send(JSON.stringify({
        susertoken: sha256hex(sha256hex(s.userSession)),
        t: 'c',
        actid: s.userId + '_API',
        uid: s.userId + '_API',
        source: 'API',
      }))
      feed.heartbeat = setInterval(() => { try { ws.send(JSON.stringify({ k: '', t: 'h' })) } catch { /* ignore */ } }, 50000)
    }
    ws.onmessage = (ev) => {
      if (feed.ws !== ws) return
      feed.lastMessageAt = Date.now()
      let m
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')) } catch { return }
      const t = m?.t
      if (t === 'cf' || t === 'ck') {
        const okMsg = String(m.k || m.s || '').toUpperCase() === 'OK'
        if (!okMsg) {
          closeFeed()
          feed.state = 'failed'
          return scheduleFeedRetry('WebSocket login rejected (' + JSON.stringify(m).slice(0, 120) + ')')
        }
        feed.state = 'ready'
        feed.readyAt = Date.now()
        feed.attempts = 0
        feed.lastError = ''
        console.log('[feed] connected to Alice Blue live feed')
        subscribeAll(ws)
        return
      }
      if (t === 'tk' || t === 'tf' || t === 'dk' || t === 'df') onTick(m)
    }
    ws.onerror = (e) => { feed.lastError = 'WebSocket error: ' + (e?.message || e?.error?.message || 'unknown') }
    ws.onclose = (ev) => {
      if (feed.ws !== ws) return
      closeFeed()
      scheduleFeedRetry('WebSocket closed (code ' + (ev?.code ?? '?') + ')')
    }
  } catch (err) {
    feed.state = 'failed'
    closeFeed()
    scheduleFeedRetry('Feed connect error: ' + (err?.message || err))
  } finally {
    feed.connecting = false
  }
}

// Watchdog: connect during market hours, reconnect when silent, disconnect after close.
setInterval(() => {
  const open = isMarketOpen()
  if (!open) { if (feed.ws) closeFeed(); return }
  if (!sessionUsable(loadSession())) { if (feed.ws) closeFeed('session not usable'); return }
  if (feed.ws && feed.state === 'ready' && Date.now() - feed.lastMessageAt > FEED_SILENCE_MS) {
    closeFeed()
    scheduleFeedRetry('no data for ' + FEED_SILENCE_MS / 1000 + 's')
    return
  }
  if (!feed.ws && !feed.connecting && Date.now() >= feed.retryAt) void connectFeed()
}, 3000)

/** Quote built from live ticks, or null if the feed has nothing fresh for it. */
function tickQuote(inst) {
  if (!feedHealthy()) return null
  const t = tickStore.get(feedKey(inst))
  if (!t) return null
  const ltp = num(t.lp)
  if (!(ltp > 0)) return null
  const prevClose = num(t.c) || prevCloseStore.get(inst.symbol)?.close || 0
  const change = prevClose ? +(ltp - prevClose).toFixed(2) : 0
  return {
    symbol: inst.symbol,
    name: inst.name,
    exchange: inst.exchange,
    kind: inst.kind,
    ltp,
    change,
    changePercent: prevClose ? +((change / prevClose) * 100).toFixed(2) : num(t.pc),
    open: num(t.o) || ltp,
    high: num(t.h) || ltp,
    low: num(t.l) || ltp,
    prevClose,
    volume: num(t.v),
    // The feed is alive (checked above); an index that simply has not moved
    // is still current, so freshness is the feed's, not this one tick's.
    ts: feed.lastMessageAt,
    feedTime: Number(t.ft) || undefined,
    priceFrom: 'websocket',
    source: 'aliceblue',
    stale: false,
  }
}

/** 1-minute bars built from ticks, newer than the given time. */
function tickBarsAfter(inst, afterTime) {
  const bars = tickBars.get(inst.symbol) || []
  return bars.filter((b) => b.time > afterTime).map(({ volStart, ...b }) => ({ ...b }))
}

async function getQuotes(list) {
  const now = Date.now()
  const open = isMarketOpen()
  // multi/ohlc is now only used for equities and as a fallback, so every 4s is
  // plenty and leaves most of Alice's 1 req/s budget for candles.
  const minInterval = open ? 4000 : 8000

  for (const item of list) wantLive(item)
  const live = feedHealthy()
  // First request for an index: wait once so the very first answer is right.
  const firstIndex = live ? [] : list.filter((i) => i.kind === 'index' && !liveStore.has(i.symbol))
  if (firstIndex.length) await Promise.all(firstIndex.map((i) => refreshLiveIndex(i)))

  // Start a background refresh when due; answer from the store right away.
  // Not needed while the WebSocket feed is healthy (ticks replace polling).
  const needRefresh = !live && now - lastQuoteAttemptTime >= minInterval
  if (needRefresh) {
    if (!inFlightQuotePromise) {
      lastQuoteAttemptTime = now
      inFlightQuotePromise = fetchAllAliceQuotes().finally(() => {
        inFlightQuotePromise = null
      })
    }
  }
  // Only wait when we have nothing to answer with yet (e.g. right after start).
  if (inFlightQuotePromise && list.some((i) => !quoteStore.has(i.symbol))) {
    await inFlightQuotePromise
  }

  const out = []
  for (const item of list) {
    // Best: live tick from the WebSocket feed.
    const tick = tickQuote(item)
    if (tick) { out.push(tick); continue }
    const cached = quoteStore.get(item.symbol)
    // Indices: price from real 1-minute candles (see above).
    const fromCandles = item.kind === 'index' ? liveIndexQuote(item, cached) : null
    if (fromCandles) { out.push(fromCandles); continue }
    // Only real Alice Blue prices are ever sent. Missing = left out (no made-up prices).
    // An index without candle data falls back to multi/ohlc but is flagged stale,
    // because that endpoint is delayed for indices.
    if (cached) out.push({ ...cached, stale: item.kind === 'index' || (open && Date.now() - cached.ts > QUOTE_STALE_MS) })
  }
  return out
}

// ---------------------------------------------------------------------------
// Contract master search (best effort)
// ---------------------------------------------------------------------------
function loadContractMaster(exch) {
  return cached(`cm:${exch}`, 12 * 3600 * 1000, async () => {
    const urls = [
      `https://v2api.aliceblueonline.com/restpy/contract_master?exch=${exch}`,
      `https://v2api.aliceblueonline.com/restpy/static/contract_master/V2/${exch}.json`,
    ]
    for (const u of urls) {
      try {
        const r = await fetch(u)
        if (!r.ok) continue
        const j = await r.json()
        const list = Array.isArray(j) ? j : Array.isArray(j?.[exch]) ? j[exch] : []
        if (list.length) return list
      } catch { /* try next */ }
    }
    return []
  })
}

async function searchSymbols(q) {
  const term = String(q || '').trim().toUpperCase()
  if (term.length < 2) return []
  const out = INSTRUMENTS
    .filter((i) => i.symbol.includes(term) || i.name.toUpperCase().includes(term))
    .map((i) => ({ symbol: i.symbol, name: i.name, exchange: i.exchange, token: i.token, kind: i.kind, ref: i.symbol }))
  try {
    const list = await loadContractMaster('NSE')
    for (const r of list) {
      const sym = String(r.trading_symbol || r.symbol || '').toUpperCase()
      const series = String(r.series || r.instrument_type || 'EQ').toUpperCase()
      if (!sym || (series && series !== 'EQ' && series !== 'EQUITY' && series !== 'INDEX') || !sym.includes(term)) continue
      const token = String(r.token || r.exchange_token || '')
      if (!/^\d+$/.test(token) || out.find((o) => o.token === token && o.exchange === 'NSE')) continue
      const clean = sym.replace(/-EQ$/, '')
      out.push({ symbol: clean, name: String(r.name || r.formatted_ins_name || sym), exchange: 'NSE', token, kind: 'equity', ref: `NSE:${clean}:${token}` })
      if (out.length >= 25) break
    }
  } catch { /* optional */ }
  return out.slice(0, 25)
}

// ---------------------------------------------------------------------------
// Option chain (live Open Interest)
// ---------------------------------------------------------------------------
// Alice Blue serves the option chain from /obrest (NOT /open-api/od):
//   POST /obrest/optionChain/getUnderlying     { exch }
//   POST /obrest/optionChain/getUnderlyingExp  { underlying, exch }
//   POST /obrest/optionChain/getOptionChain    { underlying, expiry, interval, exch }
const OPTION_MARKETS = {
  NIFTY50: { underlying: 'NIFTY', exch: 'nse_fo' },
  NIFTY: { underlying: 'NIFTY', exch: 'nse_fo' },
  BANKNIFTY: { underlying: 'BANKNIFTY', exch: 'nse_fo' },
  NIFTYBANK: { underlying: 'BANKNIFTY', exch: 'nse_fo' },
  FINNIFTY: { underlying: 'FINNIFTY', exch: 'nse_fo' },
  MIDCPNIFTY: { underlying: 'MIDCPNIFTY', exch: 'nse_fo' },
  SENSEX: { underlying: 'SENSEX', exch: 'bse_fo' },
  BANKEX: { underlying: 'BANKEX', exch: 'bse_fo' },
}

function optionMarket(raw) {
  const key = String(raw || '').toUpperCase().replace(/[\s_-]/g, '')
  return OPTION_MARKETS[key] || null
}

// Index of the header format that last worked, so we stop wasting
// rate-limit slots trying all three on every refresh.
let optionHeaderIdx = 0
async function aliceOptionPost(route, body) {
  const s = loadSession()
  if (!sessionUsable(s)) return null
  // Alice Blue /obrest/optionChain/* endpoints strictly require Bearer <userSession> (format 1: JWT)
  const all = [
    `Bearer ${s.userSession}`,
    `Bearer ${s.userId} ${s.userSession}`,
    `Bearer ${s.userId}:${s.userSession}`,
  ]
  const order = [optionHeaderIdx, ...[0, 1, 2].filter((i) => i !== optionHeaderIdx)]
  for (const idx of order) {
    const h = all[idx]
    try {
      const res = await aliceFetch(ALICE_BASE + route, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': h,
        },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        const text = await res.text()
        try {
          const json = JSON.parse(text)
          if (json?.status === 'Ok' || Array.isArray(json?.result)) {
            optionHeaderIdx = idx
            return json
          }
        } catch { /* not json */ }
      }
    } catch { /* network err */ }
  }
  return null
}

/** The chain payload does not always carry an explicit strike field, so fall
 *  back to the trading symbol ("NIFTY26NOV24200CE") or the display name. */
function optionStrike(ce, pe) {
  for (const o of [ce, pe]) {
    if (!o) continue
    for (const k of ['strikePrice', 'strike_price', 'strike', 'sp', 'strikeP']) {
      const v = num(o[k])
      if (v > 0) return v
    }
  }
  const sym = String(ce?.tradingsymbol || pe?.tradingsymbol || '')
  const m = sym.match(/[CP](\d+(?:\.\d+)?)$/i)
  if (m) return num(m[1])
  const parts = String(ce?.forInsName || pe?.forInsName || '').trim().split(/\s+/)
  for (let i = parts.length - 1; i >= 0; i--) {
    const v = num(parts[i])
    if (v > 0) return v
  }
  return 0
}

function parseOptionChain(json) {
  const result = Array.isArray(json?.result) ? json.result : []
  const rows = []
  for (const block of result) {
    const data = Array.isArray(block?.data) ? block.data : Array.isArray(block) ? block : []
    for (const item of data) {
      const ce = item?.CE || item?.ce || null
      const pe = item?.PE || item?.pe || null
      if (!ce && !pe) continue
      const strike = optionStrike(ce, pe)
      if (!(strike > 0)) continue
      const callOI = num(ce?.oi ?? ce?.OI ?? ce?.openInterest ?? ce?.OpenInterest ?? ce?.netQty)
      const putOI = num(pe?.oi ?? pe?.OI ?? pe?.openInterest ?? pe?.OpenInterest ?? pe?.netQty)
      const callPrevOI = num(ce?.pdoi ?? ce?.PDOI ?? ce?.prevOI)
      const putPrevOI = num(pe?.pdoi ?? pe?.PDOI ?? pe?.prevOI)
      const callLtp = num(ce?.ltp ?? ce?.lp ?? ce?.lastPrice)
      const putLtp = num(pe?.ltp ?? pe?.lp ?? pe?.lastPrice)
      rows.push({
        strike,
        callOI,
        putOI,
        callChange: callPrevOI ? callOI - callPrevOI : 0,
        putChange: putPrevOI ? putOI - putPrevOI : 0,
        callLtp,
        putLtp,
        callPrevOI,
        putPrevOI,
        callToken: String(ce?.token || ''),
        putToken: String(pe?.token || ''),
      })
    }
  }
  return rows.sort((a, b) => a.strike - b.strike)
}

function getOptionExpiries(market) {
  const m = optionMarket(market)
  if (!m) return Promise.resolve([])
  return cached(`oe:${m.exch}:${m.underlying}`, 30 * 60 * 1000, async () => {
    const json = await aliceOptionPost('/obrest/optionChain/getUnderlyingExp', { underlying: m.underlying, exch: m.exch })
    const result = Array.isArray(json?.result) ? json.result : []
    const list = result.flatMap((r) => (Array.isArray(r?.underlying_expiry) ? r.underlying_expiry : []))
    return list.map((x) => String(x)).filter(Boolean)
  })
}


async function getOptionChain(market, expiry, interval = 25) {
  const m = optionMarket(market)
  if (!m) return null
  const expiries = await getOptionExpiries(market)
  const exp = expiry && expiries.includes(expiry) ? expiry : expiries[0]
  if (!exp) return { underlying: m.underlying, exch: m.exch, expiry: null, expiries, rows: [] }

  // OI changes slowly; 10s keeps it fresh without eating the 1 req/s budget.
  const ttl = isMarketOpen() ? 10000 : 60000
  const reqInterval = Number(interval) || 25
  const rows = await cachedKeepGood(`oc:${m.exch}:${m.underlying}:${exp}:${reqInterval}`, ttl, async () => {
    // Alice Blue optionChain interval parameter controls strike window (25 -> 50 strikes)
    const attempts = [
      { underlying: m.underlying, expiry: exp, exch: m.exch, interval: reqInterval },
      { underlying: m.underlying, expiry: exp, exch: m.exch, interval: 25 },
      { underlying: m.underlying, expiry: exp, exch: m.exch, interval: 15 },
      { underlying: m.underlying, expiry: exp, exch: m.exch, interval: 5 },
    ]
    for (const body of attempts) {
      const json = await aliceOptionPost('/obrest/optionChain/getOptionChain', body)
      const parsed = parseOptionChain(json)
      if (parsed.length) {
        const hasLiveOi = parsed.some(r => r.callOI > 0 || r.putOI > 0)
        if (hasLiveOi) return parsed
      }
    }
    return []
  })
  return { underlying: m.underlying, exch: m.exch, expiry: exp, expiries, rows }
}

// ---------------------------------------------------------------------------
// OI change monitor (same table as the fib-swing dashboard's oi.py)
// ---------------------------------------------------------------------------
// Alice Blue's history API has no OI, but its option chain gives every strike's
// current OI and previous-day OI (pdoi). So the gateway records the chain every
// 5 minutes during market hours (on disk, for everyone, even with no viewer),
// and builds the change table from those snapshots.
const OI_RECORD_MARKETS = ['NIFTY50', 'SENSEX', 'BANKNIFTY']
const OI_INDEX_SYMBOL = { NIFTY50: 'NIFTY 50', SENSEX: 'SENSEX', BANKNIFTY: 'BANKNIFTY' }
const OI_EXPIRIES_TO_RECORD = 2 // nearest two expiries
const OI_STEP_SEC = 300
const SESSION_OPEN_MIN = 9 * 60 + 15
const SESSION_CLOSE_MIN = 15 * 60 + 30
const oiRecords = new Map() // "MARKET|day|expiry" -> record (today's are kept in memory)
let oiLastBoundary = 0
let oiRecording = false

const istDayStr = (sec) => new Date((sec + IST) * 1000).toISOString().slice(0, 10)
const istMinOfDay = (sec) => Math.floor(((sec + IST) % 86400) / 60)
const istHms = (sec) => new Date((sec + IST) * 1000).toISOString().slice(11, 19)
const istDmy = (sec) => istDayStr(sec).split('-').reverse().join('-')
const dayOpenSec = (day) => Date.parse(day + 'T09:15:00+05:30') / 1000
const safeName = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_')

function oiMarketKey(raw) {
  const k = String(raw || '').toUpperCase().replace(/[\s_-]/g, '')
  if (k === 'NIFTY' || k === 'NIFTY50') return 'NIFTY50'
  if (k === 'NIFTYBANK' || k === 'BANKNIFTY') return 'BANKNIFTY'
  if (k === 'SENSEX') return 'SENSEX'
  return null
}

function oiFile(market, day, expiry) {
  return path.join(DATA_DIR, 'oi', safeName(market), day, safeName(expiry) + '.json')
}

function loadOiRecord(market, day, expiry) {
  const key = market + '|' + day + '|' + expiry
  const hit = oiRecords.get(key)
  if (hit) return hit
  try {
    const f = oiFile(market, day, expiry)
    if (fs.existsSync(f)) {
      const rec = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (day === istDayStr(Math.floor(Date.now() / 1000))) oiRecords.set(key, rec)
      return rec
    }
  } catch (err) { console.error('[oi] read', err?.message || err) }
  return null
}

function saveOiRecord(rec) {
  const f = oiFile(rec.market, rec.day, rec.expiry)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  const tmp = f + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(rec))
  fs.renameSync(tmp, f)
}

/** One fresh (uncached) option-chain fetch for recording. */
async function fetchChainForRecord(m, exp) {
  for (const interval of [25, 15]) {
    const json = await aliceOptionPost('/obrest/optionChain/getOptionChain', { underlying: m.underlying, expiry: exp, exch: m.exch, interval })
    const rows = parseOptionChain(json)
    if (rows.some((r) => r.callOI > 0 || r.putOI > 0)) return rows
  }
  return []
}

async function recordOiSnapshot(market, t) {
  const m = optionMarket(market)
  if (!m) return
  const expiries = (await getOptionExpiries(market)).slice(0, OI_EXPIRIES_TO_RECORD)
  const inst = resolveInstrument(OI_INDEX_SYMBOL[market])
  const spot = inst ? (await getQuotes([inst]))[0]?.ltp || 0 : 0
  const day = istDayStr(t)
  for (const exp of expiries) {
    const rows = await fetchChainForRecord(m, exp)
    if (!rows.length) { console.warn('[oi] no chain for', market, exp); continue }
    const key = market + '|' + day + '|' + exp
    const rec = loadOiRecord(market, day, exp) || { market, day, expiry: exp, pdoi: {}, snaps: [] }
    oiRecords.set(key, rec)
    const oi = {}
    for (const r of rows) {
      oi[r.strike] = [r.callOI, r.putOI]
      if (!rec.pdoi[r.strike] && (r.callPrevOI || r.putPrevOI)) rec.pdoi[r.strike] = [r.callPrevOI, r.putPrevOI]
    }
    if (rec.snaps.length && rec.snaps[rec.snaps.length - 1].t >= t) continue
    rec.snaps.push({ t, spot, oi })
    saveOiRecord(rec)
  }
}

// Every 5 minutes (09:20 ... 15:30 IST, on candle close) record each market.
setInterval(async () => {
  if (oiRecording || !isMarketOpen() || !sessionUsable(loadSession())) return
  const now = Math.floor(Date.now() / 1000)
  const boundary = Math.floor(now / OI_STEP_SEC) * OI_STEP_SEC
  const min = istMinOfDay(boundary)
  if (boundary <= oiLastBoundary || min < SESSION_OPEN_MIN + 5 || min > SESSION_CLOSE_MIN) return
  if (now - boundary > 120) { oiLastBoundary = boundary; return } // too late for this candle
  oiRecording = true
  oiLastBoundary = boundary
  try {
    for (const market of OI_RECORD_MARKETS) {
      try { await recordOiSnapshot(market, boundary) } catch (err) { console.error('[oi] record', market, err?.message || err) }
    }
  } finally {
    oiRecording = false
  }
}, 5000)

function oiRecordedDays(market) {
  try {
    const dir = path.join(DATA_DIR, 'oi', safeName(market))
    return fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse()
  } catch { return [] }
}

function oiRecordedExpiries(market, day) {
  try {
    return fs.readdirSync(path.join(DATA_DIR, 'oi', safeName(market), day))
      .filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  } catch { return [] }
}

/** Index previous close for a day (from daily candles). */
async function indexPrevClose(inst, day) {
  const s = loadSession()
  if (!inst || !sessionUsable(s)) return null
  const open = dayOpenSec(day)
  const rows = await cachedKeepGood('oi-pdc:' + inst.symbol + ':' + day, 6 * 3600 * 1000, () =>
    aliceHistoryChunk(inst, 'D', open - 20 * 86400, open, s))
  const prior = (rows || []).filter((r) => istDayStr(r.time) < day).sort((a, b) => a.time - b.time)
  return prior.length ? prior[prior.length - 1].close : null
}

/** 1-minute index candles for a day (plus live tick bars for today). */
async function indexDayCandles(inst, day) {
  const s = loadSession()
  if (!inst || !sessionUsable(s)) return []
  const open = dayOpenSec(day)
  const now = Math.floor(Date.now() / 1000)
  // Today: reuse the chart's 1m history (shared cache, live 1m + tick bars
  // merged in). A request spanning only today's session came back empty from
  // Alice Blue, while the chart's multi-day window works.
  if (day === istDayStr(now)) {
    const h = await aliceHistory(inst, '1m', '1D').catch(() => null)
    return (h?.candles || []).filter((c) => istDayStr(c.time) === day)
  }
  // Past day: same multi-day window shape as the chart, then keep that day.
  const close = open + 6.25 * 3600
  const rows = await cachedKeepGood('oi-idx:' + inst.symbol + ':' + day, 6 * 3600 * 1000, () =>
    aliceHistoryChunk(inst, '1', open - 5 * 86400, close, s))
  return (rows || []).filter((r) => istDayStr(r.time) === day).sort((a, b) => a.time - b.time)
}

function oiStrikesOf(rec) {
  const all = new Set()
  for (const s of rec.snaps) for (const k of Object.keys(s.oi)) all.add(Number(k))
  return [...all].sort((a, b) => a - b)
}

function oiDefaultStrikes(all, ref, eachSide = 7) {
  if (!all.length || !ref) return []
  const atm = all.reduce((b, k) => (Math.abs(k - ref) < Math.abs(b - ref) ? k : b), all[0])
  const i = all.indexOf(atm)
  return all.slice(Math.max(0, i - eachSide), i + eachSide + 1)
}

/** Port of oi.py build(): one row per interval candle. */
function buildOiRows(rec, strikes, candles, { interval = 5, baseline = 'prev', positional = false } = {}) {
  const snaps = rec.snaps
  if (!snaps.length) return []
  const want = strikes.map(String)
  const base = { CE: 0, PE: 0 }
  const firstSeen = {}
  for (const k of want) {
    const first = snaps.find((s) => s.oi[k])
    if (!first) continue
    const b = baseline === 'prev' && rec.pdoi[k] ? rec.pdoi[k] : first.oi[k]
    base.CE += b[0]
    base.PE += b[1]
    firstSeen[k] = b
  }
  // Sum OI over the strikes at each snapshot (carry a strike forward when missing).
  const last = { ...firstSeen }
  const totals = snaps.map((s) => {
    let ce = 0, pe = 0
    for (const k of want) {
      if (s.oi[k]) last[k] = s.oi[k]
      if (last[k]) { ce += last[k][0]; pe += last[k][1] }
    }
    return { t: s.t, spot: s.spot, ce, pe }
  })

  const step = Math.max(1, Math.round(Number(interval) / 5))
  const open = dayOpenSec(rec.day)
  const buckets = new Map()
  for (const x of totals) {
    const b = Math.floor((x.t - OI_STEP_SEC - open) / (OI_STEP_SEC * step))
    if (!buckets.has(b)) buckets.set(b, [])
    buckets.get(b).push(x)
  }

  const rows = []
  let dayLo = null, dayHi = null, prevDiff = 0, dmin = null, dmax = null
  const firstSkip = baseline === 'first' && step === 1
  const order = [...buckets.keys()].sort((a, b) => a - b)
  for (const bi of order) {
    const xs = buckets.get(bi)
    const lastX = xs[xs.length - 1]
    const bStart = open + bi * OI_STEP_SEC * step
    const bEnd = lastX.t
    const inB = candles.filter((c) => c.time >= bStart && c.time < bEnd)
    const hi = inB.length ? Math.max(...inB.map((c) => c.high)) : lastX.spot
    const lo = inB.length ? Math.min(...inB.map((c) => c.low)) : lastX.spot
    const upto = candles.filter((c) => c.time < bEnd)
    const ltp = upto.length ? upto[upto.length - 1].close : lastX.spot
    const cVal = positional ? lastX.ce : lastX.ce - base.CE
    const pVal = positional ? lastX.pe : lastX.pe - base.PE
    const diff = pVal - cVal
    const denom = Math.max(Math.abs(cVal), Math.abs(pVal)) || 1
    const strength = (diff / denom) * 100
    let brk = null
    if (hi > 0 && lo > 0) {
      if (dayLo !== null && lo < dayLo) brk = { type: 'DLB', level: +dayLo.toFixed(2) }
      else if (dayHi !== null && hi > dayHi) brk = { type: 'DHB', level: +dayHi.toFixed(2) }
      dayLo = dayLo === null ? lo : Math.min(dayLo, lo)
      dayHi = dayHi === null ? hi : Math.max(dayHi, hi)
    }
    const chg = diff - prevDiff
    const chgPct = prevDiff ? (chg / Math.abs(prevDiff)) * 100 : 0
    const skip = firstSkip && bi === order[0]
    let oiBrk = null
    if (!skip) {
      if (dmin !== null && diff < dmin) oiBrk = 'low'
      else if (dmax !== null && diff > dmax) oiBrk = 'high'
      dmin = dmin === null ? diff : Math.min(dmin, diff)
      dmax = dmax === null ? diff : Math.max(dmax, diff)
    }
    prevDiff = diff
    if (skip) continue
    const pcr = cVal ? pVal / cVal : null
    rows.push({
      t: bEnd,
      time: istHms(bEnd),
      date: istDmy(bEnd),
      ltp: ltp ? +ltp.toFixed(2) : null,
      brk,
      call: Math.round(cVal),
      put: Math.round(pVal),
      diff: Math.round(diff),
      strength: Math.round(strength),
      chg: Math.round(chg),
      chg_pct: +chgPct.toFixed(2),
      pcr: pcr === null ? null : +pcr.toFixed(2),
      oi_brk: oiBrk,
      sentiment: Math.abs(strength) < 10 ? 'Sideways' : diff > 0 ? 'Bullish' : 'Bearish',
      call_abs: Math.round(lastX.ce),
      put_abs: Math.round(lastX.pe),
    })
  }
  rows.forEach((r, i) => { r.n = i + 1 })
  return rows
}

// ---------------------------------------------------------------------------
// Admin auth (Supabase JWT + admin role)
// ---------------------------------------------------------------------------
async function requireAdmin(req) {
  const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return { ok: false, error: 'Missing auth token. Please log in again.' }
  const url = env('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '')
  const anon = env('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY')
  if (!url || !anon) return { ok: false, error: 'Supabase is not configured on the gateway.' }
  try {
    const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } })
    if (!r.ok) return { ok: false, error: 'Invalid or expired login.' }
    const user = await r.json()
    const email = String(user?.email || '').toLowerCase()
    const known = ['stockenofficial@gmail.com', ...env('ADMIN_EMAILS').toLowerCase().split(',').map((e) => e.trim())].filter(Boolean)
    if (known.includes(email)) return { ok: true, email }
    const svc = env('SUPABASE_SERVICE_ROLE_KEY')
    if (svc) {
      const pr = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`, {
        headers: { apikey: svc, Authorization: `Bearer ${svc}` },
      })
      if (pr.ok) {
        const rows = await pr.json()
        if (['admin', 'super_admin', 'analyst'].includes(rows?.[0]?.role)) return { ok: true, email }
      }
    }
    return { ok: false, error: 'Admin access required.' }
  } catch (e) {
    return { ok: false, error: e?.message || 'Auth check failed.' }
  }
}

// ---------------------------------------------------------------------------
// SSE live quote stream
// ---------------------------------------------------------------------------
const sseClients = new Set() // { res, symbols: string[] }

function sseWrite(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  } catch { /* client gone */ }
}

async function sseTick() {
  if (!sseClients.size) return
  const symbols = new Set()
  for (const c of sseClients) for (const s of c.symbols) symbols.add(s)
  const list = [...symbols].map(resolveInstrument).filter(Boolean)
  if (!list.length) return
  const quotes = await getQuotes(list)
  const payload = { quotes, marketOpen: isMarketOpen(), serverTime: Date.now() }
  for (const c of sseClients) {
    // Only ever send the symbols this client asked for. Never fall back to the
    // full list - that is how SENSEX used to receive NIFTY's price.
    const filtered = quotes.filter((q) => c.symbols.includes(q.symbol))
    sseWrite(c.res, 'quotes', { ...payload, quotes: filtered })
  }
}

setInterval(() => {
  if (isMarketOpen()) void sseTick()
}, 1000)

setInterval(() => {
  if (!isMarketOpen()) void sseTick()
}, 20000)

setInterval(() => {
  for (const c of sseClients) sseWrite(c.res, 'ping', { t: Date.now() })
}, 20000)

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function send(res, code, obj, headers = {}) {
  const body = JSON.stringify(obj)
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    ...headers,
  })
  res.end(body)
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function callbackPage(ok, title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0A0D16;color:#E2E8F0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
  .card{max-width:430px;padding:34px 28px;border-radius:16px;background:#0E1424;border:1px solid #1A2234;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.45)}
  .icon{width:58px;height:58px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;font-size:28px;font-weight:700}
  .ok .icon{background:rgba(34,197,94,.15);color:#22C55E}
  .bad .icon{background:rgba(239,68,68,.15);color:#EF4444}
  h1{font-size:18px;margin:0 0 10px}
  p{font-size:13px;line-height:1.65;color:#94A3B8;margin:0}
  .hint{margin-top:16px;font-size:11px;color:#64748B}
</style></head>
<body><div class="card ${ok ? 'ok' : 'bad'}">
  <div class="icon">${ok ? '&#10003;' : '!'}</div>
  <h1>${esc(title)}</h1>
  <p>${esc(message)}</p>
  ${ok
    ? '<p class="hint">You can close this tab and go back to the website.<br/>Live market data is now flowing to all users.</p>'
    : '<p class="hint">Open the website &rarr; <strong>Broker</strong> page and click<br/><strong>Login to Alice Blue</strong> again for a fresh code.</p>'}
</div></body></html>`
}

function sendHtml(res, code, html) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': CORS_ORIGIN,
  })
  res.end(html)
}

/**
 * Alice Blue OAuth redirect target. Register this URL in the A3 app:
 *   https://api.zonaledge.com/callback
 * Then "Login to Alice Blue" -> sign in -> the session is created AUTOMATICALLY
 * here. No copy & paste.
 */
async function handleCallback(query, defaultUser) {
  const authCode = String(query.authCode || query.authcode || '').trim()
  const userId = String(query.userId || query.userid || defaultUser || '').toUpperCase().trim()
  const apiSecret = env('ALICE_BLUE_API_SECRET')
  const appId = env('ALICE_BLUE_APP_ID')
  if (!apiSecret || !appId) {
    return callbackPage(false, 'Gateway not configured', 'Set ALICE_BLUE_APP_ID and ALICE_BLUE_API_SECRET in /opt/zonaledge-gateway/.env and restart the service.')
  }
  if (!authCode) {
    return callbackPage(false, 'No authorisation code', 'Alice Blue did not send an authCode back. Please use the Login button on the Broker page again.')
  }
  try {
    const checkSum = crypto.createHash('sha256').update(`${userId}${authCode}${apiSecret}`).digest('hex')
    const r = await aliceFetch(`${ALICE_BASE}/open-api/od/v1/vendor/getUserDetails`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkSum }),
    })
    const data = await r.json().catch(() => null)
    if (r.ok && data?.stat === 'Ok' && data?.userSession) {
      saveSession({ userId: String(data.clientId || userId).toUpperCase(), userSession: data.userSession, createdAt: Date.now() })
      return callbackPage(true, 'Connected to Alice Blue', "Today's live session is active. Every user now sees live market data.")
    }
    return callbackPage(false, 'Could not connect', `${data?.emsg || `Alice Blue returned HTTP ${r.status}`} (client: ${userId || 'unknown'})`)
  } catch (e) {
    return callbackPage(false, 'Connection error', e?.message || 'Unexpected error while talking to Alice Blue')
  }
}

function parseAuthInput(input, fallbackUser) {
  let authCode = String(input || '').trim()
  let userId = fallbackUser
  if (/[?&]authCode=/i.test(authCode) || /^https?:\/\//i.test(authCode)) {
    try {
      const u = new URL(authCode)
      authCode = u.searchParams.get('authCode') || u.searchParams.get('authcode') || authCode
      userId = u.searchParams.get('userId') || u.searchParams.get('userid') || userId
    } catch { /* keep raw */ }
  }
  return { authCode, userId: String(userId || '').toUpperCase().trim() }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const q = Object.fromEntries(url.searchParams)

  if (req.method === 'OPTIONS') return send(res, 200, {})

  const apiSecret = env('ALICE_BLUE_API_SECRET')
  const appId = env('ALICE_BLUE_APP_ID')
  const ipAddress = env('ALICE_BLUE_PUBLIC_IP')
  const defaultUser = env('ALICE_BLUE_USER_ID')

  try {
    const action = String(q.action || (req.method === 'GET' ? 'status' : ''))

    if (url.pathname === '/health') return send(res, 200, { ok: true, uptime: process.uptime() })

    // Alice Blue OAuth redirect target - creates the session automatically
    if (url.pathname === '/callback' || url.pathname.endsWith('/callback')) {
      return sendHtml(res, 200, await handleCallback(q, defaultUser))
    }

    // ------------------------- public -------------------------
    if (action === 'status') {
      const s = loadSession()
      const usable = sessionUsable(s)
      const blocked = usable && authBlocked
      return send(res, 200, {
        configured: Boolean(apiSecret && appId),
        appId,
        ipAddress,
        connected: usable && !blocked,
        reason: usable ? (blocked ? 'blocked' : 'ok') : !s ? 'no-session' : sessionInvalid ? 'expired' : 'stale',
        lastError: lastSessionError || undefined,
        persisted: true,
        marketOpen: isMarketOpen(),
        liveFeed: {
          state: feed.state,
          healthy: feedHealthy(),
          lastMessageAgoMs: feed.lastMessageAt ? Date.now() - feed.lastMessageAt : null,
          ticksReceived: feed.ticksReceived,
          lastError: feed.lastError || undefined,
        },
        session: s ? { userId: s.userId, createdAt: s.createdAt } : null,
        loginUrl: appId ? `https://ant.aliceblueonline.com/?appcode=${encodeURIComponent(appId)}` : null,
        serverTime: Date.now(),
      }, { 'Cache-Control': 'no-store' })
    }


    if (action === 'quotes') {
      const symbols = String(q.symbols || 'NIFTY 50').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 40)
      const list = symbols.map(resolveInstrument).filter(Boolean)
      if (!list.length) return send(res, 400, { error: 'No valid symbols' })
      const quotes = await getQuotes(list)
      if (!quotes.length) {
        // No made-up prices: tell the website plainly that live data is unavailable.
        return send(res, 503, { error: 'Live data unavailable: Alice Blue session not connected or not responding. No backup data is shown.', source: 'unavailable', serverTime: Date.now() }, { 'Cache-Control': 'no-store' })
      }
      return send(res, 200, { quotes, marketOpen: isMarketOpen(), serverTime: Date.now() }, {
        'Cache-Control': 'public, s-maxage=1, stale-while-revalidate=3',
      })
    }

    if (action === 'history') {
      const inst = resolveInstrument(String(q.symbol || 'NIFTY 50'))
      if (!inst) return send(res, 400, { error: 'Unknown symbol' })
      let tf = String(q.timeframe || '15m')
      if (tf === '1h') tf = '1H'
      if (tf === '4h') tf = '4H'
      if (tf === 'd' || tf === '1D') tf = 'D'
      if (!VALID_TF.includes(tf)) return send(res, 400, { error: `Invalid timeframe. Use ${VALID_TF.join(', ')}` })
      const range = String(q.range || '1W').toUpperCase()
      if (!RANGE_DAYS[range]) return send(res, 400, { error: `Invalid range. Use ${Object.keys(RANGE_DAYS).join(', ')}` })

      const open = isMarketOpen()
      const intraday = Boolean(MINUTES[tf])
      // Cheap: candles are rebuilt from the shared raw-rows cache in aliceHistory()
      // (refreshed every 10s while open, within Alice's 1 req/s limit).
      const ttl = intraday ? (open ? 5000 : 300000) : open ? 30000 : 3600000
      let result = null
      try {
        result = await cached(`h:${inst.symbol}:${tf}:${range}`, ttl, () => aliceHistory(inst, tf, range))
      } catch (err) {
        console.error('[history]', err)
      }

      if (!result || !result.candles?.length) {
        // No made-up candles: the chart shows a clear "unavailable" message instead.
        return send(res, 503, { error: 'Live data unavailable: Alice Blue session not connected or not responding. No backup data is shown.', source: 'unavailable', serverTime: Date.now() }, { 'Cache-Control': 'no-store' })
      }
      return send(res, 200, {
        symbol: inst.symbol,
        name: inst.name,
        exchange: inst.exchange,
        timeframe: tf,
        range,
        source: 'aliceblue',
        clamped: result.clamped,
        marketOpen: open,
        serverTime: Date.now(),
        candles: result.candles,
      }, { 'Cache-Control': `public, s-maxage=${Math.floor(ttl / 1000)}, stale-while-revalidate=${Math.floor(ttl / 500)}` })
    }

    if (action === 'search') {
      return send(res, 200, { results: await searchSymbols(q.q) }, { 'Cache-Control': 'public, s-maxage=60' })
    }

    if (action === 'option-expiries') {
      const market = String(q.market || 'NIFTY50')
      if (!optionMarket(market)) return send(res, 400, { error: 'Unknown market' })
      let expiries = []
      try {
        expiries = await getOptionExpiries(market)
      } catch (e) {
        console.error('[option-expiries]', e)
      }
      if (!expiries || !expiries.length) {
        return send(res, 503, { error: 'Live data unavailable: Alice Blue session not connected or not responding. No backup data is shown.', source: 'unavailable', serverTime: Date.now() }, { 'Cache-Control': 'no-store' })
      }
      return send(res, 200, { market, expiries, serverTime: Date.now() }, {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      })
    }

    if (action === 'option-chain') {
      const market = String(q.market || 'NIFTY50')
      if (!optionMarket(market)) return send(res, 400, { error: 'Unknown market' })
      const interval = Number(q.interval) || undefined
      let chain = null
      try {
        chain = await getOptionChain(market, String(q.expiry || '') || undefined, interval)
      } catch (e) {
        console.error('[option-chain]', e)
      }
      if (!chain || !chain.rows || !chain.rows.length) {
        // No made-up OI. The OI page falls back to the admin's saved snapshot.
        return send(res, 503, { error: 'Live data unavailable: Alice Blue session not connected or not responding. No backup data is shown.', source: 'unavailable', serverTime: Date.now() }, { 'Cache-Control': 'no-store' })
      }
      return send(res, 200, {
        market,
        underlying: chain.underlying,
        exchange: chain.exch,
        expiry: chain.expiry,
        expiries: chain.expiries,
        marketOpen: isMarketOpen(),
        serverTime: Date.now(),
        rows: chain.rows,
      }, { 'Cache-Control': 'public, s-maxage=2, stale-while-revalidate=4' })
    }

    if (action === 'oi-meta') {
      // Days, expiries and strikes available for the OI change table.
      const market = oiMarketKey(q.market)
      if (!market) return send(res, 400, { error: 'Unknown market. Use NIFTY50, SENSEX or BANKNIFTY' })
      const today = istDayStr(Math.floor(Date.now() / 1000))
      const day = /^d{4}-d{2}-d{2}$/.test(String(q.date || '')) ? String(q.date) : today
      const days = oiRecordedDays(market)
      let expiries = oiRecordedExpiries(market, day)
      if (day === today) {
        const live = (await getOptionExpiries(market).catch(() => [])).slice(0, OI_EXPIRIES_TO_RECORD)
        expiries = [...new Set([...live, ...expiries])]
      }
      const expiry = expiries.includes(String(q.expiry || '')) ? String(q.expiry) : expiries[0] || null
      const rec = expiry ? loadOiRecord(market, day, expiry) : null
      const all = rec ? oiStrikesOf(rec) : []
      const inst = resolveInstrument(OI_INDEX_SYMBOL[market])
      const prevClose = await indexPrevClose(inst, day).catch(() => null)
      const ref = prevClose || rec?.snaps?.[0]?.spot || null
      return send(res, 200, {
        market, day, today, days, expiries, expiry,
        strikes: all, defaultStrikes: oiDefaultStrikes(all, ref), prevClose,
        snapshots: rec ? rec.snaps.length : 0,
        recordingFrom: days.length ? days[days.length - 1] : null,
      }, { 'Cache-Control': 'no-store' })
    }

    if (action === 'oi-change') {
      const market = oiMarketKey(q.market)
      if (!market) return send(res, 400, { error: 'Unknown market. Use NIFTY50, SENSEX or BANKNIFTY' })
      const day = /^d{4}-d{2}-d{2}$/.test(String(q.date || '')) ? String(q.date) : istDayStr(Math.floor(Date.now() / 1000))
      const expiry = String(q.expiry || '')
      const rec = expiry ? loadOiRecord(market, day, expiry) : null
      const inst = resolveInstrument(OI_INDEX_SYMBOL[market])
      const prevClose = await indexPrevClose(inst, day).catch(() => null)
      if (!rec || !rec.snaps.length) {
        return send(res, 200, { market, day, expiry, rows: [], strikes: [], prevClose, contracts: 0,
          note: 'No OI recorded for this day and expiry yet. The server records every 5 minutes from 09:20 IST while the market is open.' },
        { 'Cache-Control': 'no-store' })
      }
      const all = oiStrikesOf(rec)
      let strikes = String(q.strikes || '').split(',').map(Number).filter((k) => all.includes(k))
      if (!strikes.length) strikes = oiDefaultStrikes(all, prevClose || rec.snaps[0].spot)
      const candles = await indexDayCandles(inst, day).catch(() => [])
      const rows = buildOiRows(rec, strikes, candles, {
        interval: [5, 15, 30, 60].includes(Number(q.interval)) ? Number(q.interval) : 5,
        baseline: q.baseline === 'first' ? 'first' : 'prev',
        positional: q.positional === '1' || q.positional === 'true',
      })
      return send(res, 200, { market, day, expiry, rows, strikes, prevClose, contracts: strikes.length * 2,
        lastSnapshot: rec.snaps[rec.snaps.length - 1].t }, { 'Cache-Control': 'no-store' })
    }

    if (action === 'stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': CORS_ORIGIN,
        'X-Accel-Buffering': 'no',
      })
      res.write(': connected\n\n')
      const symbols = String(q.symbols || 'NIFTY 50').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20)
      const client = { res, symbols }
      sseClients.add(client)
      req.on('close', () => sseClients.delete(client))
      return
    }

    // ------------------------- admin -------------------------
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' })

    let raw = ''
    for await (const chunk of req) raw += chunk
    let body = {}
    try { body = raw ? JSON.parse(raw) : {} } catch { body = {} }

    const admin = await requireAdmin(req)
    if (!admin.ok) return send(res, 403, { success: false, error: admin.error })

    if (action === 'generate-session') {
      if (!apiSecret || !appId) {
        return send(res, 500, { success: false, error: 'ALICE_BLUE_API_SECRET / ALICE_BLUE_APP_ID are not set in the gateway .env file.' })
      }
      const { authCode, userId } = parseAuthInput(body.authCode, String(body.userId || defaultUser || ''))
      if (!authCode) return send(res, 400, { success: false, error: 'authCode is required. Login at the Alice Blue URL and paste the redirect URL or authCode.' })
      if (!userId) return send(res, 400, { success: false, error: 'Client ID is required (set ALICE_BLUE_USER_ID).' })
      const checkSum = crypto.createHash('sha256').update(`${userId}${authCode}${apiSecret}`).digest('hex')
      const r = await aliceFetch(`${ALICE_BASE}/open-api/od/v1/vendor/getUserDetails`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkSum }),
      })
      const data = await r.json().catch(() => null)
      if (!(r.ok && data?.stat === 'Ok' && data?.userSession)) {
        return send(res, 502, {
          success: false,
          error: data?.emsg || `Alice Blue rejected the authCode (HTTP ${r.status}). Auth codes are single-use - log in again for a fresh one.`,
        })
      }
      saveSession({ userId: String(data.clientId || userId).toUpperCase(), userSession: data.userSession, createdAt: Date.now() })
      return send(res, 200, { success: true, userId: data.clientId || userId, createdAt: Date.now() })
    }

    if (action === 'set-session') {
      const userSession = String(body.userSession || '').trim()
      const userId = String(body.userId || defaultUser || '').toUpperCase().trim()
      if (!userSession || !userId) return send(res, 400, { success: false, error: 'userId and userSession are required.' })
      saveSession({ userId, userSession, createdAt: Date.now() })
      return send(res, 200, { success: true })
    }

    if (action === 'disconnect') {
      clearSession()
      return send(res, 200, { success: true })
    }

    if (action === 'diagnostics') {
      const steps = []
      steps.push(apiSecret && appId
        ? { step: 'Server credentials', status: 'success', message: `App ID ${appId} and API secret loaded from the gateway .env.` }
        : { step: 'Server credentials', status: 'error', message: 'Set ALICE_BLUE_APP_ID and ALICE_BLUE_API_SECRET in the gateway .env file.' })
      const myIp = ipAddress || '(not set)'
      steps.push({ step: 'IP whitelist', status: 'warning', message: `This VPS must be whitelisted in the A3 portal. ALICE_BLUE_PUBLIC_IP is ${myIp} - register ${myIp} (or visit https://api.ipify.org from the VPS to confirm its IP).` })
      const s = loadSession()
      if (!s) {
        steps.push({ step: 'Alice Blue session', status: 'error', message: "No session. Use the Broker page to log in and generate today's session." })
      } else if (!sessionUsable(s)) {
        steps.push({ step: 'Alice Blue session', status: 'error', message: `Session expired/invalid ${lastSessionError ? `(${lastSessionError})` : ''}. Generate a new one.` })
      } else {
        steps.push({ step: 'Alice Blue session', status: 'success', message: `Session for ${s.userId} created ${new Date(s.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.` })

        // Raw auth-format probe: shows EXACTLY what Alice Blue replies for each
        // header style, so a 401 is never a mystery again.
        const variants = [
          { name: 'Bearer userId userSession', header: `Bearer ${s.userId} ${s.userSession}` },
          { name: 'Bearer userSession', header: `Bearer ${s.userSession}` },
          { name: 'Bearer userId:userSession', header: `Bearer ${s.userId}:${s.userSession}` },
        ]
        for (const v of variants) {
          let msg = ''
          let status = 'error'
          try {
            const r = await aliceFetch(`${ALICE_BASE}/open-api/od/ChartAPIService/chart/get/multi/ohlc`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: v.header },
              body: JSON.stringify([{ exchange: 'NSE', token: '26000' }]),
            })
            const text = await r.text().catch(() => '')
            msg = `HTTP ${r.status}: ${text.slice(0, 170)}`
            status = r.ok ? 'success' : r.status === 401 || r.status === 403 ? 'error' : 'warning'
          } catch (e) {
            msg = e?.message || 'request failed'
          }
          steps.push({ step: `Auth probe · ${v.name}`, status, message: msg })
        }

        const nifty = resolveInstrument('NIFTY 50')
        const quotes = await aliceQuotes([nifty]).catch(() => [])
        steps.push(quotes.length
          ? { step: 'Live quote (multi-OHLC)', status: 'success', message: `NIFTY 50 LTP ${quotes[0].ltp} received from Alice Blue.` }
          : { step: 'Live quote (multi-OHLC)', status: 'error', message: 'No quote returned. Check IP whitelisting / session.' })
        const now = Math.floor(Date.now() / 1000)
        const m = await aliceHistoryChunk(nifty, '1', now - 6 * 86400, now, s).catch(() => [])
        steps.push(m.length
          ? { step: 'History API (1-minute)', status: 'success', message: `${m.length} minute candles received for NIFTY 50.` }
          : { step: 'History API (1-minute)', status: 'error', message: 'No candles returned from the history endpoint.' })
        const d = await aliceHistoryChunk(nifty, 'D', now - 60 * 86400, now, s).catch(() => [])
        steps.push(d.length
          ? { step: 'History API (daily)', status: 'success', message: `${d.length} daily candles received.` }
          : { step: 'History API (daily)', status: 'warning', message: 'No daily candles returned.' })
      }
      return send(res, 200, { success: !steps.some((x) => x.status === 'error'), diagnostics: steps })
    }

    return send(res, 400, { success: false, error: 'Unknown action' })
  } catch (err) {
    console.error('[gateway]', err)
    return send(res, 500, { success: false, error: err?.message || 'Server error' })
  }
})

server.listen(PORT, () => {
  console.log(`Zonal Edge Alice Blue gateway listening on :${PORT}`)
  console.log(`  market: ${isMarketOpen() ? 'OPEN' : 'closed'} | session: ${sessionUsable(loadSession()) ? 'active' : 'none'}`)
})
