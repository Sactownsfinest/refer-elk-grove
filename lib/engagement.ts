import type { SupabaseClient } from '@supabase/supabase-js'
import type { Post, PostReaction, PostReply } from '@/lib/types'

// One-tap reactions shown above the full emoji keyboard
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏', '😢'] as const

/** True if the string is exactly one emoji (any emoji, not just the quick ones). */
export function isSingleEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 32) return false
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  return graphemes.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(value)
}

export const REPLY_MAX_LENGTH = 2000

export const REPLY_SELECT = '*, author:members!post_replies_author_id_fkey(id, name, photo_url)'

/**
 * Attach reactions and replies to a list of posts. Fetched separately from the
 * posts themselves so the feed still loads if these tables are unavailable.
 */
export async function withEngagement(db: SupabaseClient, posts: Post[] | null): Promise<Post[]> {
  if (!posts?.length) return []
  const ids = posts.map(p => p.id)
  const [{ data: reactions }, { data: replies }] = await Promise.all([
    db.from('post_reactions').select('id, post_id, member_id, emoji').in('post_id', ids),
    db.from('post_replies').select(REPLY_SELECT).in('post_id', ids).order('created_at', { ascending: true }),
  ])
  return posts.map(p => ({
    ...p,
    reactions: ((reactions as PostReaction[]) || []).filter(r => r.post_id === p.id),
    replies: ((replies as PostReply[]) || []).filter(r => r.post_id === p.id),
  }))
}

// ── State updaters (pure) ───────────────────────────────────────────────────

function updatePost(posts: Post[], postId: string, fn: (p: Post) => Post) {
  return posts.map(p => (p.id === postId ? fn(p) : p))
}

/** Add a reaction, replacing any existing one from the same member with the same emoji. */
export function addReaction(posts: Post[], reaction: PostReaction): Post[] {
  return updatePost(posts, reaction.post_id, p => ({
    ...p,
    reactions: [
      ...(p.reactions || []).filter(r => !(r.member_id === reaction.member_id && r.emoji === reaction.emoji)),
      reaction,
    ],
  }))
}

export function removeReaction(posts: Post[], match: (r: PostReaction) => boolean): Post[] {
  return posts.map(p =>
    p.reactions?.some(match) ? { ...p, reactions: p.reactions.filter(r => !match(r)) } : p
  )
}

export function addReply(posts: Post[], reply: PostReply): Post[] {
  return updatePost(posts, reply.post_id, p =>
    p.replies?.some(r => r.id === reply.id) ? p : { ...p, replies: [...(p.replies || []), reply] }
  )
}

export function removeReply(posts: Post[], replyId: string): Post[] {
  return posts.map(p =>
    p.replies?.some(r => r.id === replyId) ? { ...p, replies: p.replies.filter(r => r.id !== replyId) } : p
  )
}
