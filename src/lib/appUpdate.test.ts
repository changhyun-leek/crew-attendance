import { describe, expect, it } from 'vitest'
import { isNewRelease, readAppRelease, releaseUrl } from './appUpdate'

describe('공통 배포 버전 확인', () => {
  const previous = { commit: 'a'.repeat(40), builtAt: 10 }
  const latest = { commit: 'b'.repeat(40), builtAt: 20 }

  it('시간상 뒤의 다른 빌드만 새 버전으로 선택한다', () => {
    expect(isNewRelease(previous, latest)).toBe(true)
    expect(isNewRelease(latest, previous)).toBe(false)
    expect(isNewRelease(previous, { ...previous, builtAt: 30 })).toBe(false)
  })

  it('잘못된 버전 응답은 무시하고 설치 역할 경로를 보존한다', () => {
    expect(readAppRelease(latest)).toEqual(latest)
    expect(readAppRelease({ commit: 'https://elsewhere.test', builtAt: 20 })).toBeNull()
    expect(readAppRelease({ commit: previous.commit })).toBeNull()
    const url = new URL(releaseUrl('https://example.test/crew-attendance/?role=teacher#section', latest.commit))
    expect(url.searchParams.get('role')).toBe('teacher')
    expect(url.searchParams.get('app-release')).toBe(latest.commit)
    expect(url.hash).toBe('#section')
  })
})
