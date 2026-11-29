import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import workoutLog, { readJson } from './workout-log.js'

const deriveKey = promisify(scrypt)
const sessionSeconds = 8 * 60 * 60
const cookieName = 'workout_session'

export default function workoutAuth(passwordHash, workoutFile) {
  const [salt, hex] = (passwordHash || '').split(':')
  const validConfig = /^[a-f0-9]{32}$/.test(salt) && /^[a-f0-9]{64}$/.test(hex)
  const sessions = new Map()
  const handleLog = workoutLog(workoutFile)
  let attempts = 0
  let resetAt = 0

  function reply(res, status, body) {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }

  function setSessionCookie(req, res, value, maxAge) {
    const secure = req.socket.encrypted ? '; Secure' : ''
    res.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/api/workout; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`)
  }

  return {
    name: 'local-workout-auth',
    configureServer(server) {
      server.middlewares.use('/api/workout', async (req, res) => {
        try {
          const { method, headers } = req
          const url = new URL(req.url, 'http://localhost')
          const path = url.pathname
          const now = Date.now()
          const token = headers.cookie?.match(/(?:^|;\s*)workout_session=([a-f0-9]{64})(?:;|$)/)?.[1]
          for (const [key, expiresAt] of sessions) {
            if (expiresAt <= now) sessions.delete(key)
          }

          if (method === 'GET' && path === '/tracker') {
            if (!sessions.has(token)) return reply(res, 401, { error: 'Unlock the tracker first.' })
            return reply(res, 200, { message: 'You’re in. The workout tracker will go here.' })
          }

          const protocol = req.socket.encrypted ? 'https' : 'http'
          if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(headers.host) ||
              (method !== 'GET' && headers.origin !== `${protocol}://${headers.host}`)) {
            return reply(res, 403, { error: 'Invalid request origin.' })
          }

          if (method !== 'POST' || !['/unlock', '/lock'].includes(path)) {
            if (!sessions.has(token)) return reply(res, 401, { error: 'Unlock the tracker first.' })
            return await handleLog(req, url, res, reply)
          }

          if (path === '/lock') {
            sessions.delete(token)
            setSessionCookie(req, res, '', 0)
            return reply(res, 200, { ok: true })
          }

          if (!validConfig) return reply(res, 503, { error: 'Set up the local workout password first.' })
          if (now >= resetAt) {
            attempts = 0
            resetAt = now + 60_000
          }
          if (++attempts > 8) {
            res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000))
            return reply(res, 429, { error: 'Too many attempts. Try again in a minute.' })
          }

          const password = (await readJson(req))?.password
          if (typeof password !== 'string') return reply(res, 400, { error: 'Enter a password.' })
          const candidate = await deriveKey(password, salt, 32)
          if (!timingSafeEqual(candidate, Buffer.from(hex, 'hex'))) {
            return reply(res, 401, { error: 'Incorrect password. Try again.' })
          }

          sessions.delete(token)
          const session = randomBytes(32).toString('hex')
          sessions.set(session, Date.now() + sessionSeconds * 1000)
          setSessionCookie(req, res, session, sessionSeconds)
          return reply(res, 200, { ok: true })
        } catch (error) {
          if (error.status) return reply(res, error.status, { error: error.message })
          return reply(res, 500, { error: 'The tracker is unavailable.' })
        }
      })
    },
  }
}
