import { Readable } from 'node:stream'
import workoutAuth, { workoutPrefix } from './workout-auth.js'
import { workoutFileStore } from './workout-file-store.js'

export default function workoutVite(passwordHash, workoutFile) {
  const data = { sessions: {} }
  const handler = workoutAuth({
    passwordHash,
    logStore: workoutFileStore(workoutFile),
    sessionStore: {
      read: async () => data,
      update: async (change) => change(data),
    },
    allowOrigin: (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
    secureCookies: false,
  })

  return {
    name: 'local-workout-auth',
    configureServer(server) {
      server.middlewares.use(workoutPrefix, async (incoming, outgoing, next) => {
        try {
          const protocol = incoming.socket.encrypted ? 'https' : 'http'
          const url = new URL(`${protocol}://${incoming.headers.host}${workoutPrefix}${incoming.url}`)
          const hasBody = !['GET', 'HEAD'].includes(incoming.method)
          const response = await handler(new Request(url, {
            method: incoming.method,
            headers: incoming.headers,
            ...(hasBody && { body: Readable.toWeb(incoming), duplex: 'half' }),
          }))
          outgoing.writeHead(response.status, Object.fromEntries(response.headers))
          outgoing.end(await response.text())
        } catch (error) {
          next(error)
        }
      })
    },
  }
}
