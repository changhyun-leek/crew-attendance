import { describe, expect, it } from 'vitest'
import { applyPlan, planEdit, type BoardState, type RosterEdit } from '../../supabase/functions/crew-api/rosterEdit'

const start: BoardState = {
  revision: 'r',
  staff: [{ id: 'e', name: '이임원', role: 'executive', active: true }, { id: 'a', name: '박하나', role: 'teacher', active: true },
    { id: 'b', name: '최두리', role: 'teacher', active: true }, { id: 'x', name: '정옛날', role: 'teacher', active: false }],
  crews: [{ id: 'c1', name: '하나크루', year: 2026, active: true }, { id: 'c2', name: '두리크루', year: 2026, active: true }, { id: 'n', name: '새가족', year: 2026, active: true }],
  assignments: [{ crewId: 'c1', profileId: 'a', primary: true }, { crewId: 'c2', profileId: 'b', primary: true }],
  students: [{ id: 'm1', studentId: 's1', crewId: 'c1', name: '김학생', status: 'long_absence' }],
  left: [{ id: 'm9', studentId: 's9', name: '한옛날', crew: '두리크루' }],
}
let id = 0
const newId = () => 'new' + ++id
const run = (edit: RosterEdit, state = start) => applyPlan(state, planEdit(edit, state, 'e', newId).plan, newId)
const crewTeachers = (state: BoardState, crewId: string) => state.assignments.filter((item) => item.crewId === crewId).map((item) => item.profileId + (item.primary ? '*' : ''))

describe('명단 편집판', () => {
  it('선생님 자리를 서로 바꾸거나 함께 맡게 한다', () => {
    const swapped = run({ kind: 'place-teacher', profileId: 'a', crewId: 'c2', mode: 'swap' })
    expect([crewTeachers(swapped, 'c1'), crewTeachers(swapped, 'c2')]).toEqual([['b*'], ['a*']])
    const joined = run({ kind: 'place-teacher', profileId: 'a', crewId: 'c2', mode: 'join' })
    expect([crewTeachers(joined, 'c1'), crewTeachers(joined, 'c2')]).toEqual([[], ['b*', 'a']])
    // 담당이 빠지면 함께 맡던 선생님이 담당이 된다.
    expect(crewTeachers(run({ kind: 'remove-teacher', profileId: 'b' }, joined), 'c2')).toEqual(['a*'])
  })

  it('선생님을 빼면 크루에서도 빠지고, 같은 이름으로 다시 넣으면 원래 계정을 되살린다', () => {
    const removed = run({ kind: 'remove-teacher', profileId: 'a' })
    expect(removed.staff.find((person) => person.id === 'a')?.active).toBe(false)
    expect(crewTeachers(removed, 'c1')).toEqual([])
    const back = run({ kind: 'add-teacher', name: '박하나', crewId: 'c1' }, removed)
    expect(crewTeachers(back, 'c1')).toEqual(['a*'])
    expect(back.staff).toHaveLength(4)
  })

  it('본인과 마지막 임원은 뺄 수 없다', () => {
    expect(() => run({ kind: 'remove-teacher', profileId: 'e' })).toThrow('본인')
    expect(() => planEdit({ kind: 'remove-teacher', profileId: 'e' }, start, 'other', newId)).toThrow('임원이 한 명')
  })

  it('학생을 옮기고 빼고 다시 넣어도 장기결석 상태와 같은 사람임이 유지된다', () => {
    const moved = run({ kind: 'move-student', membershipId: 'm1', crewId: 'c2' })
    expect(moved.students).toMatchObject([{ studentId: 's1', crewId: 'c2', status: 'long_absence' }])
    const gone = run({ kind: 'remove-student', membershipId: 'm1' })
    expect(gone.students).toHaveLength(0)
    expect(gone.left[0]).toMatchObject({ studentId: 's1', crew: '하나크루' })
    expect(run({ kind: 'restore-student', membershipId: 'm9', crewId: 'c1' }).students.at(-1)).toMatchObject({ studentId: 's9', status: 'active' })
  })

  it('헷갈리거나 위험한 입력은 막는다', () => {
    expect(() => run({ kind: 'add-student', name: '김학생', crewId: 'c2' })).toThrow('이미 하나크루에')
    expect(() => run({ kind: 'end-crew', crewId: 'c1' })).toThrow('학생이 남아')
    expect(() => run({ kind: 'rename-crew', crewId: 'c1', name: '두리 크루' })).toThrow('이미 쓰였')
    expect(() => run({ kind: 'place-teacher', profileId: 'a', crewId: 'n' })).toThrow('새가족')
    expect(() => run({ kind: 'move-student', membershipId: '없음', crewId: 'c2' })).toThrow('그사이')
  })
})
