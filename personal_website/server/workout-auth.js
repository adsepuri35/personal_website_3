import { Buffer } from 'node:buffer'
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { readJson, WorkoutError, workoutJson } from './workout-http.js'
import workoutLog from './workout-log.js'

const deriveKey = promisify(scrypt)
const sessionSeconds = 8 * 60 * 60
export const workoutPrefix = '/api/workout'

export function validWorkoutHash(passwordHash) {
  return /^[a-f0-9]{32}:[a-f0-9]{64}$/.test(passwordHash ?? '')
}

export default function workoutAuth({ passwordHash, logStore, sessionStore, allowOrigin, secureCookies }) {
  const configured = validWorkoutHash(passwordHash) && logStore && sessionStore
  const [salt, hex] = configured ? passwordHash.split(':') : []
  const hash = configured ? Buffer.from(hex, 'hex') : null
  const cookieName = secureCookies ? '__Host-workout_session' : 'workout_session'
  const cookiePath = secureCookies ? '/' : workoutPrefix
  const handleLog = configured && workoutLog(logStore)
  let attempts = 0
  let resetAt = 0

  function sign(nonce) {
    return createHmac('sha256', hash).update('workout-session:').update(nonce).digest()
  }

  function readToken(request) {
    const cookie = request.headers.get('cookie')?.split(';').map((value) => value.trim())
      .find((value) => value.startsWith(`${cookieName}=`))
    const token = cookie?.slice(cookieName.length + 1)
    const match = /^([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(token ?? '')
    if (!match || !timingSafeEqual(sign(match[1]), Buffer.from(match[2], 'hex'))) return null
    return match[2]
  }

  function sessionCookie(value, maxAge) {
    const secure = secureCookies ? '; Secure' : ''
    return `${cookieName}=${value}; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
  }

  return async function handle(request) {
    try {
      const url = new URL(request.url)
      const { method } = request
      if (!url.pathname.startsWith(`${workoutPrefix}/`)) {
        return workoutJson(404, { error: 'Unknown workout endpoint.' })
      }
      if (!allowOrigin(url) || (method !== 'GET' && request.headers.get('origin') !== url.origin)) {
        return workoutJson(403, { error: 'Invalid request origin.' })
      }
      if (!configured) return workoutJson(503, { error: 'The tracker is unavailable.' })

      const path = url.pathname.slice(workoutPrefix.length)
      const now = Date.now()
      const session = readToken(request)
      if (method === 'POST' && path === '/unlock') {
        const password = (await readJson(request))?.password
        if (typeof password !== 'string' || !password || password.length > 256) {
          return workoutJson(400, { error: 'Enter a valid password.' })
        }
        if (now >= resetAt) {
          attempts = 0
          resetAt = now + 60_000
        }
        if (++attempts > 8) {
          return workoutJson(429, { error: 'Too many attempts. Try again in a minute.' }, {
            'Retry-After': String(Math.ceil((resetAt - now) / 1000)),
          })
        }

        const candidate = await deriveKey(password, salt, 32)
        if (!timingSafeEqual(candidate, hash)) return workoutJson(401, { error: 'Incorrect password. Try again.' })
        const nonce = randomBytes(32).toString('hex')
        const signature = sign(nonce).toString('hex')
        await sessionStore.update(({ sessions }) => {
          for (const [key, expiresAt] of Object.entries(sessions)) {
            if (expiresAt <= now) delete sessions[key]
          }
          if (session) delete sessions[session]
          sessions[signature] = now + sessionSeconds * 1000
        })
        return workoutJson(200, { ok: true }, { 'Set-Cookie': sessionCookie(`${nonce}.${signature}`, sessionSeconds) })
      }

      const authenticated = session && (await sessionStore.read()).sessions[session] > now
      if (method === 'POST' && path === '/lock') {
        if (authenticated) await sessionStore.update(({ sessions }) => delete sessions[session])
        return workoutJson(200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) })
      }
      if (!authenticated) return workoutJson(401, { error: 'Unlock the tracker first.' })
      if (method === 'GET' && path === '/tracker') return workoutJson(200, { ok: true })
      return await handleLog(request, path, url.searchParams)
    } catch (error) {
      if (error instanceof WorkoutError) return workoutJson(error.status, { error: error.message })
      console.error('Workout API request failed', error.name)
      return workoutJson(500, { error: 'The tracker is unavailable.' })
    }
  }
}
