import 'reflect-metadata'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Logger, ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import {
  apiCacheHeaders,
  compressionMiddleware,
  securityMiddleware,
  serverTiming,
  STATIC_MAX_AGE,
  staticHeaders,
} from './common/http'
import { isOpenAccess } from './common/identity'
import { originOf, readSpaShell } from './common/spa'
import { StorageService } from './infrastructure/storage.service'

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false })
  const logger = new Logger('bootstrap')

  /*
   * Before anything else, because a response that has already been written
   * cannot be compressed and a header set after the body has gone is a header
   * nobody sees.
   */
  app.getHttpAdapter().getInstance().disable('x-powered-by')
  // App Service terminates TLS, so the client's protocol and address arrive in
  // headers; without this every request looks like plain http from the proxy.
  app.set('trust proxy', 1)
  // First, so it counts everything the server does for the request.
  app.use(serverTiming)
  app.use(securityMiddleware())
  app.use(compressionMiddleware())
  app.use(apiCacheHeaders)

  // /health sits outside the prefix because that is the path App Service
  // probes and the path every other Acme app on this subscription uses.
  // /approve sits outside it because that is the path printed in approval
  // emails — a person's thumb on a phone, not an API client.
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // A field the API does not know about is a client that thinks it is
      // talking to a different version. Fail loudly rather than ignore it.
      forbidNonWhitelisted: true,
      transform: true,
    }),
  )

  /*
   * One App Service serves both halves, matching how Sample Ordering is
   * deployed: the API under /api, the built SPA everywhere else. Same origin,
   * so there is no CORS in a deployed environment and no second hostname to
   * get through a firewall review.
   *
   * Two layouts are legitimate. In the Azure artefact `public/` sits beside
   * `dist/`, which is the first candidate. In the repository the SPA builds to
   * the root `public/`, three levels up from `src/Dims.Api/dist` — and being
   * able to run the deployed shape locally, one origin serving both halves, is
   * how a same-origin bug gets found before it reaches UAT rather than after.
   */
  const spaRoot =
    process.env.SPA_ROOT ??
    [join(__dirname, '..', 'public'), join(__dirname, '..', '..', '..', 'public')].find((candidate) =>
      existsSync(candidate),
    ) ??
    join(__dirname, '..', 'public')

  if (existsSync(spaRoot)) {
    // `index: false`: the root is the SPA's page like every other address, served below with
    // this environment's own address written in, for the link previews (common/spa.ts).
    app.useStaticAssets(spaRoot, { maxAge: STATIC_MAX_AGE, setHeaders: staticHeaders, index: false })
    const shell = readSpaShell(join(spaRoot, 'index.html'))
    // Client-side routing: anything that is not /api, not /approve (the
    // emailed decision page the API itself renders) and not a real file is
    // the SPA's own concern, so hand it index.html and let it route.
    app.use(
      (
        req: { path: string; protocol: string; get: (name: string) => string | undefined },
        res: { setHeader: (name: string, value: string) => void; type: (t: string) => { send: (body: string) => void } },
        next: () => void,
      ) => {
        if (
          req.path.startsWith('/api') ||
          req.path === '/health' ||
          req.path === '/approve' ||
          req.path.includes('.')
        )
          return next()
        res.setHeader('Cache-Control', 'no-cache')
        res.type('html').send(shell(originOf(process.env.APP_BASE_URL, req.protocol, req.get('host'))))
      },
    )
    logger.log(`Serving the SPA from ${spaRoot}`)
  } else {
    logger.warn(`No SPA build found at ${spaRoot} — serving the API only`)
  }

  // Worth a line at startup: a database that knows about documents this
  // environment's blob store does not hold is a normal state after a restore,
  // and it is the first thing to check when one of them will not open.
  logger.log(`Documents are read from ${app.get(StorageService).storageRoot}`)

  // In development the SPA runs on its own Vite port. In every deployed
  // environment it is same-origin, so no cross-origin allowance exists there.
  if (process.env.NODE_ENV !== 'production') {
    app.enableCors({ origin: true, credentials: true })
  }

  if (isOpenAccess() && process.env.NODE_ENV === 'production') {
    logger.warn(
      'AUTH_MODE=open — this environment is running WITHOUT sign-in. ' +
        'Anyone who can reach it can act as any persona. Intended for UAT only; ' +
        'remove the AUTH_MODE app setting to hand identity back to Easy Auth.',
    )
  }

  const port = Number(process.env.PORT) || 3001
  await app.listen(port, '0.0.0.0')
  logger.log(`DIMS API listening on ${port}`)
}

void bootstrap()
