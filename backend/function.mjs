/**
 * BeePack's online server: the same Express API, run as a Neon Function
 * (declared in neon.ts, deployed with `neon deploy --env .env.deploy`).
 *
 * Neon Functions take web-standard requests (`fetch(request) -> Response`);
 * light-my-request hands each one to the Express app in memory, so every
 * route, check and test of the normal server applies unchanged.
 */
import './function-env.mjs'; // must come first
import inject from 'light-my-request';
import server from './server.js';

const { app, startBackgroundWork } = server;

const BODYLESS = new Set(['GET', 'HEAD']);

export default {
  async fetch(request) {
    startBackgroundWork();

    const url = new URL(request.url);
    const headers = {};
    request.headers.forEach((value, key) => { headers[key] = value; });
    const payload = BODYLESS.has(request.method) ? undefined : Buffer.from(await request.arrayBuffer());
    const forwardedFor = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();

    const res = await inject(app, {
      method: request.method,
      url: url.pathname + url.search,
      headers,
      payload,
      remoteAddress: forwardedFor || '0.0.0.0'
    });

    const out = new Headers();
    for (const [key, value] of Object.entries(res.headers)) {
      if (value === undefined || value === null) continue;
      // Content-Length is recalculated for the body below
      if (key.toLowerCase() === 'content-length' || key.toLowerCase() === 'transfer-encoding') continue;
      if (Array.isArray(value)) value.forEach((v) => out.append(key, String(v)));
      else out.set(key, String(value));
    }
    const noBody = request.method === 'HEAD' || res.statusCode === 204 || res.statusCode === 304;
    return new Response(noBody ? null : res.rawPayload, { status: res.statusCode, headers: out });
  }
};
