import { setTimeout as delay } from 'node:timers/promises'
import { BlobError, BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from '@vercel/blob'
import { WorkoutError } from './workout-http.js'

const attempts = 5

function waitForStorage(attempt) {
  return delay(50 * 2 ** attempt + Math.random() * 50)
}

export function workoutBlobStore(token, pathname, empty, client = { get, head, put }) {
  const options = { access: 'private', token }

  async function snapshot() {
    let metadata
    try {
      metadata = await client.head(pathname, { token })
    } catch (error) {
      if (!(error instanceof BlobNotFoundError)) throw error
      return { data: empty(), etag: null }
    }
    if (!metadata.etag) throw new Error('Missing workout storage revision')
    // Use the metadata revision for writes and avoid a compressed or cached representation of the blob.
    const url = new URL(metadata.url)
    url.searchParams.set('revision', metadata.etag)
    const result = await client.get(url.href, {
      ...options, useCache: false, headers: { 'Accept-Encoding': 'identity' },
    })
    if (!result?.stream || result.blob.etag !== metadata.etag) {
      await result?.stream?.cancel()
      return null
    }
    return { data: await new Response(result.stream).json(), etag: metadata.etag }
  }

  async function read() {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) await waitForStorage(attempt - 1)
      const current = await snapshot()
      if (current) return current.data
    }
    console.error('Workout storage could not read a consistent revision', pathname)
    throw new WorkoutError(503, 'Workout storage is temporarily unavailable. Try again in a moment.')
  }

  async function update(change) {
    let snapshotConflicts = 0
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) await waitForStorage(attempt - 1)
      const current = await snapshot()
      if (!current) {
        snapshotConflicts++
        continue
      }
      const { data, etag } = current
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
    console.error('Workout storage write retries exhausted', { pathname, snapshotConflicts })
    throw new WorkoutError(503, 'Workout storage is temporarily unavailable. Try again in a moment.')
  }

  return { read, update }
}
