import assert from 'node:assert/strict'
import { scryptSync } from 'node:crypto'
import { test } from 'node:test'
import { BlobError, BlobPreconditionFailedError } from '@vercel/blob'
import workoutAuth from '../server/workout-auth.js'
import { workoutBlobStore } from '../server/workout-blob-store.js'

const origin = 'https://example.test'
const password = 'workout-test-password'
const salt = '1234'.repeat(8)
const passwordHash = `${salt}:${scryptSync(password, salt, 32).toString('hex')}`

function blobFixture() {
  const objects = new Map()
  let revision = 0
  return {
    async get(path, options) {
      assert.equal(options.access, 'private')
      assert.equal(options.useCache, false)
      const blob = objects.get(path)
      return blob && { stream: new Response(blob.body).body, blob }
    },
    async put(path, body, options) {
      assert.equal(options.access, 'private')
      const current = objects.get(path)
      if (current && !options.allowOverwrite) throw new BlobError('Blob already exists')
      if (current?.etag !== options.ifMatch) throw new BlobPreconditionFailedError()
      objects.set(path, { body, etag: String(++revision) })
    },
  }
}

function request(path, { method = 'GET', cookie, body, source = origin } = {}) {
  return new Request(`${origin}/api/workout${path}`, {
    method,
    headers: {
      origin: source,
      ...(cookie && { cookie }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  })
}

test('production sessions and workouts persist across instances, and logout revokes the session', async () => {
  const client = blobFixture()
  const createHandler = () => workoutAuth({
    passwordHash,
    logStore: workoutBlobStore('test-token', 'workouts', () => ({ exercises: [], entries: [] }), client),
    sessionStore: workoutBlobStore('test-token', 'sessions', () => ({ sessions: {} }), client),
    allowOrigin: (url) => url.protocol === 'https:',
    secureCookies: true,
  })
  const first = createHandler()
  const second = createHandler()
  assert.equal((await first(request('/analytics'))).status, 401)
  assert.equal((await first(request('/unlock', {
    method: 'POST', body: { password }, source: 'https://other.example.test',
  }))).status, 403)

  const login = await first(request('/unlock', { method: 'POST', body: { password } }))
  assert.equal(login.status, 200)
  const setCookie = login.headers.get('set-cookie')
  assert.match(setCookie, /^__Host-workout_session=.+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/)
  const cookie = setCookie.split(';', 1)[0]
  assert.notEqual((await second(request('/analytics', { cookie: `${cookie.slice(0, -1)}z` }))).status, 200)

  const exercise = await second(request('/exercises', {
    method: 'POST', cookie, body: { name: 'Overhead press', group: 'Shoulders' },
  }))
  assert.equal(exercise.status, 201)
  const { id } = await exercise.json()
  const workout = await second(request('/log', {
    method: 'POST', cookie, body: { exerciseId: id, day: '2026-11-28', weight: 70 },
  }))
  assert.equal(workout.status, 201)
  const entryPath = `/log/${(await workout.json()).id}`
  assert.equal((await second(request(`${entryPath}/set`, {
    method: 'POST', cookie, body: { weight: 75 },
  }))).status, 200)
  assert.equal((await first(request(entryPath, {
    method: 'PATCH', cookie, body: { setNumber: 2, weight: 80 },
  }))).status, 200)
  const analytics = await first(request('/analytics', { cookie }))
  assert.equal(analytics.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await analytics.json(), [{
    id, name: 'Overhead press', group: 'Shoulders', days: [{ day: '2026-11-28', weight: 80 }],
  }])
  assert.equal((await second(request(entryPath, { method: 'DELETE', cookie }))).status, 200)
  assert.deepEqual(await (await first(request('/analytics', { cookie }))).json(), [])
  assert.equal((await second(request('/lock', { method: 'POST', cookie }))).status, 200)
  assert.equal((await first(request('/analytics', { cookie }))).status, 401)
})

test('concurrent workouts retain both changes after a write conflict', async () => {
  const client = blobFixture()
  const first = workoutBlobStore('test-token', 'counter', () => ({ entries: [] }), client)
  const second = workoutBlobStore('test-token', 'counter', () => ({ entries: [] }), client)
  await Promise.all([
    first.update(({ entries }) => entries.push('first')),
    second.update(({ entries }) => entries.push('second')),
  ])
  await Promise.all([
    first.update(({ entries }) => entries.push('third')),
    second.update(({ entries }) => entries.push('fourth')),
  ])
  assert.deepEqual((await first.read()).entries.sort(), ['first', 'fourth', 'second', 'third'])
})
