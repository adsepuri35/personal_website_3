import { BlobError, BlobPreconditionFailedError, get, put } from '@vercel/blob'
import { WorkoutError } from './workout-http.js'

export function workoutBlobStore(token, pathname, empty, client = { get, put }) {
  const options = { access: 'private', token }

  async function snapshot() {
    const result = await client.get(pathname, { ...options, useCache: false })
    if (!result) return { data: empty(), etag: null }
    if (!result.stream || !result.blob.etag) throw new Error('Unreadable workout storage')
    return { data: await new Response(result.stream).json(), etag: result.blob.etag }
  }

  async function read() {
    return (await snapshot()).data
  }

  async function update(change) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, etag } = await snapshot()
      const output = change(data)
      try {
        await client.put(pathname, JSON.stringify(data), {
          ...options,
          contentType: 'application/json',
          allowOverwrite: Boolean(etag),
          ...(etag && { ifMatch: etag }),
        })
        return output
      } catch (error) {
        const createdConcurrently = !etag && error instanceof BlobError && /already exists/i.test(error.message)
        if (!(error instanceof BlobPreconditionFailedError) && !createdConcurrently) throw error
      }
    }
    throw new WorkoutError(409, 'The tracker was updated elsewhere. Please try again.')
  }

  return { read, update }
}
