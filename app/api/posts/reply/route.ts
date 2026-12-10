import { createAdminClient, createClient as createServerClient } from '@/lib/supabase/server'
import { REPLY_MAX_LENGTH, REPLY_SELECT } from '@/lib/engagement'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  const supabase = await createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const content = typeof body.content === 'string' ? body.content.trim() : ''
  if (!body.post_id) return NextResponse.json({ error: 'Missing post id' }, { status: 400 })
  if (!content) return NextResponse.json({ error: 'Reply cannot be empty' }, { status: 400 })
  if (content.length > REPLY_MAX_LENGTH) {
    return NextResponse.json({ error: `Reply is too long (max ${REPLY_MAX_LENGTH} characters)` }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: caller } = await admin.from('members').select('status').eq('id', session.user.id).single()
  if (caller?.status !== 'active') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data, error } = await admin
    .from('post_replies')
    .insert({ post_id: body.post_id, author_id: session.user.id, content })
    .select(REPLY_SELECT)
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ reply: data })
}

export async function DELETE(request: Request) {
  const supabase = await createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await request.json().catch(() => ({}))
  if (!id) return NextResponse.json({ error: 'Missing reply id' }, { status: 400 })

  const admin = createAdminClient()

  // Verify the caller owns the reply or is admin
  const { data: reply } = await admin.from('post_replies').select('author_id').eq('id', id).single()
  if (!reply) return NextResponse.json({ error: 'Reply not found' }, { status: 404 })

  const { data: caller } = await admin.from('members').select('role').eq('id', session.user.id).single()
  if (reply.author_id !== session.user.id && caller?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { error } = await admin.from('post_replies').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
