# 쓰는 법 — 어디가 진짜인지

입력은 어느 기기에서든 Claude에, 확인·기록은 윈도우 PC에서. 이 한 장이 기준입니다.

## 규칙

| 무엇 | 진짜(기준) | 나머지는 |
|---|---|---|
| 모든 앱의 **코드** | GitHub `main` | 윈도우 폴더는 복사본. 고칠 일은 Claude(클라우드)가 GitHub에 올리고, 윈도우는 `git pull`만 |
| 10개 앱의 **기록** (music 제외) | 윈도우 브라우저의 `https://kingjnu-sakayume.github.io/<앱>/` | `127.0.0.1`·`localhost`로는 열지 않음(개발할 때만). 주소가 다르면 브라우저 저장소도 달라서, 같은 앱이 두 개로 갈라짐 |
| **music** 기록·자산 | 윈도우 `http://127.0.0.1:5173/` + 저장소의 `lyrics-local/`·`art-wide/`(git 제외) | music Pages 배포는 하지 않음 |
| **Life Board** | `https://kingjnu-sakayume.github.io/board/` | music 타일도 Hub를 거쳐 오므로 Pages 보드에 그대로 나옴 |

왜: 앱 기록은 전부 브라우저 저장소(localStorage·IndexedDB)에 있고, 브라우저는 주소(origin)마다 저장소를 따로 둡니다. `127.0.0.1:8080/board`와 `github.io/board`는 기록도, Life Hub 연결도 서로 다른 별개의 앱입니다.

## 윈도우 즐겨찾기

| 앱 | 주소 |
|---|---|
| Life Board (시작 페이지로) | https://kingjnu-sakayume.github.io/board/ |
| PALATE | https://kingjnu-sakayume.github.io/food/ |
| 켜켜이 | https://kingjnu-sakayume.github.io/kyeokyeoi/ |
| 업적 라이브러리 | https://kingjnu-sakayume.github.io/achievement/ |
| 책장 | https://kingjnu-sakayume.github.io/letterbookxd/ |
| 역 도장깨기 | https://kingjnu-sakayume.github.io/sub/ |
| AniMan | https://kingjnu-sakayume.github.io/animan/ |
| 일기 룰렛 | https://kingjnu-sakayume.github.io/diaryroulette/ |
| Decision | https://kingjnu-sakayume.github.io/decision/ |
| ELO Sorter | https://kingjnu-sakayume.github.io/elosorter/ |
| music | http://127.0.0.1:5173/ (`music-실행.bat`) |

브라우저는 하나로 정합니다(예: Chrome 기본 프로필). 브라우저나 프로필이 달라도 저장소가 갈라집니다.

## 하루 흐름

1. 어느 기기에서든 Claude에 말함: "점심에 OO 먹었어", "OO 3권 다 읽었어". 여러 건을 한 번에 말하면 카드 하나로 모아 줌. "이번 주 뭐 했지"라고 물으면 최근 기록을 보여 줌(처음 한 번 Life Hub를 다시 연결하고 「최근 기록 모아 보기」를 켜야 함).
2. Claude가 Life Hub에 **제안**을 올림 → 대화 카드에서 승인하거나, 그냥 둠.
3. 윈도우에서 보드를 열면 「받은 제안」 수가 보임 → 해당 앱을 열면 앱이 제안을 가져와 저장(승인된 건 자동 반영, 아니면 앱 수신함에서 승인).
4. music 앨범 감상은 매시간 Spotify 기록에서 자동 제안 → Claude에 "review_listening" 또는 music 앱에서 확인.

## 한 번만 하는 정리

### 1. 코드: 윈도우 폴더 = GitHub main

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\audit-windows.ps1 -Root "<저장소들이 있는 폴더>"
```

결과를 Claude에 붙여 넣으면 폴더별로 무엇을 할지 정해 줍니다. `OK`가 아닌 줄만 보면 됩니다.

- `NEEDS-PULL` → `git pull`
- `NOT-ON-MAIN` → `git switch main` 후 `git pull`
- `LOCAL-ONLY-WORK` → 살릴 변경이면 브랜치로 push, 아니면 버림(Claude와 같이 판단)
- music의 `LocalData`(`art-wide`, `lyrics-local`)는 git에 안 올라가는 게 정상. 이 폴더들은 따로 백업(OneDrive 등).

### 2. 기록: 127.0.0.1에 쌓인 것이 있으면 github.io로 이사

앱마다 한 번씩, 예전에 쓴 로컬 주소(`127.0.0.1:…`, `localhost:…`)를 열어 기록이 있는지 확인합니다.

| 앱 | 있으면 |
|---|---|
| 책장 | 로컬에서 `/settings` → 내보내기 → github.io에서 같은 화면 → 불러오기(미리보기 후 적용) |
| AniMan | ⚙ 설정 › 백업 내보내기 → github.io에서 불러오기(병합) |
| PALATE | 설정 → JSON 백업 → github.io에서 복원 |
| 그 밖의 앱 | 앱 설정의 백업 내보내기/불러오기 |
| Life Board | 위젯 설정·배치를 github.io에서 다시 맞춤(로컬 브라우저에만 있던 값) |

옮긴 뒤 로컬 주소 쪽은 「Life Hub 연결 해제」. github.io 쪽에서 각 앱이 연결돼 있는지 확인.

### 3. music을 켜 두기

`Win + R` → `shell:startup` → 열린 폴더에 `music-실행.bat`의 **바로 가기**를 넣으면 로그인할 때 자동으로 뜹니다.

### 4. Life Hub 배포 변수

GitHub → life-hub → Settings → Secrets and variables → Actions → Variables:

- 남김: `HUB_MUSIC_LOCAL_REDIRECT_URI` = `http://127.0.0.1:5173/lifehub/`
- 비움: `HUB_BOARD_LOCAL_REDIRECT_URI`와 그 밖의 `HUB_*_LOCAL_REDIRECT_URI`
- `HUB_MUSIC_REDIRECT_URI`(공개 주소)는 비워 둬도 됨

바꾼 뒤 Actions → **Deploy (Cloudflare)** 실행.
