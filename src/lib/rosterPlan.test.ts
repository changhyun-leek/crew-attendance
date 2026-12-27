import readExcel from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { planRoster, type RosterState } from '../../supabase/functions/crew-api/rosterPlan'
import { buildRosterWorkbook } from './registryXlsx'
import { parseRoster, textValue } from './rosterParse'
import { parseStaffText } from './rosterSections'

const state: RosterState = {
  revision: 'r',
  staff: [{ id: 'e', name: '이임원', role: 'executive', active: true }, { id: 'admin', name: '임원 관리자', role: 'executive', active: true },
    { id: 'a', name: '박하나', role: 'teacher', active: true }, { id: 'b', name: '최두리', role: 'teacher', active: true }, { id: 'x', name: '정옛날', role: 'teacher', active: false }],
  crews: [{ id: 'c1', name: '박하나크루', year: 2026, active: true }, { id: 'c2', name: '최두리크루', year: 2026, active: true }, { id: 'c3', name: '빈담당크루', year: 2026, active: true }, { id: 'n', name: '새가족', year: 2026, active: true }],
  assignments: [{ crewId: 'c1', profileId: 'a', primary: true }, { crewId: 'c2', profileId: 'b', primary: true }],
  students: [{ id: 'm5', studentId: 's5', crewId: 'c3', name: '담당없음', status: 'active' }, { id: 'm1', studentId: 's1', crewId: 'c1', name: '김같음', status: 'active' }, { id: 'm2', studentId: 's2', crewId: 'c2', name: '김같음', status: 'long_absence' },
    { id: 'm3', studentId: 's3', crewId: 'c1', name: '고졸업', status: 'active' }, { id: 'm4', studentId: 's4', crewId: 'n', name: '한손님', status: 'active' }],
}
let id = 0
const plan = (input: Parameters<typeof planRoster>[0], from = state) => planRoster(input, from, 'e', () => 'new' + ++id)
const header = (first: string) => [first, '이름', '생년월일', '나이(26년)', '학년(26년)', '핸드폰']

describe('크루 편성표 읽기', () => {
  const sheet = [['중등부(27.12.20)'], header('27년 박하나크루(2)'), ['박하나크루', '박하나b', 'x', '', '', '1'], ['박하나크루', '김같음', 'x', '15', '중2', ''], ['', '새학생', '', '13', '초6', ''],
    header('27년 최두리 + 이임원 크루(3)'), ['최두리크루', '김같음', 'x', '15', '중2', ''], ['', '백 찬', '', '13', '초6', ''], ['', '', '', '', '', '', '메모'],
    header('27년'), ['정새롬 선생님', '문한명', 'x', '13', '초6', ''], ['특이사항'], ['남매 - 자매']]
  const other = [['26년 크루', '이름', '생년월일', '나이(26년)', '학년(26년)', '핸드폰'], ['박하나크루', '고졸업', 'x', '19', '고3', '']]

  it('머리글로 새 크루를, 첫 열로 지난 크루를 읽고 담당교사와 다른 시트는 뺀다', () => {
    const parsed = parseRoster([{ fileName: '편성.xlsx', tables: [sheet, other] }])
    expect(parsed.issues).toEqual([])
    expect(parsed.year).toBe(2027)
    expect(parsed.staffListed).toBe(false)
    expect(parsed.crews.map((crew) => [crew.name, crew.teacherName, crew.assistants, crew.students])).toEqual([
      ['박하나크루', '박하나', [], ['김같음', '새학생']], ['최두리크루', '최두리', ['이임원'], ['김같음', '백 찬']], ['정새롬크루', '정새롬', [], ['문한명']]])
    expect(parsed.crews[0].from).toEqual({ 김같음: '박하나크루' })
    expect(parsed.notes.join()).toContain('3명이라고 적혀 있는데 2명')
  })
})

describe('명단 비교', () => {
  it('새 연도로 바꾸면 동명이인을 지난 크루로 구분해 잇고, 새가족은 이어간다', () => {
    const { plan: next, changes } = plan({ year: 2027, staff: null, crews: [
      { name: '박하나크루', teacherName: '박하나', students: ['김같음'], from: { 김같음: '최두리크루' } },
      { name: '최두리크루', teacherName: '최두리b', assistants: ['이임원'], students: ['김같음', '새학생'], from: { 김같음: '박하나크루' } }] })
    const crewA = next.crews.find((crew) => crew.name === '박하나크루')!.id
    expect(next.moves.find((move) => move.id === 'm2')?.crewId).toBe(crewA)
    expect(next.leaves).toEqual(['m5', 'm3'])
    expect(next.endCrews).toEqual(['c1', 'c2', 'c3', 'n'])
    expect(changes.crewsEnded).not.toContain('새가족')
    expect(changes).toMatchObject({ newYear: true, total: 4, studentsAdded: [{ name: '새학생', crew: '최두리크루' }] })
    expect(next.assignments.filter((item) => !item.primary)).toHaveLength(1)
  })

  it('누구인지 알 수 없는 동명이인은 멈추고, 편성표에만 있는 담당교사는 새로 넣는다', () => {
    expect(() => plan({ year: 2027, staff: null, crews: [{ name: '정새롬크루', teacherName: '박하나', students: ['김같음'] }] })).toThrow('두 명 이상')
    const { plan: next, changes } = plan({ year: 2027, staff: [{ name: '박하나' }], crews: [{ name: '정새롬크루', teacherName: '정새롬', students: ['문한명'] },
      { name: '정옛날크루', teacherName: '정옛날', students: ['새학생'] }, { name: '최두리크루', teacherName: '최두리', students: [] }] })
    expect(changes).toMatchObject({ staffAdded: ['정새롬', '정옛날'], staffRemoved: [] })
    expect(next.staff.map((person) => person.name)).toEqual(['정옛날', '정새롬'])
  })

  it('교사만 바꾸면 학생은 그대로 두고, 올린 임원과 관리용 계정은 빠지지 않는다', () => {
    const { plan: next, changes } = plan({ year: 0, staff: [{ name: '박하나', role: 'executive' }, { name: '정옛날' }, { name: '새교사', role: 'teacher' }], crews: null })
    expect(changes).toMatchObject({ staffAdded: ['정옛날', '새교사'], staffRemoved: ['최두리'], roleChanges: [{ name: '박하나', role: 'executive' }], studentsLeft: [] })
    expect(next.assignments).toEqual([{ crewId: 'c1', profileId: 'a', primary: true }])
    expect(next.moves.length + next.leaves.length + next.endCrews.length).toBe(0)
  })

  it('내려받은 명단을 고치지 않고 다시 올리면 아무것도 바뀌지 않는다', async () => {
    const book = await readExcel(Buffer.from(buildRosterWorkbook(state)))
    const parsed = parseRoster([{ fileName: '명단.xlsx', tables: book.map((sheet) => sheet.data.map((row) => row.map(textValue))) }])
    expect(parsed.issues).toEqual([])
    const { plan: next } = plan({ year: 2026, staff: parsed.staff, crews: parsed.crews })
    expect([next.staff, next.endCrews, next.moves, next.adds, next.leaves]).toEqual([[], [], [], [], []])
    expect(next.assignments).toEqual(expect.arrayContaining(state.assignments))
  })
})

it('한글 문서에서 복사한 교사 명단 글을 읽는다', () => {
  const text = `27년 청소년부 교사 명단(총 7명)
1. 교역자(1명) : (고등부) 공예시 전도사
2. 임  원(2명)
- 부감 도  담
- 회계 김겸직(보조교사 병행)
3. 마하나임(1명) : 정하임
4. 크루별 교사(3명)
중등부(2명)\t고등부(1명)
1.박하나\t1. 최두리
2.김겸직`
  expect(parseStaffText(text)).toEqual([{ name: '공예시', role: 'executive' }, { name: '도담', role: 'executive' }, { name: '김겸직', role: 'executive' },
    { name: '정하임' }, { name: '박하나', role: 'teacher' }, { name: '최두리', role: 'teacher' }])
})
