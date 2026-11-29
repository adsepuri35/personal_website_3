import { env } from 'node:process'
import workoutAuth, { workoutPrefix } from '../server/workout-auth.js'
import { workoutBlobStore } from '../server/workout-blob-store.js'

const { WORKOUT_PASSWORD_HASH: passwordHash, BLOB_READ_WRITE_TOKEN: token } = env
const handle = workoutAuth({
  passwordHash,
  logStore: token && workoutBlobStore(token, 'hyperoptimize/workouts.json', () => ({ exercises: [], entries: [] })),
  sessionStore: token && workoutBlobStore(token, 'hyperoptimize/sessions.json', () => ({ sessions: {} })),
  allowOrigin: (url) => url.protocol === 'https:',
  secureCookies: true,
})

export default {
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === workoutPrefix) {
      url.pathname += `/${url.searchParams.get('workoutPath') ?? ''}`
    }
    return handle(request, url)
  },
}
