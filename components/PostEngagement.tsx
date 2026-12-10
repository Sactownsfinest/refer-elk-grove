'use client'
import { useState, type Dispatch, type SetStateAction } from 'react'
import dynamic from 'next/dynamic'
import { Avatar } from '@/components/ui/avatar'
import { addReaction, addReply, removeReaction, removeReply, QUICK_REACTIONS, REPLY_MAX_LENGTH } from '@/lib/engagement'
import type { Post, PostReaction, PostReply } from '@/lib/types'
import { cn, formatRelative } from '@/lib/utils'
import { MessageCircle, Send, SmilePlus, Trash2 } from 'lucide-react'

// Full searchable emoji keyboard — loaded only when someone opens it
const EmojiPicker = dynamic(() => import('emoji-picker-react'), {
  ssr: false,
  loading: () => <p className="p-4 text-center text-xs text-muted">Loading emoji…</p>,
})

interface PostEngagementProps {
  post: Post
  currentUserId: string
  currentUserRole: string
  onPostsChange: Dispatch<SetStateAction<Post[]>>
}

export function PostEngagement({ post, currentUserId, currentUserRole, onPostsChange }: PostEngagementProps) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [threadOpen, setThreadOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const reactions = post.reactions || []
  const replies = post.replies || []

  // Group by emoji, in the order each was first used
  const groups: { emoji: string; count: number; mine: boolean }[] = []
  for (const r of reactions) {
    let group = groups.find(g => g.emoji === r.emoji)
    if (!group) groups.push(group = { emoji: r.emoji, count: 0, mine: false })
    group.count++
    if (r.member_id === currentUserId) group.mine = true
  }

  async function toggleReaction(emoji: string) {
    setPickerOpen(false)
    setError('')
    const isMine = (r: PostReaction) => r.post_id === post.id && r.member_id === currentUserId && r.emoji === emoji
    const existing = reactions.find(isMine)
    const optimistic: PostReaction = { id: `temp-${Date.now()}`, post_id: post.id, member_id: currentUserId, emoji }

    // Optimistic update, rolled back if the request fails
    onPostsChange(prev => (existing ? removeReaction(prev, isMine) : addReaction(prev, optimistic)))

    const res = await fetch('/api/posts/react', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ post_id: post.id, emoji }),
    }).catch(() => null)
    const json = res?.ok ? await res.json().catch(() => null) : null

    if (!json) {
      onPostsChange(prev => (existing ? addReaction(prev, existing) : removeReaction(prev, r => r.id === optimistic.id)))
      setError('Could not save your reaction. Please try again.')
    } else if (json.reaction) {
      onPostsChange(prev => addReaction(prev, json.reaction as PostReaction))
    } else {
      onPostsChange(prev => removeReaction(prev, isMine))
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault()
    const content = draft.trim()
    if (!content || sending) return
    setSending(true)
    setError('')

    const res = await fetch('/api/posts/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ post_id: post.id, content }),
    }).catch(() => null)
    const json = await res?.json().catch(() => null)

    if (!res?.ok || !json?.reply) {
      setError(json?.error ?? 'Failed to send reply.')
    } else {
      const reply = json.reply as PostReply
      onPostsChange(prev => addReply(prev, reply))
      setDraft('')
      // Let the post's author know (unless they're replying to themselves)
      if (post.author_id !== currentUserId) {
        fetch('/api/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `↩️ ${reply.author?.name || 'Someone'} replied to your post`,
            body: content,
            url: '/feed',
            onlyMemberId: post.author_id,
          }),
        }).catch(() => {})
      }
    }
    setSending(false)
  }

  async function deleteReply(reply: PostReply) {
    if (!confirm('Delete this reply?')) return
    setError('')
    const res = await fetch('/api/posts/reply', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: reply.id }),
    }).catch(() => null)
    if (res?.ok) onPostsChange(prev => removeReply(prev, reply.id))
    else setError('Failed to delete reply.')
  }

  return (
    <div className="mt-2">
      {/* Reactions + actions */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {groups.map(g => (
          <button
            key={g.emoji}
            type="button"
            onClick={() => toggleReaction(g.emoji)}
            aria-pressed={g.mine}
            aria-label={`${g.emoji} ${g.count} — ${g.mine ? 'remove your reaction' : 'react'}`}
            className={cn(
              'flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
              g.mine
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border bg-white text-gray-600 hover:bg-gray-50'
            )}
          >
            <span className="text-sm leading-none">{g.emoji}</span>
            {g.count}
          </button>
        ))}

        <button
          type="button"
          onClick={() => setPickerOpen(o => !o)}
          aria-expanded={pickerOpen}
          aria-label="Add reaction"
          className={cn(
            'flex items-center rounded-full border border-border px-2 py-1 text-muted hover:text-gray-900 hover:bg-gray-50 transition-colors',
            pickerOpen && 'bg-gray-100 text-gray-900'
          )}
        >
          <SmilePlus size={14} />
        </button>

        <button
          type="button"
          onClick={() => setThreadOpen(o => !o)}
          aria-expanded={threadOpen}
          className="flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-muted hover:text-gray-900 hover:bg-gray-50 transition-colors"
        >
          <MessageCircle size={14} />
          {replies.length === 0 ? 'Reply' : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
        </button>
      </div>

      {/* Emoji picker */}
      {pickerOpen && (
        <div className="mt-1.5 max-w-sm overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
          <div className="flex justify-between gap-0.5 border-b border-border p-1">
            {QUICK_REACTIONS.map(emoji => (
              <button
                key={emoji}
                type="button"
                onClick={() => toggleReaction(emoji)}
                aria-label={`React with ${emoji}`}
                className="h-9 w-9 rounded-full text-xl leading-none hover:bg-gray-100 transition-colors"
              >
                {emoji}
              </button>
            ))}
          </div>
          <EmojiPicker
            onEmojiClick={data => toggleReaction(data.emoji)}
            emojiStyle="native"
            width="100%"
            height={340}
            searchPlaceholder="Search emoji"
            previewConfig={{ showPreview: false }}
            autoFocusSearch={false}
            lazyLoadEmojis
            style={{ border: 'none', borderRadius: 0 }}
          />
        </div>
      )}

      {error && <p className="text-xs text-destructive mt-1.5">{error}</p>}

      {/* Reply thread */}
      {threadOpen && (
        <div className="mt-2 space-y-3 border-l-2 border-border pl-3">
          {replies.map(reply => (
            <div key={reply.id} className="flex gap-2">
              <Avatar src={reply.author?.photo_url} name={reply.author?.name} size="sm" className="w-6 h-6 text-[10px]" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs text-gray-900">{reply.author?.name || 'Member'}</span>
                  <span className="text-xs text-muted">{formatRelative(reply.created_at)}</span>
                  {(reply.author_id === currentUserId || currentUserRole === 'admin') && (
                    <button
                      type="button"
                      onClick={() => deleteReply(reply)}
                      aria-label="Delete reply"
                      className="ml-auto text-muted hover:text-destructive transition-colors p-0.5 rounded"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
                <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">{reply.content}</p>
              </div>
            </div>
          ))}

          <form onSubmit={sendReply} className="flex items-center gap-2">
            <input
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="Write a reply..."
              aria-label="Write a reply"
              maxLength={REPLY_MAX_LENGTH}
              autoFocus
              className="flex-1 min-w-0 rounded-full border border-border bg-white px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send reply"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-white transition-opacity disabled:opacity-40"
            >
              <Send size={14} />
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
