import { FunctionsHttpError } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'

// 실제 서버로 나가지 않도록 클라이언트를 통째로 바꾼다.
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@supabase/supabase-js', async (original) => ({ ...await original<typeof import('@supabase/supabase-js')>(), createClient: () => ({ functions: { invoke } }) }))

const reply = (data: unknown) => ({ data, error: null }) as never
const refuse = (status: number, error: string) => ({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ error }), { status })) }) as never
const body = (call: unknown[]) => (call[1] as { body: Record<string, unknown> }).body

describe('일괄 출석 저장', () => {
  afterEach(() => { invoke.mockReset() })

  it('한 번의 요청으로 보내고 저장되지 않은 학생만 돌려준다', async () => {
    invoke.mockResolvedValue(reply({ saved: ['m1'] }))
    expect(await api.markMany('s', ['m1', 'm2'], 'absent')).toEqual(['m2'])
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(body(invoke.mock.calls[0])).toMatchObject({ action: 'mark-attendance-bulk', membershipIds: ['m1', 'm2'], status: 'absent' })
  })

  it('일괄 저장을 모르는 이전 서버에는 한 명씩 보낸다', async () => {
    invoke.mockImplementation(async (...call: unknown[]) => {
      const sent = body(call)
      if (sent.action === 'assistant-mark-attendance-bulk') return refuse(404, '지원하지 않는 요청입니다.')
      return sent.membershipId === 'm2' ? refuse(400, '저장 실패') : reply({ ok: true })
    })
    expect(await api.markMany('s', ['m1', 'm2'], 'absent', true)).toEqual(['m2'])
    expect(invoke.mock.calls.map((call) => body(call).action)).toEqual(['assistant-mark-attendance-bulk', 'assistant-mark-attendance', 'assistant-mark-attendance'])
  })

  it('다른 오류에서는 한 명씩 다시 보내지 않고 모두 실패로 돌려준다', async () => {
    invoke.mockResolvedValue(refuse(400, '로그인이 만료되었습니다.'))
    expect(await api.markMany('s', ['m1', 'm2'], 'absent')).toEqual(['m1', 'm2'])
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
