import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { existsSync } from 'node:fs';
import ipaddr from 'ipaddr.js';
import { chromium } from 'playwright-core';

// Every browser request is fetched here with a validated, pinned DNS address.
// Chromium never connects to a reference site directly.
export async function fetchPublicResource(rawUrl: string): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) throw new Error('Only public HTTP and HTTPS URLs are supported.');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => {
    try { return ipaddr.process(address).range() !== 'unicast'; } catch { return true; }
  })) throw new Error('The URL must point to a public website.');
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      family: address.family,
      lookup: (_host, _options, callback) => callback(null, address.address, address.family as 4 | 6),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; Crossbreed/1.0)', accept: '*/*' },
      timeout: 8000,
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 5 * 1024 * 1024) response.destroy(new Error('Resource is too large.'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        const headers: Record<string, string> = {};
        for (const name of ['content-type', 'location', 'content-encoding']) {
          const value = response.headers[name];
          if (typeof value === 'string') headers[name] = value;
        }
        resolve({ status: response.statusCode ?? 502, headers, body: Buffer.concat(chunks) });
      });
    });
    request.on('timeout', () => request.destroy(new Error('Website request timed out.')));
    request.on('error', reject);
  });
}

export async function captureWebsite(url: string): Promise<Buffer> {
  // Validate before starting Chromium, including DNS resolution.
  const initial = await fetchPublicResource(url);
  const navigationTimeoutMs = Math.max(5_000, Math.min(60_000, Number(process.env.CAPTURE_NAVIGATION_TIMEOUT_MS) || 30_000));
  const executablePath = process.env.CHROMIUM_PATH || ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
  if (!executablePath) throw new Error('Chromium is not installed.');
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block', acceptDownloads: false });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    const page = await context.newPage();
    let requests = 0;
    let first = true;
    await page.route('**/*', async (route) => {
      const request = route.request();
      if (request.method() !== 'GET' || ++requests > 100) return route.abort();
      try {
        const result = first && request.url() === url ? initial : await fetchPublicResource(request.url());
        first = false;
        await route.fulfill({ status: result.status, headers: result.headers, body: result.body });
      } catch { await route.abort(); }
    });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
    if (!response || response.status() >= 400) throw new Error('The website could not be opened.');
    await page.waitForTimeout(1200);
    return await page.screenshot({ type: 'png', timeout: 10000 });
  } finally { await browser.close(); }
}
