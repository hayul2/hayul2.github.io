# blog-trends · 블로그 인기검색어 글감 보드

원본 `BlogTrendTracker`(ASP.NET Core + SQLite)의 화면과 기능을 서버 없이 GitHub Pages에서 돌아가는 정적 페이지로 옮긴 버전.

- 주소: https://hayul2.github.io/blog-trends/
- 인기검색어: `data/trends.json` 스냅샷을 읽어서 표시. 자동 갱신 없음.
- 글감 보드: 브라우저 `localStorage`(`blogTrendIdeas.v1`)에 저장. 서버·계정 없음.

## 파일

- `index.html` — 화면
- `styles.css` — 원본 스타일 + 스냅샷 안내용 스타일
- `app.js` — 원본 `app.js`의 렌더링 로직 유지. 서버 API 호출은 localStorage 기반 로컬 구현으로 대체
  (`IdeaTemplateService.cs`, `MarkdownExporter.cs`, `TrendCategorizer` 규칙 이식)
- `data/trends.json` — 인기검색어 스냅샷 (기준 시각·출처 포함)
- `tools/build_trends.py` — 스냅샷 생성 스크립트 (표준 라이브러리만 사용)

## 스냅샷 다시 만들기

```bash
# Google Trends 한국 일간 인기검색어 RSS를 받아 data/trends.json 갱신
python3 blog-trends/tools/build_trends.py

# 네트워크 없이 저장해 둔 RSS 파일로 만들기
python3 blog-trends/tools/build_trends.py --input saved-feed.xml
```

스크립트는 원본 `GoogleTrendsRssParser` / `TrendCategorizer` / `SampleTrendProvider` 규칙을 따른다.

- 피드 순서대로 `rank` 1..n
- 키워드 휴리스틱으로 `여행·맛집`, `IT·개발`, `생활·재테크`, `이슈` 분류
- 실시간 항목이 없는 카테고리는 내장 샘플 5개로 채우고 `source: "sample"`로 표시
- 피드를 받지 못하거나 비어 있으면 전체를 샘플로 채우고 `source: "sample"`로 표시

JSON을 갱신해 커밋·푸시하면 GitHub Pages에 반영된다. 페이지의 "스냅샷 다시 읽기" 버튼은
이 파일을 `cache: 'no-store'`로 다시 읽는 것뿐이며 새로 수집하지 않는다.

## 한계

- 인기검색어는 빌드 시점 스냅샷이라 자동으로 바뀌지 않는다.
- 글감은 저장한 브라우저에만 남는다. 다른 기기·브라우저와 공유되지 않고, 브라우저 저장 데이터를 지우면 함께 사라진다.
- 피드가 비는 경우 `tools/build_trends.py`로 다시 생성한다.
