import { join } from 'node:path'
import readExcel from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { csvRows, parseRoster, textValue } from './rosterParse'
import { buildStudentRegistry } from './registryXlsx'

describe('연간 명단 CSV', () => {
  it('임원과 교사를 구분하고 CSV의 선행 0을 유지한다', () => {
    const rows = csvRows('\uFEFF구분,이름,크루,담당교사,역할,휴대전화 끝4자리\r\n교사,예시 임원,,,임원,0042\r\n교사,예시 교사,,,담당교사,0007\r\n학생,예시 학생,햇살 크루,예시 교사,,\r\n')
    expect(parseRoster([{ fileName: 'fixture.csv', tables: [rows] }])).toMatchObject({
      staff: [{ name: '예시 임원', role: 'executive', phoneLast4: '0042' }, { name: '예시 교사', role: 'teacher', phoneLast4: '0007' }],
      crews: [{ name: '햇살 크루', teacherName: '예시 교사', students: ['예시 학생'] }],
      issues: [],
    })
  })

  it('같은 크루의 동명이인과 서로 다른 담당교사를 검토 대상으로 둔다', () => {
    const rows = [['이름', '크루', '담당교사'], ['예시 학생', '햇살 크루', '예시 교사'], ['예시 학생', '햇살크루', '다른 교사']]
    const parsed = parseRoster([{ fileName: 'fixture.xlsx', tables: [rows] }])
    expect(parsed.issues).toHaveLength(2)
    expect(parsed.crews[0].students).toEqual(['예시 학생'])
  })

  it('기존 모양 교적부의 첫 행을 담당교사로 읽고 학생 연락처는 제외한다', () => {
    const rows = [['25년 크루', '26년 크루', '이름', '핸드폰'], ['', '햇살 크루', '예시 교사', '010-0000-0007'],
      ['', '햇살 크루', '예시 학생', '010-0000-0033'], ['', '새가족', '예시 방문자', '010-0000-0066']]
    const parsed = parseRoster([{ fileName: 'fixture.pdf', tables: [rows] }])
    expect(parsed.staff[0].phoneLast4).toBe('0007')
    expect(parsed.crews.map((crew) => crew.students)).toEqual([['예시 학생'], ['예시 방문자']])
    expect(JSON.stringify(parsed)).not.toContain('0033')
    expect(JSON.stringify(parsed)).not.toContain('0066')
  })
})

it('교적부 내보내기는 연락처와 새가족 여부를 XLSX 셀에 문자열로 넣는다', () => {
  const workbook = new TextDecoder().decode(buildStudentRegistry([{ year: 2026, crewName: '햇살 크루', name: '=예시',
    grade: '중1', school: '예시중학교', birthDate: '', phone: '010-0000-9999', guardian: '모', guardianPhone: '', newcomer: true }]))
  expect(workbook).toContain('010-0000-9999')
  expect(workbook).toContain('t="inlineStr"><is><t xml:space="preserve">=예시')
  expect(workbook).toContain('등록 교적부')
})
it('빈 인라인 셀이 있는 두 시트 XLSX에서 교적부와 교사 명단을 읽는다', async () => {
  const file = join(process.cwd(), 'src/test/fixtures/annual-roster-blank-cell.xlsx')
  const workbook = await readExcel(file)
  const roster = parseRoster([{ fileName: 'fixture.xlsx', tables: workbook.map((sheet) => sheet.data.map((row) => row.map(textValue))) }])
  expect(roster.issues).toEqual([])
  expect(roster.staff.map((teacher) => teacher.phoneLast4)).toEqual(['0004', '0082'])
  expect(roster.crews.map((crew) => crew.students)).toEqual([['예시 학생'], ['예시 새가족']])
})
