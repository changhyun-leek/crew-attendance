import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AllAttendance } from './AllAttendance'
import { api } from './lib/api'

const crews = () => [
  { crewId: 'c1', crewName: '하나크루', teachers: ['박하나'], members: [{ membershipId: 'm1', name: '김학생', status: 'unchecked' as const, actorName: '' }, { membershipId: 'm2', name: '이학생', status: 'present' as const, actorName: '박하나' }] },
  { crewId: 'c2', crewName: '두리크루', teachers: [], members: [{ membershipId: 'm3', name: '최학생', status: 'unchecked' as const, actorName: '' }] },
]
beforeEach(() => { vi.spyOn(api, 'allAttendance').mockImplementation(async () => crews()) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('모든 크루 학생을 한 화면에 띄우고 누른 학생만 저장한다', async () => {
  const markAll = vi.spyOn(api, 'markAll').mockResolvedValue([])
  render(<AllAttendance actorName="이임원" onLeave={() => undefined} />)
  fireEvent.click(await screen.findByRole('button', { name: '최학생 출석' }))
  expect(screen.getByRole('button', { name: '최학생 출석' })).toHaveAttribute('aria-pressed', 'true')
  await waitFor(() => expect(markAll).toHaveBeenCalledWith(expect.any(String), 'c2', ['m3'], 'present'))
  // 같은 버튼을 다시 누르면 취소된다.
  fireEvent.click(screen.getByRole('button', { name: '이학생 출석' }))
  await waitFor(() => expect(markAll).toHaveBeenLastCalledWith(expect.any(String), 'c1', ['m2'], 'unchecked'))
})

it('저장하지 못하면 원래대로 되돌리고 누구인지 알린다', async () => {
  vi.spyOn(api, 'markAll').mockRejectedValue(new Error('연결 끊김'))
  render(<AllAttendance actorName="이임원" onLeave={() => undefined} />)
  fireEvent.click(await screen.findByRole('button', { name: '김학생 결석' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('김학생')
  expect(screen.getByRole('button', { name: '김학생 결석' })).toHaveAttribute('aria-pressed', 'false')
})

it('나머지 결석 처리는 미체크 학생만 크루별로 보낸다', async () => {
  vi.stubGlobal('confirm', () => true)
  const markAll = vi.spyOn(api, 'markAll').mockResolvedValue([])
  render(<AllAttendance actorName="이임원" onLeave={() => undefined} />)
  fireEvent.click(await screen.findByRole('button', { name: '미체크 2명 모두 결석 처리' }))
  await waitFor(() => expect(markAll.mock.calls.map((call) => call.slice(1))).toEqual([['c1', ['m1'], 'absent'], ['c2', ['m3'], 'absent']]))
  vi.unstubAllGlobals()
})
