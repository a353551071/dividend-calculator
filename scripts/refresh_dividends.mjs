#!/usr/bin/env node
/**
 * Fetch recent 1y dividend history & price from Yahoo Finance chart API for
 * core ETFs and update data/dividends.json when changed.
 *
 * Self-contained Node script (zero third-party runtime deps) designed for
 * GitHub Actions (direct) and local execution (honors HTTPS_PROXY / KW_PROXY via curl fallback).
 *
 * Usage:
 *   node scripts/refresh_dividends.mjs [--dry-run] [--tickers JEPI SCHD QQQI JEPQ]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_TICKERS = ['JEPI', 'SCHD', 'QQQI', 'JEPQ'];
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function toIsoDate(tsSec) {
  return new Date(tsSec * 1000).toISOString().slice(0, 10);
}

/** Median interval in seconds across the most recent distributions. */
export function computeCadenceGap(items) {
  if (!Array.isArray(items) || items.length < 2) return null;
  const recent = items.slice(-6);
  const gaps = [];
  for (let i = 0; i < recent.length - 1; i++) {
    const diff = recent[i + 1].ts - recent[i].ts;
    if (diff > 0) gaps.push(diff);
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

export function computeCadenceLabel(gapSec) {
  const days = gapSec / 86400;
  if (days < 40) return 'monthly';
  if (days < 100) return 'quarterly';
  return 'annual';
}

function nextYearTs(tsSec) {
  const d = new Date(tsSec * 1000);
  const year = d.getUTCFullYear() + 1;
  const month = d.getUTCMonth();
  let day = d.getUTCDate();
  if (month === 1 && day === 29) day = 28;
  return Math.floor(Date.UTC(year, month, day) / 1000);
}

/**
 * Project next `n` ex-dividend timestamps.
 * For quarterly ETFs (80–100d gap), anchor to the prior year's same-phase date
 * within guess ± 45 days so Q4's shorter ~11-week gap is preserved.
 */
export function projectNextDates(items, gapSec, n = 3) {
  const isQuarterly = gapSec >= 80 * 86400 && gapSec <= 100 * 86400;
  if (!isQuarterly) {
    return Array.from({ length: n }, (_, i) => items[items.length - 1].ts + gapSec * (i + 1));
  }
  const out = [];
  let cur = items[items.length - 1].ts;
  for (let i = 0; i < n; i++) {
    const guess = cur + gapSec;
    const candidates = items
      .filter((it) => Math.abs(nextYearTs(it.ts) - guess) <= 45 * 86400)
      .map((it) => it.ts);
    cur = candidates.length > 0 ? nextYearTs(Math.max(...candidates)) : guess;
    out.push(cur);
  }
  return out;
}

export function buildTickerEntry(items, price, nowSec) {
  const sorted = [...items].filter((it) => it.ts > 0).sort((a, b) => a.ts - b.ts);
  if (sorted.length < 2) {
    throw new Error('Insufficient dividend history');
  }
  const gap = computeCadenceGap(sorted);
  if (!gap) {
    throw new Error('Could not derive distribution cadence');
  }
  const last = sorted[sorted.length - 1];
  const cutoff = nowSec - 365 * 86400;
  const ttmSum = sorted.filter((it) => it.ts >= cutoff).reduce((acc, it) => acc + it.amount, 0);
  const ttmYieldPct =
    typeof price === 'number' && price > 0 ? Number(((ttmSum / price) * 100).toFixed(2)) : null;
  const projected = projectNextDates(sorted, gap, 3);

  return {
    cadence: computeCadenceLabel(gap),
    cadenceDays: Math.floor(gap / 86400),
    lastExDate: toIsoDate(last.ts),
    lastAmount: Number(last.amount.toFixed(3)),
    recent3: sorted.slice(-3).map((it) => ({
      exDate: toIsoDate(it.ts),
      amount: Number(it.amount.toFixed(3)),
    })),
    projectedNext: projected.map(toIsoDate),
    price: typeof price === 'number' ? Number(price.toFixed(2)) : null,
    ttmYieldPct,
    source: 'Yahoo chart?events=div',
  };
}

async function fetchChartJson(ticker) {
  const url = `${YAHOO_CHART}/${encodeURIComponent(ticker)}?range=1y&interval=1d&events=div`;
  const proxy =
    process.env.KW_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || '';

  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (resp.ok) {
      return await resp.json();
    }
    throw new Error(`HTTP ${resp.status}`);
  } catch (err) {
    if (proxy && proxy !== 'direct') {
      const raw = execFileSync(
        'curl',
        ['-sS', '-m', '20', '-x', proxy, '-A', USER_AGENT, '-H', 'Accept: application/json', url],
        { encoding: 'utf-8' }
      );
      return JSON.parse(raw);
    }
    throw err;
  }
}

async function fetchTickerEntry(ticker, nowSec) {
  const payload = await fetchChartJson(ticker);
  const result = payload?.chart?.result?.[0];
  if (!result) throw new Error(`No chart result for ${ticker}`);
  const divsObj = result.events?.dividends || {};
  const items = Object.values(divsObj)
    .map((v) => ({ ts: Number(v?.date || 0), amount: Number(v?.amount || 0) }))
    .filter((it) => Number.isFinite(it.ts) && it.ts > 0 && Number.isFinite(it.amount));
  const price = result.meta?.regularMarketPrice;
  return buildTickerEntry(items, price, nowSec);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const tickersIdx = args.indexOf('--tickers');
  const tickers =
    tickersIdx !== -1 && args[tickersIdx + 1]
      ? args.slice(tickersIdx + 1).filter((a) => !a.startsWith('-')).map((s) => s.toUpperCase())
      : DEFAULT_TICKERS;

  const now = new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const asOf = now.toISOString().slice(0, 10);
  const output = { asOf, tickers: {} };

  for (const sym of tickers) {
    const entry = await fetchTickerEntry(sym, nowSec);
    output.tickers[sym] = entry;
    console.log(
      `${sym}: ${entry.cadence} last=${entry.lastExDate} $${entry.lastAmount.toFixed(3)} next~${entry.projectedNext[0]} TTM=${entry.ttmYieldPct ?? 'n/a'}%`
    );
  }

  const nextJson = JSON.stringify(output, null, 2) + '\n';
  if (dryRun) {
    console.log(nextJson);
    return;
  }

  const __dirname = dirname(fileURLToPath(import.meta.url));
  const outPath = join(__dirname, '..', 'data', 'dividends.json');
  mkdirSync(dirname(outPath), { recursive: true });
  const prevJson = existsSync(outPath) ? readFileSync(outPath, 'utf-8') : null;
  if (prevJson === nextJson) {
    console.log('dividends.json unchanged.');
    return;
  }
  writeFileSync(outPath, nextJson, 'utf-8');
  console.log(`Updated ${outPath} (asOf=${asOf}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`refresh_dividends failed: ${err?.message || err}`);
    process.exit(1);
  });
}
