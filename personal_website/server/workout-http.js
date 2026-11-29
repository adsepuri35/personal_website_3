import { Buffer } from 'node:buffer'

export class WorkoutError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function workoutJson(status, body, headers) {
  const response = Response.json(body, { status, headers })
  response.headers.set('Cache-Control', 'no-store')
  return response
}

export async function readJson(request) {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim() !== 'application/json') {
    throw new WorkoutError(415, 'Send a JSON request.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > 8192) throw new WorkoutError(413, 'Request is too large.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new WorkoutError(400, 'Invalid request.')
  }
}
