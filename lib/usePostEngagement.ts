'use client'
import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { createClient } from '@/lib/supabase/client'
import { addReaction, addReply, removeReaction, removeReply, REPLY_SELECT } from '@/lib/engagement'
import type { Post, PostReaction, PostReply } from '@/lib/types'

/** Keeps reactions and replies on a list of posts in sync with other members in realtime. */
export function usePostEngagementRealtime(setPosts: Dispatch<SetStateAction<Post[]>>) {
  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel(`post-engagement-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'post_reactions' }, payload => {
        setPosts(prev => addReaction(prev, payload.new as PostReaction))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'post_reactions' }, payload => {
        const id = payload.old.id
        if (id) setPosts(prev => removeReaction(prev, r => r.id === id))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'post_replies' }, async payload => {
        const { data } = await supabase.from('post_replies').select(REPLY_SELECT).eq('id', payload.new.id).single()
        if (data) setPosts(prev => addReply(prev, data as PostReply))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'post_replies' }, payload => {
        const id = payload.old.id
        if (id) setPosts(prev => removeReply(prev, id))
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [setPosts])
}
