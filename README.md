
# Sequencer Admin + API (Effects & Caption Controls)

추가 기능
- **사진 효과 프리셋(셀렉트 박스)**: none/mono/vivid/faded/warm/cool/hi_contrast/blur
- **자막 편집**: 위치(top/middle/bottom), 정렬(left/center/right), 폰트크기(px), 라인 간격, marginV(px), 박스 on/off
- 미리보기에 즉시 반영(CSS filter + DOM 스타일), 저장 시 `sequences.json`에 반영 → `meta.json`에 그대로 전달

## 실행
```bash
cd sequencer-api
npm i
npm start
# http://localhost:3301
```

`.env` 예시:
```
PROJECTS_ROOT=/absolute/path/to/projects
PORT=3301
```

## 사용
1) 프로젝트 클릭 → 이미지 선택 → **자동 배치**
2) 타임라인 각 씬에서 **effect / caption 옵션** 수정
3) ▶/⏸/⏹ + 시크바로 프리뷰 → 저장/자막/메타 생성


## 신규 기능
- **시퀀스 초기화/재생성**: 상단 툴바 버튼으로 시퀀스를 빈 상태로 지우거나 재배치
- **자막 설정(전체 적용)**: 좌측 패널에서 위치/정렬/폰트/줄간격/여백/박스 한 번에 설정 → 모든 씬에 적용
- **사진 효과(전체 적용)**: 좌측 패널에서 효과 선택 → 모든 씬에 적용
- **한국어 UI 라벨**: 타임라인 씬 편집 라벨을 한국어로 변경
