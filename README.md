# 서울시 청년안심주택 공고 모아보기

서울시 청년안심주택 누리집(soco.seoul.go.kr)의 **공개 입주자 모집공고**를 12시간마다 자동으로 모아
JSON과 단지 사진으로 저장하고, HTML 파일 하나로 볼 수 있게 만든 프로젝트입니다.

## 구성

| 경로 | 설명 |
| --- | --- |
| `scripts/soco.mjs` | 서울시 공개 데이터 접근 (요청 간격 1초, 재시도 3회) |
| `scripts/parse.mjs` | 공고 본문·일정·임대조건 파싱 |
| `scripts/preflight.mjs` | 목록/상세/PDF/사진 접속 사전 점검 |
| `scripts/collect.mjs` | 수집 → `docs/data/notices.json`, `docs/images/` |
| `scripts/template.html` | 화면 템플릿 (CSS·JS 내장) |
| `scripts/build-html.mjs` | 템플릿 + 데이터 → 단일 HTML 파일 |
| `.github/workflows/collect.yml` | 자동 수집 (KST 08:17 / 20:17) |
| `docs/` | GitHub Pages 공개 폴더 (데이터·사진·웹 화면) |

## 수집 규칙

- 최근 60일 게시글을 후보로 삼고, **청약 마감 일시가 지나지 않은 공고**만 새로 담습니다.
- 한 번 담은 공고는 마감되어도 지우지 않고 화면에서 **완료**로 옮깁니다.
- 공고는 `boardId` 기준으로 갱신하므로 중복이 생기지 않습니다.
- 일부 공고가 실패해도 나머지는 저장하고, 전체 실패 시 기존 데이터를 유지합니다.

## 로컬 실행

```bash
npm ci
node scripts/preflight.mjs                 # 접속 점검
node scripts/collect.mjs                   # 수집
node scripts/build-html.mjs                # HTML 생성 (site.config.json 의 pagesBase 사용)
```

## 자료 출처

서울시 청년안심주택 누리집의 공개 모집공고, 단지 정보, 단지 사진.
실제 신청 조건과 일정은 공고문 원문을 확인하세요.
