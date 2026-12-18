#!/usr/bin/env python3
"""blog-trends/data/trends.json 생성 스크립트.

Google Trends 일간 인기검색어 RSS(한국)를 받아 원본 BlogTrendTracker 프로젝트의
GoogleTrendsRssParser / TrendCategorizer / SampleTrendProvider 규칙 그대로
정적 페이지용 스냅샷 JSON을 만든다.

사용:
    python3 blog-trends/tools/build_trends.py
    python3 blog-trends/tools/build_trends.py --input saved-feed.xml
    python3 blog-trends/tools/build_trends.py --output blog-trends/data/trends.json

표준 라이브러리만 사용한다.
"""
import argparse
import json
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

FEED_URL = "https://trends.google.com/trending/rss?geo=KR"
KST = timezone(timedelta(hours=9))
DEFAULT_OUTPUT = Path(__file__).resolve().parent.parent / "data" / "trends.json"
SOURCE_LABEL = "Google Trends 한국 일간 인기검색어"

ALL_CATEGORIES = ["여행·맛집", "IT·개발", "생활·재테크", "이슈"]
ALL = "전체"

FINANCE_KEYWORDS = [
    "주가", "주식", "코스피", "코스닥", "증시", "환율", "금리", "기준금리", "비트코인", "이더리움", "코인",
    "부동산", "아파트", "청약", "적금", "예금", "연금", "연말정산", "세금", "대출", "물가",
    "최저임금", "지원금", "보험", "신용카드", "채권", "달러", "원화", "전기요금", "가스요금",
    "통신요금", "건강보험", "소득세", "재테크", "배당", "ETF", "금값", "금 시세",
]

TRAVEL_FOOD_KEYWORDS = [
    "여행", "항공", "비행기", "공항", "호텔", "리조트", "제주", "해운대", "맛집", "레스토랑", "카페",
    "음식", "요리", "레시피", "먹방", "축제", "치킨", "커피", "호캉스", "온천", "캠핑", "해수욕장",
    "먹거리", "베이커리", "디저트", "관광", "휴가지", "불꽃축제", "빵집",
]

TECH_KEYWORDS = [
    "AI", "인공지능", "챗GPT", "챗지피티", "GPT", "오픈AI", "클로드", "제미나이", "앱", "모바일",
    "게임", "마비노기", "로블록스", "스팀", "닌텐도", "플레이스테이션", "아이폰", "갤럭시", "애플",
    "구글", "마이크로소프트", "윈도우", "삼성전자", "반도체", "HBM", "코딩", "개발", "프로그래밍",
    "깃허브", "클라우드", "보안", "해킹", "로봇", "테슬라", "챗봇", "데이터", "노트북", "스마트폰",
    "업데이트", "넷플릭스", "유튜브", "티빙", "쿠팡", "토스", "엔비디아", "오픈AI", "앤트로픽",
]

SAMPLES = {
    "여행·맛집": ["제주 겨울 여행 코스", "연말 호캉스 호텔 추천", "부산 해운대 맛집", "홈카페 레시피", "일본 소도시 여행"],
    "IT·개발": ["C# 비동기 프로그래밍", "ASP.NET Core 포트폴리오", "GitHub Actions 입문", "AI 코딩 어시스턴트 비교", "SQLite vs PostgreSQL"],
    "생활·재테크": ["연말정산 환급금", "2027년 최저임금", "청년도약계좌 적금", "전기요금 절약 팁", "신용카드 포인트 활용"],
    "이슈": ["크리스마스 연휴", "연말 시상식 2026", "대설 특보", "프로야구 FA 시장", "2027학년도 정시"],
}


def local_name(tag):
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def child_value(parent, name):
    for child in list(parent):
        if local_name(child.tag) == name:
            return child.text or ""
    return None


def is_http_url(value):
    if not value:
        return False
    value = value.strip()
    return value.startswith("http://") or value.startswith("https://")


def truncate(value, max_length):
    if not value or not value.strip():
        return None
    trimmed = value.strip()
    return trimmed if len(trimmed) <= max_length else trimmed[:max_length]


def parse_feed(xml_text):
    """GoogleTrendsRssParser.Parse 와 같은 규칙: 로컬 이름 기준, 첫 news_item, 중복 키워드 제거."""
    if not xml_text or not xml_text.strip():
        return []
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []

    results = []
    seen = set()
    for item in root.iter():
        if local_name(item.tag) != "item":
            continue
        keyword = child_value(item, "title")
        if not keyword or not keyword.strip():
            continue
        keyword = keyword.strip()
        if keyword.lower() in seen:
            continue
        seen.add(keyword.lower())

        traffic = child_value(item, "approx_traffic")
        news_item = None
        for child in list(item):
            if local_name(child.tag) == "news_item":
                news_item = child
                break
        news_title = child_value(news_item, "news_item_title") if news_item is not None else None
        news_url = child_value(news_item, "news_item_url") if news_item is not None else None
        news_source = child_value(news_item, "news_item_source") if news_item is not None else None

        results.append({
            "keyword": truncate(keyword, 200),
            "traffic": truncate(traffic, 40),
            "newsTitle": truncate(news_title, 500),
            "newsUrl": truncate(news_url, 1000) if is_http_url(news_url) else None,
            "newsSource": truncate(news_source, 100),
        })
    return results


def contains_any(text, keywords):
    folded = text.lower()
    return any(k.lower() in folded for k in keywords)


def categorize(keyword):
    if not keyword or not keyword.strip():
        return "이슈"
    text = keyword.strip()
    if contains_any(text, FINANCE_KEYWORDS):
        return "생활·재테크"
    if contains_any(text, TRAVEL_FOOD_KEYWORDS):
        return "여행·맛집"
    if contains_any(text, TECH_KEYWORDS):
        return "IT·개발"
    return "이슈"


def fetch_feed(url):
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; BlogTrendTracker/1.0)",
        "Accept": "application/xml,text/xml,*/*",
    })
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read().decode("utf-8", errors="replace")


def build(feed_xml, fetched_at):
    parsed = parse_feed(feed_xml)
    items = []
    if parsed:
        for row in parsed:
            items.append({
                "keyword": row["keyword"],
                "category": categorize(row["keyword"]),
                "traffic": row["traffic"],
                "source": "live",
                "newsTitle": row["newsTitle"],
                "newsUrl": row["newsUrl"],
                "newsSource": row["newsSource"],
            })
        # 실시간 항목이 없는 카테고리는 원본과 같이 내장 샘플로 채운다(출처는 sample로 표시).
        live_categories = {item["category"] for item in items}
        for category in ALL_CATEGORIES:
            if category not in live_categories:
                for keyword in SAMPLES.get(category, []):
                    items.append({
                        "keyword": keyword,
                        "category": category,
                        "traffic": None,
                        "source": "sample",
                        "newsTitle": None,
                        "newsUrl": None,
                        "newsSource": None,
                    })
        message = "Google Trends 한국 일간 인기검색어를 수집한 스냅샷입니다. 자동으로 갱신되지 않아요."
        if any(item["source"] == "sample" for item in items):
            message = "Google Trends 한국 일간 인기검색어 스냅샷입니다. 실시간 항목이 없는 카테고리는 내장 샘플로 채웠어요."
    else:
        # 피드를 받지 못하거나 비어 있으면 내장 샘플로 대체한다.
        for category in ALL_CATEGORIES:
            for keyword in SAMPLES.get(category, []):
                items.append({
                    "keyword": keyword,
                    "category": category,
                    "traffic": None,
                    "source": "sample",
                    "newsTitle": None,
                    "newsUrl": None,
                    "newsSource": None,
                })
        message = "실시간 피드를 불러오지 못해 내장 샘플 트렌드로 표시합니다."

    for index, item in enumerate(items):
        item["rank"] = index + 1

    live_count = sum(1 for item in items if item["source"] == "live")
    sample_count = len(items) - live_count
    kst = fetched_at.astimezone(KST)
    refreshed_at = kst.isoformat(timespec="seconds")

    return {
        "category": ALL,
        "source": "live" if live_count > 0 else "sample",
        "refreshedAt": refreshed_at,
        "refreshedAtLabel": kst.strftime("%Y-%m-%d %H:%M KST"),
        "todayLabel": kst.strftime("%Y-%m-%d"),
        "sourceLabel": SOURCE_LABEL,
        "feedUrl": FEED_URL,
        "isSnapshot": True,
        "total": len(items),
        "liveCount": live_count,
        "sampleCount": sample_count,
        "message": message,
        "items": items,
    }


def main():
    parser = argparse.ArgumentParser(description="blog-trends 스냅샷 JSON 생성")
    parser.add_argument("--input", help="저장해 둔 RSS XML 파일 (생략 시 Google Trends에서 직접 수집)")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="출력 JSON 경로")
    args = parser.parse_args()

    fetched_at = datetime.now(KST)
    feed_xml = ""
    try:
        if args.input:
            feed_xml = Path(args.input).read_text(encoding="utf-8")
        else:
            feed_xml = fetch_feed(FEED_URL)
    except Exception as exc:  # noqa: BLE001 - 네트워크 실패 시 샘플로 대체
        print(f"[warn] 피드 수집 실패: {exc}", file=sys.stderr)
        feed_xml = ""

    data = build(feed_xml, fetched_at)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"저장: {output}")
    print(f"기준 시각: {data['refreshedAtLabel']} · 전체 {data['total']}건 (실시간 {data['liveCount']} · 샘플 {data['sampleCount']})")
    for item in data["items"]:
        print(f"  {item['rank']:>2}. [{item['category']}] {item['keyword']} ({item['source']})")


if __name__ == "__main__":
    main()
