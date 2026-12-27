import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); window.history.replaceState(null, '', '/') })

describe('이름만 선택하는 로그인', () => {
  it('이름을 누르면 번호를 묻지 않고 출석 화면이 열린다', async () => {
    window.history.replaceState(null, '', '/?demo=1&role=teacher')
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const [{ default: App }, { ThemeProvider }] = await Promise.all([import('./App'), import('./Theme')])
    render(<ThemeProvider><App /></ThemeProvider>)
    fireEvent.click(await screen.findByRole('button', { name: /김은혜 선생님/ }))
    expect(await screen.findByRole('heading', { name: '출석 명단' })).toBeInTheDocument()
    expect(screen.queryByText(/PIN/)).toBeNull()
  })

  it('서버는 사용 중인 계정만 들여보내고 본인 역할 변경은 막는다', () => {
    const server = readFileSync(join(process.cwd(), 'supabase/functions/crew-api/index.ts'), 'utf8')
    const enter = server.slice(server.indexOf('async function teacherEnter'), server.indexOf('async function teacherLogin'))
    expect(enter).toContain(".eq('active', true)")
    expect(server).toContain('현재 로그인한 본인의 역할은 바꿀 수 없습니다.')
  })
})
