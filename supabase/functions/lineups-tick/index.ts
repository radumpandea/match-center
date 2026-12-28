// Edge Function: starts the "Fetch Confirmed Lineups" workflow on time.
//
// Called by pg_cron every 5 minutes (supabase/lineups-cron.sql; no user, so verify_jwt = false in config.toml).
// It reads the published fixtures list and packs, and only when a match is inside the line-up window and still has no
// confirmed eleven does it ask the database to dispatch the workflow. The GitHub token never leaves the database
// (Vault), and mc_dispatch_lineups() refuses a second dispatch within 4 minutes, so calling this by hand costs nothing.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { lineupsTick } from '../_shared/lineup-due.mjs';

const SITE = 'https://gatademeci.com/';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function getJSON(path: string) {
  try {
    const res = await fetch(`${SITE}${path}?t=${Date.now()}`, { headers: { Accept: 'application/json' } });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

Deno.serve(async (_req: Request) => {
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const dispatch = async (slugs: string[]) => {
    const r = await sb.rpc('mc_dispatch_lineups', { p_slugs: slugs.join(',') });
    return r.error ? { ok: false, reason: r.error.message } : r.data;
  };
  try {
    return json(await lineupsTick({ now: Date.now(), getJSON, dispatch }));
  } catch (e) {
    return json({ error: String(e).slice(0, 200) }, 500);
  }
});
