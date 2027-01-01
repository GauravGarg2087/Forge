export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers)
  const workspaceId = window.localStorage.getItem('forge.workspaceId')
  if (workspaceId) headers.set('X-Workspace-ID', workspaceId)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return fetch(`/api${path}`, { ...options, headers, credentials: 'include' })
}

export async function apiJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, options)
  if (!response.ok) {
    const text = await response.text()
    let message = `Request failed (${response.status})`
    try { message = (JSON.parse(text) as { error?: string }).error || message } catch { if (text) message = text }
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
