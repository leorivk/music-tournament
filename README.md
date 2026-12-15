# 곡드컵 · 음악 이상형 월드컵

친구들이 각자 좋아하는 노래의 유튜브·스포티파이 링크를 폰으로 미리 내고, 모인 자리에서 노트북이나 TV 한 화면으로 1:1 토너먼트를 진행해 "우리 모임의 최애곡"을 뽑는 웹앱이에요. 사내 동호회 같은 지인 모임용 도구예요.

## 흐름

1. **방 만들기** (호스트): 제목, 1인당 곡 수(기본 2곡), 최대 강수(기본 16강, 최대 32강), 곡당 듣는 시간(기본 30초)을 정해요.
2. **초대**: 초대 링크나 6자리 코드를 단톡방에 올려요. 참가자는 닉네임만 넣고 들어와요(회원가입 없음).
3. **곡 내기** (각자 폰): 링크를 붙여넣으면 제목·썸네일 미리보기가 떠요. 유튜브 곡은 하이라이트 시작 시간을 정할 수 있어요. 다른 사람이 낸 곡은 안 보여요.
4. **마감과 대진**: 호스트가 마감하면 곡을 섞어 대진표를 만들어요. 2의 거듭제곱이 아니면 부전승으로 맞추고(예: 13곡 → 3곡 부전승, "8강 진출전" 5판), 같은 사람이 낸 곡끼리는 첫 판에서 안 붙게 해요. 최대 강수보다 많으면 무작위로 줄이되 사람마다 최소 1곡은 남겨요.
5. **같이 진행** (호스트 화면): 두 곡을 차례로 틀고, 다 같이 정한 곡을 호스트가 눌러요. 직전 선택은 되돌릴 수 있고, 고를 때마다 서버에 저장돼서 새로고침해도 이어져요.
6. **결과**: 우승곡, 누가 어떤 곡을 냈는지, 전체 대진표를 공개해요. 결과 링크는 누구나 볼 수 있어요.

### 받는 링크

| 링크 | 받나 |
| --- | --- |
| 유튜브 영상 하나 (youtube.com/watch, youtu.be, music.youtube.com, shorts) | 받음. `t=` 값은 하이라이트 시작점으로 가져옴 |
| 스포티파이 곡 하나 (open.spotify.com/track, spotify:track:, spotify.link) | 받음 |
| 유튜브 재생목록, 스포티파이 앨범·플레이리스트·아티스트 | 안 받음 ("곡 하나의 링크를 넣어 주세요") |
| 스포티파이 팟캐스트, 다른 플랫폼(애플뮤직·멜론 등) | 안 받음 |
| 퍼가기가 막혔거나 비공개·삭제된 유튜브 영상 | 안 받음 |
| 같은 방에 이미 있는 곡 | 안 받음 (누가 냈는지는 숨김) |

- 재생목록 안에서 복사한 유튜브 영상 링크(`watch?v=…&list=…`)는 그 영상 하나로 받아요.
- 제목이 비슷한 곡이 이미 있으면(유튜브와 스포티파이에 같은 곡) 막지는 않고 경고만 띄워요.
- 15분이 넘는 영상은 "이 영상이 맞나요?" 확인을 한 번 받아요. 영상 길이는 YouTube Data API 키가 있을 때만 알 수 있어요.

### 진행 화면 단축키

| 키 | 동작 |
| --- | --- |
| `1` / `2` | 왼쪽 / 오른쪽 곡 처음부터 듣기 |
| `Space` | 지금 곡 재생·멈춤 |
| `R` | 지금 곡 처음부터 |
| `←` / `→` | 왼쪽 / 오른쪽 곡 승리 |
| `Z` 또는 `Backspace` | 직전 선택 되돌리기 |
| `T` | 대진표 보기 |
| `F` | 전체화면 |

진행 전에 상단의 **재생 테스트**로 이 브라우저에서 유튜브·스포티파이 소리가 나는지 확인하세요. 스포티파이는 브라우저에서 스포티파이(주로 프리미엄)에 로그인돼 있으면 전체 곡이, 아니면 30초 미리듣기만 나올 수 있어요(공식 문서에 없는 동작이라 보장되지 않아요). 미리듣기만 나와도 그대로 진행하면 돼요.

## 구조

- **Cloudflare Workers** 하나에 화면(정적 파일)과 API(`/api/*`)를 같이 올려요.
- **Cloudflare D1**(SQLite)에 방·참가자·곡·대결을 저장해요. 테이블은 워커가 첫 요청 때 자동으로 만들어요.
- **React + Vite** 화면(SPA). 라우터 등 다른 라이브러리는 쓰지 않아요.
- 재생은 유튜브 IFrame Player API와 스포티파이 Embed iFrame API, 공식 임베드 플레이어로만 해요. 음원은 저장하지 않아요.
- 곡 정보: 유튜브는 YouTube Data API 키가 있으면 그걸로(길이·퍼가기 허용까지), 없으면 oEmbed로 가져와요. 스포티파이는 oEmbed와 곡 페이지의 공개 메타 태그(아티스트명)만 써요. Spotify Web API는 쓰지 않아요.

```
worker/          API (Cloudflare Worker)
  index.ts       라우팅과 API
  links.ts       링크 해석(유튜브·스포티파이 판별, 거부 사유)
  meta.ts        제목·아티스트·썸네일·길이 가져오기
  bracket.ts     대진 생성(부전승, 같은 제출자 피하기, 강수 줄이기)
  schema.ts      D1 테이블 자동 생성
src/             화면 (React)
  pages/Home     방 만들기, 코드로 입장
  pages/Join     참가자: 닉네임 입장, 곡 내기     → /r/:코드
  pages/Host     호스트: 초대, 제출 현황, 마감    → /h/:코드
  pages/Play     진행 화면                        → /h/:코드/play
  pages/Result   결과                             → /r/:코드/result
  players.tsx    유튜브·스포티파이 플레이어
shared/types.ts  화면과 API가 같이 쓰는 타입
migrations/      D1 스키마 (직접 관리하고 싶을 때만)
```

## 로컬에서 실행하기

Node.js 20 이상이 필요해요.

```bash
npm install
npm run dev
```

http://localhost:8787 을 열면 돼요. 로컬 D1은 `.wrangler/` 폴더에 자동으로 만들어져요.

화면을 고치면서 바로바로 보고 싶으면 터미널 두 개에서 각각 실행하고 http://localhost:5173 을 여세요.

```bash
npm run dev:api   # 워커(API)
npm run dev:web   # 화면(Vite, 고치면 바로 반영)
```

(선택) 로컬에서 YouTube Data API 키를 쓰려면 `.dev.vars.example`을 `.dev.vars`로 복사하고 키를 넣으세요. `.dev.vars`는 git에 올라가지 않아요.

```bash
npm test         # 링크 해석·대진 생성 테스트
npm run build    # 타입 검사 + 화면 빌드
```

## Cloudflare에 배포하기

### 1. 저장소 연결 (대시보드)

1. [Cloudflare 대시보드](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Import a repository**.
2. GitHub 계정을 연결하고 `leorivk/music-tournament`를 고르세요.
3. 설정은 이렇게 넣어요.
   - Project name: `music-tournament` (`wrangler.jsonc`의 `name`과 같아야 해요)
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
4. **Deploy**를 누르면 `https://music-tournament.<계정 서브도메인>.workers.dev` 주소로 올라가요. 이후 `main` 브랜치에 푸시할 때마다 자동으로 다시 배포돼요.

### 2. D1 데이터베이스

`wrangler.jsonc`에 `database_id`를 비워 뒀기 때문에, 첫 배포 때 wrangler가 `music-tournament`라는 D1을 자동으로 만들어 연결해요. 테이블도 워커가 첫 요청 때 자동으로 만들어요.

자동 생성이 안 되거나(배포 로그에 D1 관련 오류가 나면) 직접 만든 D1을 쓰고 싶으면:

1. 대시보드 → **Storage & databases** → **D1 SQL database** → **Create** → 이름 `music-tournament`.
2. 만든 DB의 **Database ID**를 복사해 `wrangler.jsonc`의 `d1_databases` 안에 `"database_id": "<ID>"`로 넣고 푸시하세요.

### 3. (선택) YouTube Data API 키

키가 없어도 동작해요. 키를 넣으면 제출할 때 영상 길이(15분 넘는 영상 확인)와 퍼가기 허용 여부를 더 정확히 확인해요. 무료 한도는 하루 10,000 유닛이고 링크 하나에 1 유닛이에요.

1. [Google Cloud 콘솔](https://console.cloud.google.com)에서 프로젝트를 만들고 **API 및 서비스 → 라이브러리**에서 **YouTube Data API v3**를 사용 설정해요.
2. **사용자 인증 정보 → 사용자 인증 정보 만들기 → API 키**로 키를 만들고, 키 제한에서 API를 YouTube Data API v3로만 제한해요.
3. Cloudflare 대시보드 → `music-tournament` 워커 → **Settings → Variables and Secrets → Add** → Type **Secret**, 이름 `YOUTUBE_API_KEY`, 값에 키를 넣고 저장해요.

### 터미널로 배포하고 싶다면

```bash
npx wrangler login
npm run deploy
npx wrangler secret put YOUTUBE_API_KEY   # 선택
```

## 알아 둘 점

- **호스트 권한**은 방을 만든 기기의 브라우저에 저장돼요. 다른 기기(예: TV에 연결한 노트북)에서 진행하려면 호스트 화면의 **호스트 링크 복사**로 받은 링크를 그 기기에서 여세요. 이 링크로는 마감·진행·되돌리기를 할 수 있으니 단톡방에는 올리지 마세요.
- **참가자**도 같은 브라우저로 다시 오면 이어서 곡을 고칠 수 있어요. 다른 기기에서는 새 닉네임으로 들어와야 해요.
- 지인용 도구라 로그인 없이 링크와 기기에 저장된 값으로만 권한을 구분해요. 공개 서비스로 키울 때는 인증과 요청 제한을 따로 붙여야 해요.
- 퍼가기가 막힌 유튜브 영상이 진행 중에 재생이 안 되면(제출 뒤 영상 주인이 설정을 바꾼 경우 등) 화면에 안내가 뜨고, 그냥 다른 곡을 고르면 돼요.
- 출시 전에 YouTube API 서비스 약관과 Spotify 개발자 약관을 한 번 확인하세요.

## 첫 버전에 없는 것

참가자 폰 투표, 각자 모드(각자 폰으로 진행하고 합산), 결과 이미지 카드, 재생목록 내보내기, 회원가입·지난 기록. 기획서의 2단계 이후 항목이에요.
