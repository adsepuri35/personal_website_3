export async function workoutRequest(path, { method = 'GET', body, signal, requestId } = {}) {
  const attempts = requestId ? 3 : 1
  const headers = {
    ...(body && { 'Content-Type': 'application/json' }),
    ...(requestId && { 'Idempotency-Key': requestId }),
  }
  const payload = body && JSON.stringify(body)
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (attempt - 1)))
    const controller = requestId && !signal ? new AbortController() : null
    const timeout = controller && setTimeout(() => controller.abort(), 8000)
    let response
    let result
    try {
      response = await fetch(`/api/workout${path}`, {
        method, headers, body: payload, signal: signal ?? controller?.signal,
      })
      result = await response.json()
      if (response.ok) return result
    } catch (error) {
      if (signal?.aborted) throw error
    } finally {
      clearTimeout(timeout)
    }
    if (response?.status === 401) {
      window.location.replace('/#gate')
      throw new Error('Unlock the tracker first.')
    }
    if (response && response.status >= 400 && response.status < 500 &&
        ![408, 429].includes(response.status)) {
      throw new Error(result?.error || 'The tracker could not complete the request.')
    }
  }
  throw new Error(requestId
    ? 'Couldn’t confirm the save. Tap again when your connection is stable to retry.'
    : 'Couldn’t load the tracker. Check your connection and reload.')
}
