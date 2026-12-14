import { getDividendsAsOf, getTickerData } from '@/lib/dividendData';

/**
 * Server-rendered "Upcoming distribution" block + live schedule table for ticker calendar blogs.
 * All values come from data/dividends.json (auto-refreshed from Yahoo distribution history).
 * YMYL rules: projected dates are labelled as projections, pay dates are never
 * fabricated, and the official fund page is always the final word.
 */
export default function UpcomingDistribution({ ticker }: { ticker: string }) {
  const symbol = ticker.toUpperCase();
  const t = getTickerData(symbol);
  const asOf = getDividendsAsOf();
  if (!t || !asOf) return null; // Silent degrade — no data, no block.

  const nextDate = t.projectedNext[0];
  // Days counted from the data's as-of date (SSG page, so "from today" would go stale).
  const daysAway = nextDate
    ? Math.max(0, Math.round((Date.parse(nextDate) - Date.parse(asOf)) / 86_400_000))
    : null;
  const recentDesc = t.recent3.slice().reverse();
  const actuals = recentDesc
    .map((r) => `${fmtDate(r.exDate)} · $${r.amount.toFixed(3)}`)
    .join(' / ');
  const upcoming = t.projectedNext.slice(0, 2);

  return (
    <section
      style={{
        border: '1px solid var(--card-border)',
        borderRadius: 12,
        padding: '14px 18px',
        margin: '18px 0 26px',
        background: 'var(--muted)',
        fontSize: '.95rem',
      }}
    >
      <h2 style={{ marginTop: 0, marginBottom: 8, fontSize: '1.15rem' }}>
        Live {symbol} distribution tracker
      </h2>
      <ul style={{ margin: '0 0 12px', paddingLeft: 20, lineHeight: 1.85 }}>
        {nextDate && (
          <li>
            <strong>Next projected ex-dividend date: ~{fmtDate(nextDate)}</strong>
            {daysAway && daysAway > 0 ? ` (about ${daysAway} day${daysAway === 1 ? '' : 's'} after ${fmtDate(asOf)})` : ''}{' '}
            — <em>projected</em> from the {t.cadence} cadence, pending official declaration.
          </li>
        )}
        <li>Recent actual distributions (per share): {actuals}</li>
        {t.ttmYieldPct != null && (
          <li>
            Trailing 12-month distribution yield: ~{t.ttmYieldPct.toFixed(2)}% (at a recent price of $
            {t.price?.toFixed(2)})
          </li>
        )}
      </ul>

      <table style={{ width: '100%', marginTop: 8, marginBottom: 10 }}>
        <thead>
          <tr>
            <th scope="col">Ex-dividend date</th>
            <th scope="col">Amount / share</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {upcoming.map((exDate) => (
            <tr key={`proj-${exDate}`}>
              <td>~{fmtDate(exDate)}</td>
              <td>TBD</td>
              <td>Projected ({t.cadence})</td>
            </tr>
          ))}
          {recentDesc.map((r) => (
            <tr key={`act-${r.exDate}`}>
              <td>{fmtDate(r.exDate)}</td>
              <td>${r.amount.toFixed(3)}</td>
              <td>Actual (declared)</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ margin: '8px 0 0', fontSize: '.8rem', color: 'var(--muted-foreground)' }}>
        Auto-refreshed as of {fmtDate(asOf)} · source: {t.source} · confirm final ex-dates and payouts
        on the official fund page.
      </p>
    </section>
  );
}

function fmtDate(iso: string): string {
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00Z' : ''));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
