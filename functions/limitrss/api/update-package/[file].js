import {loadManifest} from '../../../_lib/downloads.js';
import {cnbWindowsInstallerUrl} from '../../../../limitrss/src/downloads.mjs';

export async function onRequestGet(context) {
  const {request, params: {file}} = context;
  const started = Date.now();
  const controller = new AbortController();
  let timer;
  try {
    const manifest = await loadManifest(context);
    const url = cnbWindowsInstallerUrl(manifest, file);
    if (!url) return new Response(null, {status: 404});

    timer = setTimeout(() => controller.abort(), 12_000);
    const upstream = await fetch(url, {
      headers: {'Accept-Encoding': 'identity'},
      signal: controller.signal,
    });
    const type = upstream.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    const disposition = upstream.headers.get('Content-Disposition');
    if (upstream.status !== 200 ||
        !['application/vnd.microsoft.portable-executable', 'application/octet-stream'].includes(type) ||
        !/^attachment(?:;|$)/i.test(disposition ?? '')) {
      await upstream.body?.cancel();
      throw new Error(`Unexpected installer response (HTTP ${upstream.status})`);
    }

    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${file}"`,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    let body = upstream.body;
    const length = Number(upstream.headers.get('Content-Length'));
    if (request.method === 'HEAD') {
      // CNB signs the redirected URL for GET, so cancel the body after reading the headers.
      await body?.cancel();
      body = null;
    } else if (body && Number.isSafeInteger(length) && length > 0 &&
        !upstream.headers.has('Content-Encoding') && typeof FixedLengthStream !== 'undefined') {
      const {readable, writable} = new FixedLengthStream(length);
      context.waitUntil(body.pipeTo(writable).catch(() => {
        console.warn(JSON.stringify({event: 'downloads.windows_compatibility', result: 'stream_failed', elapsedMs: Date.now() - started}));
      }));
      body = readable;
    }
    console.info(JSON.stringify({event: 'downloads.windows_compatibility', result: 'ready', elapsedMs: Date.now() - started}));
    return new Response(body, {headers});
  } catch (error) {
    console.warn(JSON.stringify({event: 'downloads.windows_compatibility', result: 'failed',
      failureType: error.name, elapsedMs: Date.now() - started}));
    return new Response(null, {status: 502});
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestHead = onRequestGet;
