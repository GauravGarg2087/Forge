import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Info, MessageSquare, Pencil, Plus, Search, Send, Trash2, Wifi, WifiOff } from 'lucide-react'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Modal from '../../components/ui/Modal'
import Select from '../../components/ui/Select'
import { chatApi, createChatWebSocket } from '../../services/api/chat'
import type { ChatChannel, ChatDirectoryMember, ChatEvent, ChatMessage } from '../../services/api/chat'
import './ChatPage.css'
import './ChatDirectory.css'
import './ChatMessageActions.css'
import './ChatGroupInfo.css'

function channelLabel(channel: ChatChannel, memberId: string) {
  if (channel.type === 'GROUP') return channel.name || 'Untitled group'
  const other = channel.members.find((member) => member.member_id !== memberId)
  return other?.name || other?.member_id || 'Direct message'
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function ChatPage({ memberId }: { memberId: string }) {
  const [channels, setChannels] = useState<ChatChannel[]>([])
  const [selectedChannelId, setSelectedChannelId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadingChannels, setLoadingChannels] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [error, setError] = useState('')
  const [messageError, setMessageError] = useState('')
  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'offline'>('offline')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [channelType, setChannelType] = useState<'DIRECT' | 'GROUP'>('DIRECT')
  const [channelName, setChannelName] = useState('')
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [directoryMembers, setDirectoryMembers] = useState<ChatDirectoryMember[]>([])
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [sendPolicy, setSendPolicy] = useState<'EVERYONE' | 'ADMINS_ONLY'>('EVERYONE')
  const [groupInfoOpen, setGroupInfoOpen] = useState(false)
  const [groupSearch, setGroupSearch] = useState('')
  const [groupDirectory, setGroupDirectory] = useState<ChatDirectoryMember[]>([])
  const endOfMessagesRef = useRef<HTMLDivElement>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const selectedChannel = useMemo(
    () => channels.find((channel) => channel.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  )

  useEffect(() => {
    if (!createOpen) return
    let active = true
    chatApi.listWorkspaceMembers(directoryQuery).then((result) => {
      if (active) setDirectoryMembers(result.members)
    }).catch((reason: unknown) => {
      if (active) setCreateError(reason instanceof Error ? reason.message : 'Could not load workspace members.')
    })
    return () => { active = false }
  }, [createOpen, directoryQuery])

  useEffect(() => {
    if (!groupInfoOpen || selectedChannel?.type !== 'GROUP') return
    let active = true
    chatApi.listWorkspaceMembers(groupSearch).then((result) => {
      if (active) setGroupDirectory(result.members)
    }).catch((reason: unknown) => {
      if (active) setMessageError(reason instanceof Error ? reason.message : 'Could not load workspace members.')
    })
    return () => { active = false }
  }, [groupInfoOpen, groupSearch, selectedChannel])

  async function loadChannels() {
    setLoadingChannels(true)
    setError('')
    try {
      const result = await chatApi.listChannels(memberId)
      setChannels(result.channels)
      setSelectedChannelId((current) => current || result.channels[0]?.id || '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations.')
    } finally {
      setLoadingChannels(false)
    }
  }

  useEffect(() => {
    if (!memberId) return
    let active = true
    async function fetchChannels() {
      try {
        const result = await chatApi.listChannels(memberId)
        if (active) {
          setChannels(result.channels)
          setSelectedChannelId((current) => current || result.channels[0]?.id || '')
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load conversations.')
      } finally {
        if (active) setLoadingChannels(false)
      }
    }
    void fetchChannels()
    return () => { active = false }
  }, [memberId])

  useEffect(() => {
    if (!selectedChannelId) {
      return
    }

    let active = true
    let socket: WebSocket | null = null

    async function fetchHistory() {
      try {
        const result = await chatApi.listMessages(selectedChannelId, memberId)
        if (active) {
          setMessages((current) => {
            const unique = new Map<string, ChatMessage>()
            for (const message of [...result.messages, ...current]) unique.set(message.id, message)
            return [...unique.values()].sort(
              (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime(),
            )
          })
        }
        void chatApi.markRead(selectedChannelId, memberId).then(() => {
          if (active) {
            setChannels((current) => current.map((channel) =>
              channel.id === selectedChannelId ? { ...channel, unread_count: 0 } : channel,
            ))
          }
        })
      } catch (err) {
        if (active) setMessageError(err instanceof Error ? err.message : 'Unable to load messages.')
      } finally {
        if (active) setLoadingMessages(false)
      }
    }

    async function connect() {
      setConnectionState('connecting')
      try {
        const { ticket } = await chatApi.createWebSocketTicket()
        if (!active) return
        socket = createChatWebSocket(ticket)
        socketRef.current = socket
        socket.addEventListener('open', () => {
          socket?.send(JSON.stringify({ type: 'join', channel_id: selectedChannelId, member_id: memberId }))
        })
        socket.addEventListener('message', (event) => {
          try {
            const data = JSON.parse(String(event.data)) as ChatEvent
            if (data.type === 'joined' && data.channel_id === selectedChannelId) {
              setConnectionState('connected')
            } else if (data.type === 'new_message' && data.message.channel_id === selectedChannelId) {
              setMessages((current) => current.some((message) => message.id === data.message.id)
                ? current
                : [...current, data.message])
              setChannels((current) => current.map((channel) => channel.id === selectedChannelId
                ? { ...channel, last_message: data.message, unread_count: 0 }
                : channel))
            } else if ((data.type === 'message_updated' || data.type === 'message_deleted') && data.message.channel_id === selectedChannelId) {
              setMessages((current) => current.map((message) => message.id === data.message.id ? data.message : message))
            } else if (data.type === 'error') {
              setMessageError(data.message)
              setConnectionState('offline')
            } else if (data.type === 'removed_from_channel' && data.channel_id === selectedChannelId) {
              setSelectedChannelId('')
              setMessageError('You were removed from this conversation.')
            }
          } catch {
            setMessageError('Received an unreadable chat event.')
          }
        })
        socket.addEventListener('error', () => setConnectionState('offline'))
        socket.addEventListener('close', () => setConnectionState('offline'))
      } catch (err) {
        if (active) {
          setConnectionState('offline')
          setMessageError(err instanceof Error ? err.message : 'Could not authenticate the live connection.')
        }
      }
    }

    void fetchHistory()
    void connect()

    return () => {
      active = false
      if (socketRef.current === socket) socketRef.current = null
      socket?.close()
    }
  }, [selectedChannelId, memberId])

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  async function handleCreateChannel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const invitees = [...new Set(selectedMemberIds)].filter((id) => id !== memberId)
    if (!invitees.length) {
      setCreateError('Enter at least one other member ID.')
      return
    }

    setCreating(true)
    setCreateError('')
    try {
      const created = await chatApi.createChannel({
        type: channelType,
        ...(channelType === 'GROUP' ? { name: channelName.trim() } : {}),
        created_by: memberId,
        member_ids: invitees,
        ...(channelType === 'GROUP' ? { send_policy: sendPolicy } : {}),
      })
      setCreateOpen(false)
      setChannelName('')
      setSelectedMemberIds([])
      setDirectoryQuery('')
      setSendPolicy('EVERYONE')
      await loadChannels()
      setSelectedChannelId(created.id)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create conversation.')
    } finally {
      setCreating(false)
    }
  }

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = draft.trim()
    if (!content || !selectedChannelId || sending) return

    setSending(true)
    setMessageError('')
    try {
      const message = await chatApi.sendMessage(selectedChannelId, memberId, content)
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      setDraft('')
    } catch (err) {
      setMessageError(err instanceof Error ? err.message : 'Unable to send message.')
    } finally {
      setSending(false)
    }
  }

  async function editMessage(message: ChatMessage) {
    const updated = window.prompt('Edit message', message.content)
    if (updated === null || !updated.trim() || !selectedChannelId) return
    try {
      const saved = await chatApi.updateMessage(selectedChannelId, message.id, updated.trim())
      setMessages((current) => current.map((item) => item.id === saved.id ? saved : item))
    } catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not edit message.') }
  }

  async function deleteMessage(message: ChatMessage) {
    if (!selectedChannelId || !window.confirm('Delete this message for everyone in the conversation?')) return
    try {
      const saved = await chatApi.deleteMessage(selectedChannelId, message.id)
      setMessages((current) => current.map((item) => item.id === saved.id ? saved : item))
    } catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not delete message.') }
  }

  const isGroupAdmin = Boolean(selectedChannel?.admins?.includes(memberId))
  const canSend = !selectedChannel || selectedChannel.type !== 'GROUP' || (selectedChannel.send_policy ?? 'EVERYONE') === 'EVERYONE' || isGroupAdmin

  async function addGroupMember(member: ChatDirectoryMember) {
    if (!selectedChannel) return
    try { await chatApi.addGroupMember(selectedChannel.id, member.member_id, memberId); await loadChannels() }
    catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not add group member.') }
  }

  async function removeGroupMember(memberIdToRemove: string) {
    if (!selectedChannel) return
    try {
      await chatApi.removeGroupMember(selectedChannel.id, memberIdToRemove, memberId)
      if (memberIdToRemove === memberId) { setSelectedChannelId(''); await loadChannels() }
      else await loadChannels()
    } catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not remove group member.') }
  }

  async function changeGroupAdmin(targetMemberId: string, isAdmin: boolean) {
    if (!selectedChannel) return
    try { await chatApi.updateGroupAdmin(selectedChannel.id, targetMemberId, isAdmin); await loadChannels() }
    catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not change group administrator.') }
  }

  async function saveGroupSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedChannel) return
    const form = new FormData(event.currentTarget)
    try {
      const updated = await chatApi.updateGroupSettings(selectedChannel.id, {
        name: String(form.get('group-name') ?? '').trim(),
        send_policy: String(form.get('group-send-policy') ?? 'EVERYONE') as 'EVERYONE' | 'ADMINS_ONLY',
      })
      setChannels((current) => current.map((channel) => channel.id === updated.id ? { ...channel, name: updated.name, send_policy: updated.send_policy } : channel))
    } catch (reason) { setMessageError(reason instanceof Error ? reason.message : 'Could not save group settings.') }
  }

  return (
    <div className="page-content chat-page-content">
      <div className="page-intro chat-page-intro">
        <div>
          <span className="eyebrow">TEAM COMMUNICATION</span>
          <h1>Chat</h1>
          <p>Keep project conversations and decisions close to the work.</p>
        </div>
        <Button size="sm" onClick={() => { setCreateError(''); setCreateOpen(true) }}>
          <Plus size={15} /> New conversation
        </Button>
      </div>

      {error && <div className="chat-alert" role="alert">{error}</div>}
      <section className="chat-shell">
        <aside className="chat-sidebar">
          <div className="chat-sidebar-heading">
            <div><strong>Conversations</strong><span>{channels.length}</span></div>
            <Button variant="ghost" size="sm" aria-label="Start conversation" onClick={() => setCreateOpen(true)}><Plus size={16} /></Button>
          </div>
          <div className="chat-channel-list">
            {loadingChannels && <p className="chat-sidebar-state">Loading conversations...</p>}
            {!loadingChannels && channels.length === 0 && <p className="chat-sidebar-state">No conversations yet. Start one to say hello.</p>}
            {channels.map((channel) => (
              <button
                type="button"
                className={`chat-channel-item ${selectedChannelId === channel.id ? 'chat-channel-active' : ''}`}
                key={channel.id}
                  onClick={() => {
                    setMessages([])
                    setLoadingMessages(true)
                    setMessageError('')
                    setConnectionState('connecting')
                    setSelectedChannelId(channel.id)
                  }}
              >
                <span className="chat-avatar">{channelLabel(channel, memberId).slice(0, 1).toUpperCase()}</span>
                <span className="chat-channel-copy">
                  <span className="chat-channel-title">{channelLabel(channel, memberId)}</span>
                  <span className="chat-channel-preview">{channel.last_message?.content || (channel.type === 'GROUP' ? 'Group conversation' : 'Direct conversation')}</span>
                </span>
                {channel.unread_count > 0 && <span className="chat-unread-count">{channel.unread_count}</span>}
              </button>
            ))}
          </div>
          <div className="chat-member-note">Signed in as <strong>{memberId}</strong></div>
        </aside>

        <section className="chat-conversation">
          {selectedChannel ? (
            <>
              <header className="chat-conversation-header">
                <div className="chat-avatar">{channelLabel(selectedChannel, memberId).slice(0, 1).toUpperCase()}</div>
                <div className="chat-conversation-title"><strong>{channelLabel(selectedChannel, memberId)}</strong><span>{selectedChannel.type === 'GROUP' ? `${selectedChannel.members.length} members` : 'Direct conversation'}</span></div>
                {selectedChannel.type === 'GROUP' && <Button variant="ghost" size="sm" aria-label="Group information" onClick={() => setGroupInfoOpen(true)}><Info size={16} /></Button>}
                <span className={`chat-connection chat-connection-${connectionState}`}>
                  {connectionState === 'connected' ? <Wifi size={14} /> : <WifiOff size={14} />}
                  {connectionState === 'connected' ? 'Live' : connectionState === 'connecting' ? 'Connecting' : 'Offline'}
                </span>
              </header>
              <div className="chat-message-list" aria-live="polite">
                {loadingMessages && <p className="chat-history-state">Loading messages...</p>}
                {!loadingMessages && messages.length === 0 && <div className="chat-history-empty"><MessageSquare size={22} /><strong>Start the conversation</strong><span>Your messages will appear here.</span></div>}
                {messages.map((message) => {
                  const ownMessage = message.sender_id === memberId
                  const sender = selectedChannel.members.find((member) => member.member_id === message.sender_id)
                  return (
                    <article className={`chat-message ${ownMessage ? 'chat-message-own' : ''}`} key={message.id}>
                      <button type="button" className="chat-message-author chat-profile-link" onClick={() => { window.location.href = `/profiles/${encodeURIComponent(message.sender_id)}` }}>{sender?.name || (ownMessage ? 'You' : message.sender_id)}</button>
                      <div className="chat-message-bubble">{message.deleted_at ? 'This message was deleted' : message.content}</div>
                      <time>{formatTime(message.created_at)}</time>
                      {ownMessage && !message.deleted_at && <div className="chat-message-actions">
                        <button type="button" aria-label="Edit message" onClick={() => void editMessage(message)}><Pencil size={13} /></button>
                        <button type="button" aria-label="Delete message" onClick={() => void deleteMessage(message)}><Trash2 size={13} /></button>
                      </div>}
                    </article>
                  )
                })}
                <div ref={endOfMessagesRef} />
              </div>
              {messageError && <p className="chat-message-error" role="alert">{messageError}</p>}
              {canSend ? (
                <form className="chat-compose" onSubmit={(event) => void handleSend(event)}>
                  <input
                    aria-label="Write a message"
                    placeholder="Write a message..."
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                  <Button size="sm" type="submit" disabled={!draft.trim() || sending} aria-label="Send message"><Send size={16} /></Button>
                </form>
              ) : (
                <p className="chat-message-error" role="status">Only group administrators can send messages in this group.</p>
              )}
            </>
          ) : (
            <div className="chat-no-selection">
              <div className="chat-empty-icon"><MessageSquare size={22} /></div>
              <strong>{loadingChannels ? 'Loading conversations' : 'Choose a conversation'}</strong>
              <span>Select an existing conversation or create a new one.</span>
              {!loadingChannels && <Button variant="secondary" size="sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> New conversation</Button>}
            </div>
          )}
        </section>
      </section>

      <Modal
        open={createOpen}
        title="Start a conversation"
        description="Invite members already known to the workspace."
        onClose={() => { if (!creating) setCreateOpen(false) }}
        footer={<>
          <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
          <Button size="sm" type="submit" form="create-chat-form" disabled={creating}>{creating ? 'Starting...' : 'Start conversation'}</Button>
        </>}
      >
        <form id="create-chat-form" className="create-task-form" onSubmit={(event) => void handleCreateChannel(event)}>
          <Select
            label="Conversation type"
            value={channelType}
            onChange={(event) => setChannelType(event.target.value as 'DIRECT' | 'GROUP')}
            options={[{ label: 'Direct message', value: 'DIRECT' }, { label: 'Group', value: 'GROUP' }]}
          />
          {channelType === 'GROUP' && <Input label="Group name" placeholder="e.g. Release planning" value={channelName} onChange={(event) => setChannelName(event.target.value)} required />}
          {channelType === 'GROUP' && <Select label="Who can send messages?" value={sendPolicy} onChange={(event) => setSendPolicy(event.target.value as 'EVERYONE' | 'ADMINS_ONLY')} options={[{ label: 'Everyone', value: 'EVERYONE' }, { label: 'Only group administrators', value: 'ADMINS_ONLY' }]} />}
          <label className="field-label" htmlFor="chat-member-search">Search workspace members</label>
          <div className="chat-directory-search"><Search size={15} /><input id="chat-member-search" value={directoryQuery} onChange={(event) => setDirectoryQuery(event.target.value)} placeholder="Search name or Forge ID" /></div>
          <div className="chat-directory-list">
            {directoryMembers.map((member) => <label className="chat-directory-member" key={member.member_id}>
              <input type="checkbox" checked={selectedMemberIds.includes(member.member_id)} onChange={(event) => setSelectedMemberIds((current) => event.target.checked ? [...new Set([...current, member.member_id])] : current.filter((id) => id !== member.member_id))} />
              <span className="chat-avatar">{member.avatar_url ? <img src={member.avatar_url} alt="" /> : member.name.slice(0, 1).toUpperCase()}</span>
              <span><strong>{member.name}</strong><small>{member.member_id}</small></span>
            </label>)}
            {directoryMembers.length === 0 && <span className="chat-sidebar-state">No matching members in this workspace.</span>}
          </div>
          <p className="chat-directory-selected">{selectedMemberIds.length} member{selectedMemberIds.length === 1 ? '' : 's'} selected · You are included automatically</p>
          {createError && <p className="create-task-error" role="alert">{createError}</p>}
        </form>
      </Modal>

      <Modal open={groupInfoOpen && selectedChannel?.type === 'GROUP'} title="Group information" description="Manage participants and group message permissions." onClose={() => setGroupInfoOpen(false)}>
        {selectedChannel?.type === 'GROUP' && <div className="chat-group-info">
          {isGroupAdmin ? <form className="chat-group-settings" onSubmit={(event) => void saveGroupSettings(event)}>
            <Input label="Group name" name="group-name" defaultValue={selectedChannel.name ?? ''} maxLength={255} required />
            <Select label="Who can send messages?" name="group-send-policy" value={selectedChannel.send_policy ?? 'EVERYONE'} onChange={(event) => setChannels((current) => current.map((channel) => channel.id === selectedChannel.id ? { ...channel, send_policy: event.target.value as 'EVERYONE' | 'ADMINS_ONLY' } : channel))} options={[{ label: 'Everyone', value: 'EVERYONE' }, { label: 'Only administrators', value: 'ADMINS_ONLY' }]} />
            <Button size="sm" type="submit">Save group settings</Button>
          </form> : <p className="chat-group-policy">{selectedChannel.send_policy === 'ADMINS_ONLY' ? 'Only group administrators can send messages.' : 'All group members can send messages.'}</p>}
          <h3>Participants</h3>
          <div className="chat-group-members">{selectedChannel.members.map((member) => {
            const admin = selectedChannel.admins?.includes(member.member_id) ?? false
            return <div className="chat-group-member" key={member.member_id}>
              <span className="chat-avatar">{member.avatar_url ? <img src={member.avatar_url} alt="" /> : (member.name || member.member_id).slice(0, 1).toUpperCase()}</span>
              <span><strong>{member.name || member.member_id}</strong><small>{member.member_id}{admin ? ' · Admin' : ''}</small></span>
              {isGroupAdmin && member.member_id !== memberId && <>
                <Button variant="ghost" size="sm" onClick={() => void changeGroupAdmin(member.member_id, !admin)}>{admin ? 'Demote' : 'Promote'}</Button>
                <Button variant="ghost" size="sm" onClick={() => void removeGroupMember(member.member_id)}>Remove</Button>
              </>}
              {member.member_id === memberId && <Button variant="ghost" size="sm" onClick={() => void removeGroupMember(member.member_id)}>Leave</Button>}
            </div>
          })}</div>
          {isGroupAdmin && <>
            <h3>Add workspace members</h3>
            <Input label="Search name or Forge ID" value={groupSearch} onChange={(event) => setGroupSearch(event.target.value)} />
            <div className="chat-group-directory">{groupDirectory.filter((member) => !selectedChannel.members.some((current) => current.member_id === member.member_id)).map((member) => <div className="chat-group-member" key={member.member_id}><span>{member.name} · {member.member_id}</span><Button variant="secondary" size="sm" onClick={() => void addGroupMember(member)}>Add</Button></div>)}</div>
          </>}
          {messageError && <p className="chat-message-error" role="alert">{messageError}</p>}
        </div>}
      </Modal>
    </div>
  )
}

export default ChatPage
