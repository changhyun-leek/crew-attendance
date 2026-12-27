# 운영 배포

## 현재 운영 경로

운영 주소는 https://changhyun-leek.github.io/crew-attendance/ 입니다. 기존 Supabase Free 프로젝트가 공유 저장소이고, GitHub Pages에서 화면을 배포합니다. 같은 Supabase 프로젝트에 다른 앱의 기능도 있어 명단 작업은 출석 앱 스키마와 서버 함수에서 진행합니다. 적용된 마이그레이션 목록을 확인하고 이 저장소의 과거 로컬 이력을 공유 프로젝트에 일괄 적용하지 마세요.

학생·교사 명단 전환은 임원 화면의 **명단 교체**에서 실행합니다. 교체 직전 상태는 `roster_changes`에 남아 화면에서 되돌릴 수 있습니다. 2026년 1회 이관은 아래 이력으로 남아 있습니다. 이전 연도 출석을 보존하고, 등록 교적부 인적사항은 일반 출석 보고와 별도로 취급합니다.

Android APK는 Windows의 JDK와 Android SDK 빌드 도구 35.0.0을 사용해 `android/build.ps1`로 서명·검증합니다. 빌드에는 `SAEBYEOKISEUL_KEYSTORE`과 `SAEBYEOKISEUL_KEY_PASSWORD` 환경변수가 필요합니다. 버전 업데이트에 같은 서명키를 사용합니다. APK와 PC·iOS 설치형 웹앱 모두 같은 운영 주소를 엽니다. Vite가 번들의 배포 버전과 같은 `deploy-stamp.json`을 생성합니다. Pages 배포 후 세 기기에서 버전을 확인하고, 로그인 첫 화면에서 새 화면으로 이동합니다. 활동 중인 교사와 임원에게는 저장 후 갱신 안내가 표시됩니다.

Android 실행 껍데기를 수정했을 때는 `versionCode`를 높여 서명한 APK를 `android-v<versionName>` 릴리스의 `saebyeokiseul-android.apk`로 올립니다. 파일을 확인한 뒤 `public/android-release.json`의 `versionCode`, `versionName`, `sha256`, `size`를 일치시켜 배포합니다. Android 앱 1.1.0부터 피드를 읽어 APK를 다운로드하고, 서명과 패키지·버전을 확인한 뒤 Android 표준 설치 화면을 사용합니다.

## 1. 기존 데이터 백업

```powershell
node scripts/backup-legacy.mjs
```

기존 V1 테이블은 공개 권한을 닫았으므로 운영 관리자 키를 안전한 환경변수로 전달합니다. 출력된 인원·출석 건수를 기록하고 `legacy-backups` 파일을 별도 보관합니다.

## 2. Supabase 연결

```powershell
npx supabase login
npx supabase link --project-ref zzavmguguvuqgdblmkcj
npx supabase db push
```

마이그레이션은 기존 `crew_members`, `attendance`를 삭제하지 않고 신규 테이블로 복사합니다.

## 3. 서버 비밀값과 함수

서로 다른 충분히 긴 임의 문자열 세 개와 Web Push용 VAPID 키 쌍을 준비합니다.

```powershell
npx web-push generate-vapid-keys
npx supabase secrets set PIN_PEPPER="<32자 이상 임의 문자열>" ACTIVATION_PEPPER="<PIN_PEPPER와 다른 32자 이상 문자열>" BOOTSTRAP_ADMIN_CODE="<일회용 초기 설정 코드>"
npx supabase secrets set VAPID_PUBLIC_KEY="<생성된 Public Key>" VAPID_PRIVATE_KEY="<생성된 Private Key>" VAPID_SUBJECT="https://changhyun-leek.github.io/crew-attendance/"
npx supabase secrets set MASTER_PIN="<관리자만 아는 4~6자리 숫자>"
npx supabase functions deploy crew-api --no-verify-jwt
```

`PIN_PEPPER`는 변경하면 기존 교사의 PIN 로그인이 불가능해집니다. `ACTIVATION_PEPPER`는 최초 PIN 본인 확인값을 만드는 별도 키입니다. `VAPID_PRIVATE_KEY`를 바꾸면 기존 알림 구독을 다시 받아야 할 수 있으므로 모두 안전하게 보관합니다. `MASTER_PIN`은 관리자가 어떤 교사·임원 카드에서든 그 사람의 PIN 대신 입력하면 로그인되는 마스터 키입니다. 설정하지 않으면(빈 값) 비활성화되며, 사용될 때마다 `account_security_events`에 `master_key_login`으로 기록됩니다. 코드 저장소는 공개 저장소이므로 이 값은 절대 소스에 하드코딩하지 말고 secrets로만 관리합니다.

## 4. 최초 임원 계정

임원이 아직 한 명도 없을 때만 `bootstrap-executive` 요청이 허용됩니다. 최초 계정 생성 후에는 같은 요청이 자동 차단됩니다.

```json
{
  "action": "bootstrap-executive",
  "bootstrapCode": "서버에 설정한 일회용 코드",
  "name": "임원 이름",
  "pin": "6자리 숫자",
  "role": "executive"
}
```

이후 교사·임원·크루는 임원 화면에서 등록합니다.

## 5. 2026 교적부 명단 이관

최초 임원으로 로그인한 뒤, 로컬 교적부 PDF를 `scripts/import_2026_roster.py`로 한 번만 이관합니다. 스크립트는 이름·크루·휴대폰 끝 4자리만 메모리에서 처리하며 생년월일, 주소, 학교, 부모 정보, 비고는 읽거나 전송하지 않습니다. 휴대폰 끝 4자리는 서버에서 즉시 HMAC으로 바뀌며 원문으로 저장되지 않습니다.

- 일반 크루 22개, 학생 136명, 새가족 1명, 교사 34명 수가 맞지 않으면 자동 중단됩니다.
- `구예영크루` 담당자는 이관 시 `김유진` 선생님으로 배정됩니다.
- 기존 계정과 출석 기록은 보존하고 새 명단만 보충합니다.
- 실행에 필요한 임원 액세스 토큰은 명령줄이나 문서에 쓰지 말고 현재 PowerShell 세션의 `CREW_ADMIN_ACCESS_TOKEN` 환경변수로만 전달합니다.

## 6. 검증 후 GitHub Pages 전환

1. `npm run check`
2. 데모 화면과 실제 Supabase 연결 화면 확인
3. 교사 기기에서 `알림 켜기` 후 임원 화면에서 독려 알림 수신 확인
4. 새 교사가 이름을 눌러 바로 들어가는지, 비활성 교사가 목록에 없는지 확인
5. `교적부 XLSX`를 실제 Excel에서 열어 12개 열, 크루 병합, 빈 개인정보 열 확인
6. 기존/신규 명단 수와 날짜별 출석 건수 비교
7. GitHub Actions secret `VITE_SUPABASE_PUBLISHABLE_KEY` 등록
8. Pages Source를 `GitHub Actions`로 변경
9. main 브랜치 배포

기존 테이블은 30일 동안 삭제하지 말고 읽기 전용 백업으로 유지합니다.
