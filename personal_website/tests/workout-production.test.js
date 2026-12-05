import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID, scryptSync } from 'node:crypto'
import { BlobError, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob'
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
    staleRead: null,
    async head(path) {
      const blob = objects.get(path)
      if (!blob) throw new BlobNotFoundError()
      return { etag: blob.etag, url: `https://store.private.blob.vercel-storage.com/${path}` }
    },
    async get(address, options) {
      assert.equal(options.access, 'private')
      assert.equal(options.useCache, false)
      assert.equal(options.headers['Accept-Encoding'], 'identity')
      const url = new URL(address)
      const path = url.pathname.slice(1)
      const blob = this.staleRead?.(path, url) ?? objects.get(path)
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

function request(path, { method = 'GET', cookie, body, source = origin, requestId } = {}) {
  return new Request(`${origin}/api/workout${path}`, {
    method,
    headers: {
      origin: source,
      ...(cookie && { cookie }),
      ...(body && { 'content-type': 'application/json' }),
      ...(requestId && { 'Idempotency-Key': requestId }),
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

test('legacy cardio exercises share one group and retain their recorded sets', async () => {
  const client = blobFixture()
  const logStore = workoutBlobStore('test-token', 'workouts', () => ({ exercises: [], entries: [] }), client)
  const day = '2026-11-28'
  const legacyExercises = [
    { id: 'a', group: 'Swimming', name: 'Pool laps' },
    { id: 'b', group: 'Running', name: 'Trail run' },
    { id: 'c', group: 'Biking', name: 'Road ride' },
  ]
  const sets = [
    { number: 1, minutes: 20, laps: 15 },
    { number: 1, minutes: 35, distance: 4 },
    { number: 1, minutes: 50, distance: 12 },
  ]
  const workouts = legacyExercises.map(({ id }, index) => ({
    id, day, exerciseId: id, sets: [sets[index]],
  }))
  await logStore.update(({ exercises, entries }) => {
    exercises.push(...legacyExercises)
    entries.push(...workouts)
  })

  const handle = workoutAuth({
    passwordHash,
    logStore,
    sessionStore: workoutBlobStore('test-token', 'sessions', () => ({ sessions: {} }), client),
    allowOrigin: (url) => url.origin === origin,
    secureCookies: true,
  })
  const login = await handle(request('/unlock', { method: 'POST', body: { password } }))
  const cookie = login.headers.get('set-cookie').split(';', 1)[0]
  const cardioExercises = legacyExercises.map((exercise) => ({ ...exercise, group: 'Cardio' }))
  const log = await handle(request(`/log?day=${day}`, { cookie }))
  assert.deepEqual(await log.json(), { exercises: cardioExercises, entries: workouts, labels: [] })
  const setLabel = (label, selected) => handle(request('/labels', {
    method: 'PATCH', cookie, body: { day, label, selected },
  }))
  assert.equal((await setLabel('Other', true)).status, 400)
  assert.deepEqual(await (await setLabel('Running', true)).json(), { labels: ['Running'] })
  await setLabel('Lifting', true)
  await setLabel('Lifting', true)
  const loadLabels = async (date) => (await (await handle(request(`/log?day=${date}`, { cookie }))).json()).labels
  assert.deepEqual(await loadLabels(day), ['Running', 'Lifting'])
  assert.deepEqual(await loadLabels('2026-11-29'), [])
  await setLabel('Running', false)
  assert.deepEqual(await loadLabels(day), ['Lifting'])
  await setLabel('Lifting', false)
  assert.deepEqual(await loadLabels(day), [])
  await handle(request('/labels', {
    method: 'PATCH', cookie, body: { day: '2026-11-29', label: 'Swimming', selected: true },
  }))
  const calendar = await handle(request('/calendar?month=2026-11', { cookie }))
  assert.deepEqual(await calendar.json(), { activeDays: [day, '2026-11-29'] })
  const emptyCalendar = await handle(request('/calendar?month=2026-12', { cookie }))
  assert.deepEqual(await emptyCalendar.json(), { activeDays: [] })
  assert.equal((await handle(request('/calendar?month=2026-13', { cookie }))).status, 400)
  const analytics = await handle(request('/analytics', { cookie }))
  assert.deepEqual(await analytics.json(), [
    { ...cardioExercises[0], days: [{ day, minutes: 20, laps: 15 }] },
    { ...cardioExercises[1], days: [{ day, minutes: 35, distance: 4 }] },
    { ...cardioExercises[2], days: [{ day, minutes: 50, distance: 12 }] },
  ])
  assert.equal((await handle(request('/exercises', {
    method: 'POST', cookie, body: { name: 'Intervals', group: 'Running' },
  }))).status, 400)
  assert.equal((await handle(request('/exercises', {
    method: 'POST', cookie, body: { name: 'Trail run', group: 'Cardio' },
  }))).status, 409)
  assert.equal((await handle(request('/log/a/set', {
    method: 'POST', cookie, body: { minutes: 5, laps: 4 },
  }))).status, 200)
  const stored = await logStore.read()
  assert.deepEqual(stored.exercises, cardioExercises)
  assert.deepEqual(stored.entries[0].sets, [sets[0], { number: 2, minutes: 5, laps: 4 }])
  assert.equal((await handle(request('/exercises', {
    method: 'POST', cookie, body: { name: 'Intervals', group: 'Cardio' },
  }))).status, 201)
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

test('cached and weak blob revisions are discarded before applying a workout change', async () => {
  const client = blobFixture()
  const store = workoutBlobStore('test-token', 'workouts', () => ({ entries: [] }), client)
  await store.update(({ entries }) => entries.push('previous workout'))
  let staleReads = 0
  client.staleRead = (_, url) => {
    assert.equal(url.searchParams.get('revision'), '1')
    staleReads++
    if (staleReads === 1) return { etag: '"old-revision"', body: '{"entries":[]}' }
    if (staleReads === 2) return { etag: 'W/"1"', body: '{"entries":["previous workout"]}' }
    return null
  }
  await store.update(({ entries }) => entries.push('latest workout'))
  assert.equal(staleReads, 3)
  client.staleRead = null
  assert.deepEqual((await store.read()).entries, ['previous workout', 'latest workout'])
})

test('replaying an interrupted save across instances records one exercise, entry, and set', async () => {
  const client = blobFixture()
  const logStore = workoutBlobStore('test-token', 'workouts', () => ({ exercises: [], entries: [] }), client)
  const createHandler = () => workoutAuth({
    passwordHash,
    logStore,
    sessionStore: workoutBlobStore('test-token', 'sessions', () => ({ sessions: {} }), client),
    allowOrigin: (url) => url.origin === origin,
    secureCookies: true,
  })
  const first = createHandler()
  const second = createHandler()
  const login = await first(request('/unlock', { method: 'POST', body: { password } }))
  const cookie = login.headers.get('set-cookie').split(';', 1)[0]
  const exerciseRequest = {
    method: 'POST', cookie, requestId: randomUUID(), body: { name: 'Pushdowns', group: 'Triceps' },
  }
  assert.equal((await first(request('/exercises', exerciseRequest))).status, 201)
  const replay = await second(request('/exercises', exerciseRequest))
  assert.equal(replay.status, 201)
  const { id } = await replay.json()

  const day = '2026-12-04'
  const save = { method: 'POST', cookie, requestId: randomUUID(), body: { day, exerciseId: id, reps: 8, weight: 20 } }
  const entries = await Promise.all([first, second].map(async (handler) => {
    const response = await handler(request('/log', save))
    assert.equal(response.status, 201)
    return response.json()
  }))
  assert.deepEqual(entries[0], entries[1])
  const entryPath = `/log/${entries[0].id}`
  const set = { method: 'POST', cookie, requestId: randomUUID(), body: { reps: 9, weight: 20 } }
  assert.equal((await first(request(`${entryPath}/set`, set))).status, 200)
  assert.equal((await second(request(`${entryPath}/set`, set))).status, 200)
  assert.equal((await second(request(`${entryPath}/set`, { ...set, body: { reps: 10 } }))).status, 409)
  const log = await (await second(request(`/log?day=${day}`, { cookie }))).json()
  assert.equal(log.exercises.length, 1)
  assert.equal(log.entries.length, 1)
  assert.deepEqual(log.entries[0].sets, [
    { number: 1, reps: 8, weight: 20 },
    { number: 2, reps: 9, weight: 20 },
  ])
  const remove = { method: 'DELETE', cookie, requestId: randomUUID() }
  assert.equal((await first(request(entryPath, remove))).status, 200)
  assert.equal((await second(request(entryPath, remove))).status, 200)
  assert.equal((await logStore.read()).entries.length, 0)
})
