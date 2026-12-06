-- The weekly funnel per channel (funnel analytics spec §6) from Umami's database: visits (a visit's channel is its first
-- pageview's utm_source, else its external referrer's host, else direct: the rule of server/internal/identity/attribution),
-- then the server's goals by their `channel` event data, and the net revenue of paid and refund per currency.
--
--   psql -d umami -v domain=todopia.app -v from=2026-12-07 -v to=2026-12-13 -f deploy/funnel-report.sql   (to: inclusive)
--
-- Run by scripts/funnel-report.sh (production over ssh, or --local on the dev stand). Read-only.
\pset footer off
WITH site AS (
  SELECT website_id FROM website WHERE domain = :'domain' AND deleted_at IS NULL ORDER BY created_at LIMIT 1
),
span AS (
  SELECT (:'from')::date::timestamptz AS lo, ((:'to')::date + 1)::timestamptz AS hi
),
first_view AS (
  SELECT DISTINCT ON (e.visit_id) e.visit_id, e.utm_source, e.referrer_domain
  FROM website_event e, site, span
  WHERE e.website_id = site.website_id AND e.event_type = 1 AND e.created_at >= span.lo AND e.created_at < span.hi
  ORDER BY e.visit_id, e.created_at
),
visits AS (
  SELECT CASE
           WHEN nullif(btrim(utm_source), '') IS NOT NULL
             THEN left(regexp_replace(lower(btrim(utm_source)), '[^a-z0-9._-]', '-', 'g'), 64)
           WHEN nullif(referrer_domain, '') IS NOT NULL AND regexp_replace(lower(referrer_domain), '^www\.', '') <> :'domain'
             THEN regexp_replace(lower(referrer_domain), '^www\.', '')
           ELSE 'direct'
         END AS channel,
         count(*) AS visits
  FROM first_view
  GROUP BY 1
),
goals AS (
  SELECT d.string_value AS channel,
         count(*) FILTER (WHERE e.event_name = 'signup') AS signups,
         count(*) FILTER (WHERE e.event_name = 'activated') AS activated,
         count(*) FILTER (WHERE e.event_name = 'checkout') AS checkouts,
         count(*) FILTER (WHERE e.event_name = 'paid') AS paid,
         count(*) FILTER (WHERE e.event_name = 'refund') AS refunds
  FROM website_event e
  JOIN event_data d ON d.website_event_id = e.event_id AND d.data_key = 'channel'
  CROSS JOIN site CROSS JOIN span
  WHERE e.website_id = site.website_id AND e.event_type = 2 AND e.created_at >= span.lo AND e.created_at < span.hi
  GROUP BY 1
),
money AS (
  SELECT channel, string_agg(net || ' ' || currency, ', ' ORDER BY currency) AS net_revenue
  FROM (
    SELECT d.string_value AS channel, r.currency, sum(r.revenue)::numeric(19, 2) AS net
    FROM revenue r
    JOIN event_data d ON d.website_event_id = r.event_id AND d.data_key = 'channel'
    CROSS JOIN site CROSS JOIN span
    WHERE r.website_id = site.website_id AND r.created_at >= span.lo AND r.created_at < span.hi
    GROUP BY 1, 2
  ) per_currency
  GROUP BY 1
)
SELECT coalesce(v.channel, g.channel) AS channel,
       coalesce(v.visits, 0) AS visits,
       coalesce(g.signups, 0) AS signups,
       coalesce(g.activated, 0) AS activated,
       coalesce(g.checkouts, 0) AS checkouts,
       coalesce(g.paid, 0) AS paid,
       coalesce(g.refunds, 0) AS refunds,
       coalesce(m.net_revenue, '') AS net_revenue
FROM visits v
FULL JOIN goals g ON g.channel = v.channel
LEFT JOIN money m ON m.channel = coalesce(v.channel, g.channel)
ORDER BY visits DESC, signups DESC, channel;
