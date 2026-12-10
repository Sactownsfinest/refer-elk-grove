import { createAdminClient, createClient as createServerClient } from '@/lib/supabase/server'
import { REACTION_EMOJIS } from '@/lib/engagement'
import { NextResponse } from 'next/server'

// Toggles the caller's reaction: adds it if missing, removes it if present.
export async function POST(request: Request) {
  const supabase = await createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { post_id, emoji } = await request.json().catch(() => ({}))
  if (!post_id) return NextResponse.json({ error: 'Missing post id' }, { status: 400 })
  if (!(REACTION_EMOJIS as readonly string[]).includes(emoji)) {
    return NextResponse.json({ error: 'Unsupported emoji' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: caller } = await admin.from('members').select('status').eq('id', session.user.id).single()
  if (caller?.status !== 'active') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data: removed, error: deleteError } = await admin
    .from('post_reactions')
    .delete()
    .match({ post_id, member_id: session.user.id, emoji })
    .select('id')
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 })
  if (removed?.length) return NextResponse.json({ removed: true })

  const { data, error } = await admin
    .from('post_reactions')
    .upsert({ post_id, member_id: session.user.id, emoji }, { onConflict: 'post_id,member_id,emoji' })
    .select('id, post_id, member_id, emoji')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ reaction: data })
}
