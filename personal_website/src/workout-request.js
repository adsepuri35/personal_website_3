export async function workoutRequest(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(`/api/workout${path}`, {
    method,
    signal,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (response.status === 401) {
    window.location.replace('/#workout-access')
    throw new Error('Unlock the tracker first.')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}
