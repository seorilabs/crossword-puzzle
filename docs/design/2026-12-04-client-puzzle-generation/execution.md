# 기기 퍼즐 생성 전환 실행 기록

사용자는 2026년 12월 4일 커밋 `4f8b2a5e9e39ea9a80c9330dfc752cf5c03ee789`의 [설계와 출시 범위](design.md)를 승인했다. [실행 이슈 #471](https://github.com/seorilabs/crossword-puzzle/issues/471)에서 세 마켓 공개와 구버전 보호 이후 서버 종료까지 추적한다.

## 기준과 첫 후보

첫 후보 `35d9226c924dde569d8a439785456589a1519a37`의 [GitHub 정적 검사](https://github.com/seorilabs/crossword-puzzle/actions/runs/47350330111)가 통과했다. 12월 4일 운영 스냅샷에서 이전 퍼즐 439판과 manifest 3개, 정답 이력 2개를 읽고 원본을 보관했다. NAS의 `agent-artifacts/crossword-puzzle/2026-12-04-client-puzzle-generation/hosting-baseline-35d9226/TRANSFER-VERIFIED.json`은 445개 파일의 SHA-256과 크기를 대조한 기록이다. 목록 SHA-256은 `f7afbac3ac51803abde8efd10e5f8d39ebfb4a72b11b9d97a803218bdfda9a8c`다.

첫 독립 UI 검수는 `2026-12-04T14:06:05Z`부터 `14:12:44Z`까지 실행했다. 기존 `v1.4.1`에서 실제 타일 입력으로 만든 저장 자료의 네 가지 개발 경로 복원, 각 마켓의 두 언어 자유 풀이와 완료 광고 기회 검사는 통과했다. 자유 퍼즐 제목이 일일 퍼즐로 표시되고 기록 목록에 다른 모드가 섞인 두 지적 때문에 원래 회차 판정은 실패다. 후속 후보는 제목과 목록 구분을 고치고 다시 검수한다. 첫 보고서 SHA-256은 `81afe832b52795d78e4faa413b68eb8cbeff1f907dd5ccd317f024313d2679ec`다.

독립 서비스 검수는 두 언어 각 400일, 4,000판의 보드와 14일 이력 일치를 확인했다. 60일 호환 파일은 현지 날짜가 빠른 영어 사용자의 기존 버전에서도 자정부터 해당 판이 공개 시각을 지난 것으로 보이도록 시각을 조정했다.

두 번째 후보 `53994dc2a2a2fb7043a72c895eba292de6a3dae6`는 [GitHub 정적 검사](https://github.com/seorilabs/crossword-puzzle/actions/runs/47352080790)와 독립 서비스 검수에서 통과했다. 독립 UI 2회차는 `2026-12-04T14:16:17Z`부터 `14:21:36Z`까지 실행했으며 기능 통과, UX 실패다. 자유 판 제목과 기록 데이터 분리는 확인됐다. 정상 언어 전환의 취소에 오류 안내가 뜨고 키보드 진입 때 보드 포커스가 빠지며 Web의 일일 기록에 가시적 제목이 없는 문제가 남았다. 후속 후보에서 이 세 동작을 수정한다. 2회차 보고서 SHA-256은 `3327a66edc119e8b3a78432be719da8d999de4c1ea14579c3b5cfef5a13a9f7e`다.

## 호환 파일 확인

퍼즐 공급의 실제 운영 주소에서 세 manifest, 참조 원본과 정답 이력을 다시 내려받고, 수집 전후 manifest 해시가 같은지 확인한 스냅샷을 사용한다.

```sh
node scripts/verify-local-puzzle-content.mjs --snapshot "$snapshot" --out "$staging" --days 60
```

이 명령은 빈 로컬 폴더에 기존 원본을 복사하고 언어별 마지막 발행일 다음부터 후보와 동일한 판을 채운다. 같은 일일 슬롯에 다른 판이 이미 게시돼 있으면 오류를 낸다. 기존에 공개한 판은 새 내용으로 교체하지 않는다. 한국어 전용 `/puzzles/manifest.json`과 그 원본은 별도로 보존한다. 생성 예약을 중지하기 전에 그 경로 또한 실제 구버전에서 이어지는 동안 요구하는 날짜, 일일 판 수와 난이도를 보충하고 검수한다.

현재 등록된 GCP 운영 경로에서 Cloud Run, Cloud Scheduler와 요청 로그 조회가 권한으로 거부됐다. 등록된 Firebase 운영 연결의 퍼즐 프로젝트 Hosting 사이트 조회도 HTTP 403이었다. 호환 파일의 실제 게시와 리소스 중지·삭제에 해당 권한이 필요하다. 퍼즐 배포의 현재 상태를 공개 URL에서 계속 확인하며 세 마켓 공개, 구버전 전환과 서버 종료는 증거를 각각 기록한다.
