/**
 * What every response carries before a controller sees the request.
 *
 * Measured on the dev database: the JSON lists are 38–46 KB and the SPA's
 * bundle is 424 KB, and nothing was compressed — an `Accept-Encoding: gzip`
 * that the server ignored on every single response. On the Chennai desk's
 * connection that is the difference between a list that appears and a list
 * that arrives. The same 424 KB is 111 KB brotli.
 *
 * Alongside it: hashed assets were served with `max-age=0` and revalidated on
 * every load, which is the one caching decision a build with content hashes in
 * the filenames makes for free; and Express announced itself with
 * `X-Powered-By` on every response, which is a free fact for somebody
 * fingerprinting the box and of no use to anybody else.
 */

import compression from 'compression'
import helmet from 'helmet'
import type { Request, Response, NextFunction, RequestHandler } from 'express'

/**
 * A year for anything with a content hash in its name, nothing for the two
 * files that do not have one.
 *
 * `index.html` is the map to everything else: cache it and a deploy reaches
 * nobody until their browser feels like asking. The hashed files under
 * `/assets/` can never change under a given name, which is the whole point of
 * the hash.
 */
export const STATIC_MAX_AGE = '1y'

/**
 * Vite writes `index-C5nHj8ns.js`: the hash follows a dash, not a dot. The
 * first version of this looked for `name.HASH.ext`, matched nothing, and left
 * every asset revalidating exactly as before — caught by reading the server's
 * own response headers rather than by the test, which asserted the function.
 */
const HASHED = /\/assets\/.+-[0-9a-zA-Z_-]{8,}\.(js|css|woff2?|png|svg|jpg|webp)$/

export function staticHeaders(res: Response, path: string): void {
  if (HASHED.test(path.replace(/\\/g, '/'))) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    return
  }
  res.setHeader('Cache-Control', 'no-cache')
}

/**
 * Every API GET is somebody's own data.
 *
 * `no-cache` rather than `no-store`: the response may sit in the browser's
 * cache, and Express's weak ETag then turns a repeat into a 304 with no body
 * — which is most of the saving with none of the risk. `private` keeps it out
 * of anything shared in between.
 */
export function apiCacheHeaders(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' && req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Vary', 'x-dims-dev-user')
  }
  next()
}

/**
 * How long the server spent on a request, as `Server-Timing: app;dur=…`.
 *
 * UAT is where performance is measured (28-Sep-2026), and from India a request
 * spends more time on the wire to West US than in the server: without this a
 * browser's timings cannot tell the two apart. The header is written as the
 * response's head goes out, so it counts the handler and the database and
 * not the transfer. Same origin, so the browser exposes it to the page.
 */
export const serverTiming: RequestHandler = (_request, response, next) => {
  const started = process.hrtime.bigint()
  const writeHead = response.writeHead
  response.writeHead = function timed(this: typeof response, ...args: Parameters<typeof writeHead>) {
    if (!this.headersSent && !this.getHeader('Server-Timing')) {
      const ms = Number(process.hrtime.bigint() - started) / 1e6
      this.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`)
    }
    return writeHead.apply(this, args)
  } as typeof writeHead
  next()
}

/**
 * Brotli where the client takes it, gzip otherwise, and nothing under a
 * kilobyte — below that the header costs more than the saving.
 */
export function compressionMiddleware(): RequestHandler {
  return compression({ threshold: 1024, level: 6 })
}

/**
 * The security headers, minus the ones that would break the app.
 *
 * `style-src 'unsafe-inline'` stays because the screens still carry inline
 * style objects; phase F6 takes those to classes and it can be removed then.
 * `crossOriginEmbedderPolicy` is off because the paper viewer renders an
 * attachment in an iframe and COEP would need a header on every one of them.
 */
export function securityMiddleware(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        frameSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    // A paper is served from this origin and shown in an iframe on this origin.
    crossOriginResourcePolicy: { policy: 'same-origin' },
  })
}
