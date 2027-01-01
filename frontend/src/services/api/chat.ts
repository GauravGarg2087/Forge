export type ChatMessage = {
  id: string
  channel_id: string
  sender_id: string
  content: string
  created_at: string
  updated_at?: string | null
  deleted_at?: string | null
}

export type ChatChannel = {
  id: string
  name: string | null
  type: 'DIRECT' | 'GROUP'
  created_by: string
  created_at: string
  last_read_at: string | null
  members: { member_id: string; name: string | null; avatar_url: string | null }[]
  last_message: ChatMessage | null
  unread_count: number
  workspace_id?: string
  send_policy?: 'EVERYONE' | 'ADMINS_ONLY'
  admins?: string[]
}

export type ChatEvent =
  | { type: 'joined'; channel_id: string }
  | { type: 'new_message'; message: ChatMessage }
  | { type: 'message_updated' | 'message_deleted'; message: ChatMessage }
  | { type: 'typing'; channel_id: string; member_id: string; is_typing: boolean }
  | { type: 'presence'; channel_id: string; member_id: string; status: 'online' | 'offline' }
  | { type: 'removed_from_channel'; channel_id: string }
  | { type: 'error'; message: string }

export type ChatDirectoryMember = { member_id: string; name: string; avatar_url: string | null }

type ChannelsResponse = { channels: ChatChannel[]; count: number }
type MessagesResponse = { messages: ChatMessage[]; count: number }

const chatApiBase = (import.meta.env.VITE_CHAT_API_BASE_URL || '/chat-api').replace(/\/$/, '')
const chatAuthBase = (import.meta.env.VITE_CHAT_AUTH_BASE_URL || '/chat-auth').replace(/\/$/, '')

async function request<T>(path: string, options?: RequestInit, base = chatApiBase): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(window.localStorage.getItem('forge.workspaceId') ? { 'X-Workspace-ID': window.localStorage.getItem('forge.workspaceId')! } : {}),
      ...options?.headers,
    },
  })

  if (!response.ok) {
    let message = `Chat request failed (${response.status})`
    const body = await response.text()
    try {
      const errorBody = JSON.parse(body) as { error?: string }
      message = errorBody.error || message
    } catch {
      if (body) message = body
    }
    throw new Error(message)
  }

  return (await response.json()) as T
}

export const chatApi = {
  listWorkspaceMembers(query = '') {
    return request<{ members: ChatDirectoryMember[] }>(`/directory?q=${encodeURIComponent(query)}`)
  },

  createWebSocketTicket() {
    return request<{ ticket: string; expires_in: number }>('/ws-ticket', {
      method: 'POST',
    }, chatAuthBase)
  },

  listChannels(memberId: string) {
    return request<ChannelsResponse>(`?member_id=${encodeURIComponent(memberId)}`)
  },

  listMessages(channelId: string, memberId: string) {
    return request<MessagesResponse>(
      `/${encodeURIComponent(channelId)}/messages?member_id=${encodeURIComponent(memberId)}`,
    )
  },

  markRead(channelId: string, memberId: string) {
    return request<{ channel_id: string; member_id: string; last_read_at: string }>(
      `/${encodeURIComponent(channelId)}/read`,
      { method: 'PATCH', body: JSON.stringify({ member_id: memberId }) },
    )
  },

  createChannel(input: {
    type: 'DIRECT' | 'GROUP'
    name?: string
    created_by: string
    member_ids: string[]
  }) {
    return request<ChatChannel>(
      '/',
      { method: 'POST', body: JSON.stringify(input) },
    )
  },

  sendMessage(channelId: string, senderId: string, content: string) {
    return request<ChatMessage>(
      `/${encodeURIComponent(channelId)}/messages`,
      { method: 'POST', body: JSON.stringify({ sender_id: senderId, content }) },
    )
  },

  updateMessage(channelId: string, messageId: string, content: string) {
    return request<ChatMessage>(`/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH', body: JSON.stringify({ content }),
    })
  },

  deleteMessage(channelId: string, messageId: string) {
    return request<ChatMessage>(`/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    })
  },

  addGroupMember(channelId: string, memberId: string, requesterId: string) {
    return request<{ message: string; member: { member_id: string } }>(`/${encodeURIComponent(channelId)}/members`, {
      method: 'POST', body: JSON.stringify({ requester_id: requesterId, member_id: memberId }),
    })
  },

  removeGroupMember(channelId: string, memberId: string, requesterId: string) {
    return request<{ message: string }>(`/${encodeURIComponent(channelId)}/members/${encodeURIComponent(memberId)}`, {
      method: 'DELETE', body: JSON.stringify({ requester_id: requesterId }),
    })
  },

  updateGroupAdmin(channelId: string, memberId: string, isAdmin: boolean) {
    return request<{ member_id: string; is_admin: boolean }>(`/${encodeURIComponent(channelId)}/admins/${encodeURIComponent(memberId)}`, {
      method: 'PUT', body: JSON.stringify({ is_admin: isAdmin }),
    })
  },

  updateGroupSettings(channelId: string, input: { name?: string; send_policy?: 'EVERYONE' | 'ADMINS_ONLY' }) {
    return request<{ id: string; name: string; send_policy: 'EVERYONE' | 'ADMINS_ONLY' }>(`/${encodeURIComponent(channelId)}/settings`, {
      method: 'PATCH', body: JSON.stringify(input),
    })
  },
}

export function createChatWebSocket(ticket: string): WebSocket {
  const configuredUrl = import.meta.env.VITE_CHAT_WS_URL
  if (configuredUrl) {
    const url = new URL(configuredUrl)
    url.searchParams.set('ticket', ticket)
    return new WebSocket(url)
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return new WebSocket(`${protocol}//${window.location.host}/chat-ws?ticket=${encodeURIComponent(ticket)}`)
}
