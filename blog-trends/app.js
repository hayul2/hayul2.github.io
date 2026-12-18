/* BlogTrendTracker 정적 버전 - 바닐라 JS (외부 의존성 없음)
 * 서버 API·DB 없이 data/trends.json 스냅샷과 localStorage만으로 동작한다.
 * 글감 보드 데이터는 이 브라우저의 localStorage('blogTrendIdeas.v1')에 저장된다.
 */
(function () {
  'use strict';

  const CATEGORIES = ['여행·맛집', 'IT·개발', '생활·재테크', '이슈'];
  const STATUSES = [
    { value: 'Idea', label: '아이디어' },
    { value: 'Drafting', label: '작성중' },
    { value: 'Published', label: '발행완료' }
  ];
  const STATUS_VALUES = ['Idea', 'Drafting', 'Published'];
  const CATEGORY_CLASS = {
    '여행·맛집': 'travel',
    'IT·개발': 'tech',
    '생활·재테크': 'life',
    '이슈': 'issue'
  };
  const STATUS_LABEL = { Idea: '아이디어', Drafting: '작성중', Published: '발행완료' };
  const STORAGE_KEY = 'blogTrendIdeas.v1';
  const SNAPSHOT_URL = './data/trends.json';
  const DEFAULT_SOURCE_LABEL = 'Google Trends 한국 일간 인기검색어';
  const ALL = '전체';
  const MAX_TITLE_LENGTH = 200;
  const MAX_NOTES_LENGTH = 4000;
  const MAX_URL_LENGTH = 500;

  const state = {
    tab: 'trends',
    trends: { category: ALL, data: null, loading: false, error: null, meta: null },
    ideas: { status: ALL, category: ALL, sort: 'newest', q: '', items: [], loading: false, error: null },
    allIdeas: [],
    savedKeywords: new Set(),
    stats: null,
    busy: false
  };

  const $ = (id) => document.getElementById(id);

  /* ── 유틸 ─────────────────────────────────── */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function formatKstLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    // 한국 시간(UTC+9) 고정 표기
    const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return kst.getUTCFullYear() + '-' + pad(kst.getUTCMonth() + 1) + '-' + pad(kst.getUTCDate()) +
      ' ' + pad(kst.getUTCHours()) + ':' + pad(kst.getUTCMinutes()) + ' KST';
  }

  function formatUtc(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) +
      ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ' UTC';
  }

  let toastTimer = null;
  function showToast(message, kind) {
    const el = $('toast');
    el.textContent = message;
    el.classList.toggle('is-error', kind === 'error');
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2800);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 아래 fallback 시도 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function loadingHtml(text) {
    return '<div class="loading-box"><span class="spinner" aria-hidden="true"></span>' + escapeHtml(text) + '</div>';
  }

  function emptyHtml(emoji, title, desc, buttonHtml) {
    return '<div class="empty-state"><span class="empty-emoji" aria-hidden="true">' + emoji + '</span>' +
      '<strong>' + escapeHtml(title) + '</strong><p>' + escapeHtml(desc) + '</p>' + (buttonHtml || '') + '</div>';
  }

  /* ── 템플릿 서비스 (IdeaTemplateService.cs 이식) ── */
  function buildTitleCandidates(kw, category) {
    switch (category) {
      case '여행·맛집':
        return [
          kw + ' 총정리: 가기 전 꼭 챙길 것과 추천 코스',
          '다녀와서 후회 없는 ' + kw + ' BEST 5',
          kw + ', 현지인도 인정한 숨은 포인트',
          '주말에 다녀오기 좋은 ' + kw + ' 1박 2일 일정',
          kw + ' 초보 가이드: 예약·주차·가격까지 한 번에'
        ];
      case 'IT·개발':
        return [
          kw + ' 완전 정리: 개념부터 실전 예제까지',
          '개발자가 꼭 알아야 할 ' + kw + ' 핵심 포인트 5가지',
          kw + ', 이렇게 시작하세요 (입문 로드맵)',
          '실무에서 써먹는 ' + kw + ' 활용법과 주의사항',
          kw + ' 비교 분석: 어떤 선택이 좋을까?'
        ];
      case '생활·재테크':
        return [
          kw + ' 한 번에 정리: 최신 기준과 계산법',
          '놓치면 손해 보는 ' + kw + ' 체크리스트',
          kw + ', 이렇게 하면 매달 아낄 수 있어요',
          '초보자를 위한 ' + kw + ' 쉬운 설명',
          kw + ' 총정리: 조건·신청 방법·주의사항'
        ];
      default:
        return [
          kw + ' 지금 뜨는 이유, 3분 만에 정리',
          kw + ' 완벽 정리: 주요 내용과 배경',
          '다들 말하는 ' + kw + ', 핵심만 읽어보기',
          kw + ' 타임라인 총정리',
          kw + ' 관련 궁금증 TOP 5'
        ];
    }
  }

  function buildOutline(kw, category) {
    let audience, section3, section4;
    switch (category) {
      case '여행·맛집':
        audience = '여행·외식 계획 중인 독자';
        section3 = '추천 코스 / 메뉴·가격 정리';
        section4 = '예약·교통·준비물 체크리스트';
        break;
      case 'IT·개발':
        audience = '입문~중급 개발자';
        section3 = '개념 정리와 작동 원리';
        section4 = '단계별 구현 / 코드 예제';
        break;
      case '생활·재테크':
        audience = '생활비·재테크에 관심 있는 직장인';
        section3 = '조건·금액 비교 (표로 정리)';
        section4 = '신청·실천 순서와 주의사항';
        break;
      default:
        audience = '이슈가 궁금한 일반 독자';
        section3 = '무슨 일이 있었나: 타임라인';
        section4 = '배경과 영향: 왜 중요한가';
    }

    return [
      '# ' + kw,
      '',
      '> 카테고리: ' + category + ' · 예상 독자: ' + audience,
      '',
      "## 1. 도입: 왜 지금 '" + kw + "'인가요?",
      '- 독자의 고민을 한 줄 질문으로 던지기',
      '- 이 글로 얻어 갈 것 3가지를 미리 보여주기',
      '',
      '## 2. 핵심 요약 (3줄)',
      '- 핵심 1:',
      '- 핵심 2:',
      '- 핵심 3:',
      '',
      '## 3. ' + section3,
      '- 포인트 1:',
      '- 포인트 2:',
      '- 포인트 3:',
      '',
      '## 4. ' + section4,
      '- 단계 1:',
      '- 단계 2:',
      '- 단계 3:',
      '',
      '## 5. 자주 묻는 질문 (FAQ)',
      '- Q1. ' + kw + '는 어떻게 시작하나요? → A.',
      '- Q2. 비용과 기간은 어느 정도인가요? → A.',
      '',
      '## 6. 마무리',
      '- 핵심 정리 한 줄',
      '- 독자 행동 유도 (저장·공유·댓글)',
      '- 참고 자료 링크'
    ].join('\n');
  }

  function generateTemplate(keyword, category) {
    const normalizedCategory = CATEGORIES.indexOf(category) >= 0 ? category : '이슈';
    let kw = String(keyword == null ? '' : keyword).trim();
    if (kw.length > 40) kw = kw.slice(0, 40).trim();
    if (kw.length === 0) kw = '주제';
    return {
      titleCandidates: buildTitleCandidates(kw, normalizedCategory),
      outline: buildOutline(kw, normalizedCategory)
    };
  }

  /* ── 마크다운 내보내기 (MarkdownExporter.cs 이식) ── */
  function normalizeCandidates(list) {
    const seen = new Set();
    const out = [];
    (list || []).forEach((c) => {
      const trimmed = String(c == null ? '' : c).trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    });
    return out;
  }

  function toMarkdown(idea) {
    const lines = [];
    lines.push('# ' + idea.title);
    lines.push('');
    lines.push('- **카테고리**: ' + idea.category);
    lines.push('- **상태**: ' + (STATUS_LABEL[idea.status] || idea.status) + ' (' + idea.status + ')');
    if (idea.sourceKeyword && idea.sourceKeyword.trim()) {
      lines.push('- **원본 키워드**: ' + idea.sourceKeyword);
    }
    lines.push('- **작성일**: ' + formatUtc(idea.createdAt));
    lines.push('- **수정일**: ' + formatUtc(idea.updatedAt));
    if (idea.publishedAt) {
      lines.push('- **발행일**: ' + formatUtc(idea.publishedAt));
    }
    if (idea.publishedUrl && idea.publishedUrl.trim()) {
      lines.push('- **발행 URL**: ' + idea.publishedUrl);
    }
    lines.push('');
    lines.push('## 메모');
    lines.push('');
    lines.push(idea.notes && idea.notes.trim() ? idea.notes.trim() : '_(메모 없음)_');
    lines.push('');
    lines.push('## 예상 제목 후보');
    lines.push('');
    const candidates = Array.isArray(idea.titleCandidates) ? idea.titleCandidates : [];
    if (candidates.length === 0) {
      lines.push('_(제목 후보 없음)_');
    } else {
      candidates.forEach((c, i) => lines.push((i + 1) + '. ' + c));
    }
    lines.push('');
    lines.push('## 아웃라인');
    lines.push('');
    lines.push(idea.outline && idea.outline.trim() ? idea.outline.trim() : '_(아웃라인 없음)_');
    return lines.join('\n').replace(/\s+$/, '') + '\n';
  }

  function toCollectionMarkdown(ideas, exportedAt) {
    const lines = [];
    lines.push('# 블로그 글감 내보내기');
    lines.push('');
    lines.push('> 총 ' + ideas.length + '건 · 내보낸 시각 ' + formatUtc(exportedAt));
    lines.push('');
    if (ideas.length === 0) {
      lines.push('_(내보낼 글감이 없습니다)_');
      return lines.join('\n') + '\n';
    }
    ideas.forEach((idea) => {
      lines.push('---');
      lines.push('');
      lines.push(toMarkdown(idea).replace(/\n$/, ''));
      lines.push('');
    });
    return lines.join('\n').replace(/\s+$/, '') + '\n';
  }

  /* ── 로컬 저장소 (localStorage, 서버 API 대체) ── */
  function normalizeCategory(value) {
    if (value == null) return null;
    const trimmed = String(value).trim();
    return CATEGORIES.indexOf(trimmed) >= 0 ? trimmed : null;
  }

  function normalizeStatus(value) {
    if (value == null) return null;
    const trimmed = String(value).trim();
    for (let i = 0; i < STATUS_VALUES.length; i++) {
      if (STATUS_VALUES[i].toLowerCase() === trimmed.toLowerCase()) return STATUS_VALUES[i];
    }
    return null;
  }

  function normalizeText(value) {
    if (value == null) return null;
    const trimmed = String(value).trim();
    return trimmed.length ? trimmed : null;
  }

  function isValidHttpUrl(value) {
    return /^https?:\/\/\S+$/i.test(value);
  }

  function makeError(message) {
    return new Error(message);
  }

  function invalidCategoryMessage() {
    return '카테고리는 전체, ' + CATEGORIES.join(', ') + ' 중 하나여야 합니다.';
  }

  function invalidStatusMessage() {
    return '상태는 ' + STATUS_VALUES.join(', ') + ' 중 하나여야 합니다.';
  }

  function readStore() {
    let parsed = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (e) { parsed = null; }
    const items = parsed && Array.isArray(parsed.items) ? parsed.items : [];
    let maxId = 0;
    items.forEach((it) => { if (it && Number(it.id) > maxId) maxId = Number(it.id); });
    const nextId = parsed && Number(parsed.nextId) > maxId ? Number(parsed.nextId) : maxId + 1;
    return { nextId: nextId, items: items };
  }

  function writeStore(store) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
      throw makeError('브라우저 저장소(localStorage)에 저장하지 못했어요. 시크릿 모드이거나 저장 공간이 가득 찼는지 확인해 주세요.');
    }
  }

  function toIdeaDto(idea) {
    return {
      id: idea.id,
      title: idea.title,
      category: idea.category,
      status: idea.status,
      statusLabel: STATUS_LABEL[idea.status] || idea.status,
      sourceKeyword: idea.sourceKeyword || null,
      notes: idea.notes || null,
      publishedUrl: idea.publishedUrl || null,
      titleCandidates: Array.isArray(idea.titleCandidates) ? idea.titleCandidates.slice() : [],
      outline: idea.outline || null,
      createdAt: idea.createdAt,
      updatedAt: idea.updatedAt,
      publishedAt: idea.publishedAt || null
    };
  }

  function applyTemplate(idea, keyword) {
    const template = generateTemplate(keyword, idea.category);
    idea.titleCandidates = normalizeCandidates(template.titleCandidates);
    idea.outline = template.outline;
  }

  function applyPublishedAt(idea, wasPublished, now) {
    if (idea.status === 'Published') {
      if (!wasPublished || !idea.publishedAt) idea.publishedAt = now;
    } else {
      idea.publishedAt = null;
    }
  }

  function localListIdeas(params) {
    const p = params || {};
    const statusFilter = p.status && p.status.trim() && p.status.trim() !== ALL ? normalizeStatus(p.status) : null;
    if (p.status && p.status.trim() && p.status.trim() !== ALL && !statusFilter) throw makeError(invalidStatusMessage());
    const categoryFilter = p.category && p.category.trim() && p.category.trim() !== ALL ? normalizeCategory(p.category) : null;
    if (p.category && p.category.trim() && p.category.trim() !== ALL && !categoryFilter) throw makeError(invalidCategoryMessage());

    let items = readStore().items.slice();
    if (statusFilter) items = items.filter((i) => i.status === statusFilter);
    if (categoryFilter) items = items.filter((i) => i.category === categoryFilter);
    if (p.q && p.q.trim()) {
      const term = p.q.trim().toLowerCase();
      items = items.filter((i) => {
        const fields = [i.title, i.sourceKeyword, i.notes, i.outline];
        return fields.some((f) => f != null && String(f).toLowerCase().indexOf(term) >= 0);
      });
    }
    const time = (v) => { const t = new Date(v).getTime(); return Number.isNaN(t) ? 0 : t; };
    const sort = (p.sort || 'newest').trim().toLowerCase();
    items.sort((a, b) => {
      if (sort === 'oldest') return (time(a.createdAt) - time(b.createdAt)) || (a.id - b.id);
      if (sort === 'updated') return (time(b.updatedAt) - time(a.updatedAt)) || (b.id - a.id);
      if (sort === 'title') return String(a.title).localeCompare(String(b.title), 'ko') || (a.id - b.id);
      return (time(b.createdAt) - time(a.createdAt)) || (b.id - a.id);
    });
    return { total: items.length, items: items.map(toIdeaDto) };
  }

  function localGetIdea(id) {
    const idea = readStore().items.find((i) => String(i.id) === String(id));
    if (!idea) throw makeError('글감을 찾을 수 없습니다.');
    return toIdeaDto(idea);
  }

  function localCreateIdea(request) {
    const req = request || {};
    const store = readStore();
    const title = normalizeText(req.title);
    if (!title) throw makeError('제목을 입력해 주세요.');
    if (title.length > MAX_TITLE_LENGTH) throw makeError('제목은 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');

    let category = '이슈';
    if (req.category != null && String(req.category).trim()) {
      const normalized = normalizeCategory(req.category);
      if (!normalized) throw makeError(invalidCategoryMessage());
      category = normalized;
    }

    let status = 'Idea';
    if (req.status != null && String(req.status).trim()) {
      const normalized = normalizeStatus(req.status);
      if (!normalized) throw makeError(invalidStatusMessage());
      status = normalized;
    }

    const notes = normalizeText(req.notes);
    if (notes && notes.length > MAX_NOTES_LENGTH) throw makeError('메모는 ' + MAX_NOTES_LENGTH + '자 이하로 입력해 주세요.');

    const publishedUrl = normalizeText(req.publishedUrl);
    if (publishedUrl && !isValidHttpUrl(publishedUrl)) throw makeError('발행 URL은 http:// 또는 https://로 시작하는 올바른 주소여야 합니다.');
    if (publishedUrl && publishedUrl.length > MAX_URL_LENGTH) throw makeError('발행 URL은 ' + MAX_URL_LENGTH + '자 이하로 입력해 주세요.');

    const sourceKeyword = normalizeText(req.sourceKeyword);
    if (sourceKeyword && sourceKeyword.length > MAX_TITLE_LENGTH) throw makeError('원본 키워드는 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');

    if (req.outline != null && String(req.outline).length > 8000) throw makeError('아웃라인은 8000자 이하로 입력해 주세요.');

    const now = new Date().toISOString();
    const idea = {
      id: store.nextId,
      title: title,
      category: category,
      status: status,
      sourceKeyword: sourceKeyword,
      notes: notes,
      publishedUrl: publishedUrl,
      titleCandidates: [],
      outline: null,
      createdAt: now,
      updatedAt: now,
      publishedAt: status === 'Published' ? now : null
    };

    const generate = req.generateTemplate == null ? true : !!req.generateTemplate;
    if (generate) applyTemplate(idea, sourceKeyword || title);
    if (Array.isArray(req.titleCandidates) && req.titleCandidates.length > 0) {
      idea.titleCandidates = normalizeCandidates(req.titleCandidates);
    }
    if (req.outline != null && String(req.outline).trim()) {
      idea.outline = String(req.outline).trim();
    }

    store.nextId = idea.id + 1;
    store.items.push(idea);
    writeStore(store);
    return toIdeaDto(idea);
  }

  function localUpdateIdea(id, request) {
    const req = request || {};
    const store = readStore();
    const idea = store.items.find((i) => String(i.id) === String(id));
    if (!idea) throw makeError('글감을 찾을 수 없습니다.');

    const title = normalizeText(req.title);
    if (!title) throw makeError('제목을 입력해 주세요.');
    if (title.length > MAX_TITLE_LENGTH) throw makeError('제목은 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');

    const category = normalizeCategory(req.category);
    if (!category) throw makeError(invalidCategoryMessage());

    const status = normalizeStatus(req.status);
    if (!status) throw makeError(invalidStatusMessage());

    const notes = normalizeText(req.notes);
    if (notes && notes.length > MAX_NOTES_LENGTH) throw makeError('메모는 ' + MAX_NOTES_LENGTH + '자 이하로 입력해 주세요.');

    const publishedUrl = normalizeText(req.publishedUrl);
    if (publishedUrl && !isValidHttpUrl(publishedUrl)) throw makeError('발행 URL은 http:// 또는 https://로 시작하는 올바른 주소여야 합니다.');
    if (publishedUrl && publishedUrl.length > MAX_URL_LENGTH) throw makeError('발행 URL은 ' + MAX_URL_LENGTH + '자 이하로 입력해 주세요.');

    const sourceKeyword = normalizeText(req.sourceKeyword);
    if (sourceKeyword && sourceKeyword.length > MAX_TITLE_LENGTH) throw makeError('원본 키워드는 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');

    const wasPublished = idea.status === 'Published';
    idea.title = title;
    idea.category = category;
    idea.status = status;
    idea.sourceKeyword = sourceKeyword;
    idea.notes = notes;
    idea.publishedUrl = publishedUrl;
    const now = new Date().toISOString();
    applyPublishedAt(idea, wasPublished, now);
    if (req.regenerateTemplate) {
      applyTemplate(idea, sourceKeyword || title);
    }
    idea.updatedAt = now;
    writeStore(store);
    return toIdeaDto(idea);
  }

  function localPatchIdea(id, request) {
    const req = request || {};
    const store = readStore();
    const idea = store.items.find((i) => String(i.id) === String(id));
    if (!idea) throw makeError('글감을 찾을 수 없습니다.');

    let changed = false;

    if (req.title != null) {
      const title = String(req.title).trim();
      if (!title) throw makeError('제목을 입력해 주세요.');
      if (title.length > MAX_TITLE_LENGTH) throw makeError('제목은 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');
      idea.title = title;
      changed = true;
    }

    if (req.category != null) {
      const category = normalizeCategory(req.category);
      if (!category) throw makeError(invalidCategoryMessage());
      idea.category = category;
      changed = true;
    }

    const now = new Date().toISOString();
    if (req.status != null) {
      const status = normalizeStatus(req.status);
      if (!status) throw makeError(invalidStatusMessage());
      const wasPublished = idea.status === 'Published';
      idea.status = status;
      applyPublishedAt(idea, wasPublished, now);
      changed = true;
    }

    if (req.sourceKeyword != null) {
      const sourceKeyword = normalizeText(req.sourceKeyword);
      if (sourceKeyword && sourceKeyword.length > MAX_TITLE_LENGTH) throw makeError('원본 키워드는 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.');
      idea.sourceKeyword = sourceKeyword;
      changed = true;
    }

    if (req.notes != null) {
      const notes = normalizeText(req.notes);
      if (notes && notes.length > MAX_NOTES_LENGTH) throw makeError('메모는 ' + MAX_NOTES_LENGTH + '자 이하로 입력해 주세요.');
      idea.notes = notes;
      changed = true;
    }

    if (req.publishedUrl != null) {
      const publishedUrl = normalizeText(req.publishedUrl);
      if (publishedUrl && !isValidHttpUrl(publishedUrl)) throw makeError('발행 URL은 http:// 또는 https://로 시작하는 올바른 주소여야 합니다.');
      if (publishedUrl && publishedUrl.length > MAX_URL_LENGTH) throw makeError('발행 URL은 ' + MAX_URL_LENGTH + '자 이하로 입력해 주세요.');
      idea.publishedUrl = publishedUrl;
      changed = true;
    }

    if (req.regenerateTemplate) {
      applyTemplate(idea, idea.sourceKeyword || idea.title);
      changed = true;
    }

    if (!changed) throw makeError('변경할 내용이 없습니다.');

    idea.updatedAt = now;
    writeStore(store);
    return toIdeaDto(idea);
  }

  function localDeleteIdea(id) {
    const store = readStore();
    const index = store.items.findIndex((i) => String(i.id) === String(id));
    if (index < 0) throw makeError('글감을 찾을 수 없습니다.');
    store.items.splice(index, 1);
    writeStore(store);
  }

  function localStats() {
    const items = readStore().items;
    const byCategory = {};
    CATEGORIES.forEach((c) => { byCategory[c] = 0; });
    items.forEach((i) => { if (Object.prototype.hasOwnProperty.call(byCategory, i.category)) byCategory[i.category] += 1; });
    const publishedCount = items.filter((i) => i.status === 'Published').length;
    const ideaCount = items.filter((i) => i.status === 'Idea').length;
    const draftingCount = items.filter((i) => i.status === 'Drafting').length;
    const rate = items.length === 0 ? 0 : Math.round((publishedCount * 1000) / items.length) / 10;
    return {
      total: items.length,
      ideaCount: ideaCount,
      draftingCount: draftingCount,
      publishedCount: publishedCount,
      byCategory: byCategory,
      publishedRate: rate
    };
  }

  /* ── 인기검색어 스냅샷 ─────────────────────── */
  function buildTrendsMessage(total, liveCount, sampleCount, anyLive) {
    if (total === 0) return '표시할 트렌드가 없습니다.';
    if (liveCount > 0 && sampleCount === 0) return 'Google Trends 한국 일간 인기검색어를 수집한 스냅샷입니다. 자동으로 갱신되지 않아요.';
    if (liveCount > 0) return 'Google Trends 한국 일간 인기검색어 스냅샷입니다. 실시간 항목이 없는 카테고리는 내장 샘플로 채웠어요.';
    if (anyLive) return '이 카테고리에는 실시간 인기검색어가 없어 내장 샘플 트렌드를 표시합니다.';
    return '실시간 피드를 불러오지 못해 내장 샘플 트렌드로 표시합니다.';
  }

  function buildTrendsResponse(raw, category) {
    const all = Array.isArray(raw.items) ? raw.items : [];
    const filtered = (category && category !== ALL) ? all.filter((it) => it.category === category) : all.slice();
    filtered.sort((a, b) => (Number(a.rank) || 0) - (Number(b.rank) || 0));
    const items = filtered.map((it, index) => ({
      keyword: it.keyword,
      category: it.category,
      traffic: it.traffic || null,
      source: it.source === 'live' ? 'live' : 'sample',
      newsTitle: it.newsTitle || null,
      newsUrl: it.newsUrl || null,
      newsSource: it.newsSource || null,
      rank: index + 1
    }));
    const liveCount = items.filter((i) => i.source === 'live').length;
    const sampleCount = items.length - liveCount;
    const anyLive = all.some((i) => i.source === 'live');
    return {
      category: category || ALL,
      source: liveCount > 0 ? 'live' : 'sample',
      refreshedAt: raw.refreshedAt || null,
      refreshedAtLabel: raw.refreshedAtLabel || formatKstLabel(raw.refreshedAt),
      sourceLabel: raw.sourceLabel || DEFAULT_SOURCE_LABEL,
      isSnapshot: raw.isSnapshot !== false,
      total: items.length,
      liveCount: liveCount,
      sampleCount: sampleCount,
      message: buildTrendsMessage(items.length, liveCount, sampleCount, anyLive),
      items: items
    };
  }

  async function fetchTrendsSnapshot() {
    let res;
    try {
      res = await fetch(SNAPSHOT_URL, { cache: 'no-store' });
    } catch (e) {
      throw makeError('스냅샷 파일(data/trends.json)에 연결하지 못했어요. 네트워크 상태를 확인하고 다시 시도해 주세요.');
    }
    if (!res.ok) {
      throw makeError('스냅샷 파일(data/trends.json)을 불러오지 못했어요. (' + res.status + ')');
    }
    let raw;
    try {
      raw = await res.json();
    } catch (e) {
      throw makeError('스냅샷 파일(data/trends.json)의 형식이 올바르지 않아요.');
    }
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
      throw makeError('스냅샷 파일(data/trends.json)에 인기검색어 항목이 없어요.');
    }
    return raw;
  }

  function updateSnapshotHeader(dataOrMeta) {
    const timeEl = $('snapshot-time');
    const sourceEl = $('snapshot-source');
    if (!dataOrMeta) {
      timeEl.textContent = '기준 시각 확인 불가';
      timeEl.classList.add('is-error');
      return;
    }
    const label = dataOrMeta.refreshedAtLabel || formatKstLabel(dataOrMeta.refreshedAt);
    timeEl.textContent = label ? label + ' 기준' : '기준 시각 없음';
    timeEl.classList.toggle('is-error', !label);
    sourceEl.textContent = '출처 · ' + (dataOrMeta.sourceLabel || DEFAULT_SOURCE_LABEL);
  }

  /* ── 탭 전환 ──────────────────────────────── */
  function switchTab(tab) {
    if (tab !== 'ideas') tab = 'trends';
    state.tab = tab;
    const isTrends = tab === 'trends';

    $('tab-trends').classList.toggle('is-active', isTrends);
    $('tab-trends').setAttribute('aria-selected', String(isTrends));
    $('tab-ideas').classList.toggle('is-active', !isTrends);
    $('tab-ideas').setAttribute('aria-selected', String(!isTrends));
    $('panel-trends').classList.toggle('is-hidden', !isTrends);
    $('panel-ideas').classList.toggle('is-hidden', isTrends);

    try { history.replaceState(null, '', isTrends ? '#trends' : '#ideas'); } catch (e) { /* 무시 */ }
  }

  /* ── ① 인기검색어 ─────────────────────────── */
  function renderTrendCategoryChips() {
    const wrap = $('trend-category-chips');
    const options = [ALL].concat(CATEGORIES);
    wrap.innerHTML = options.map((cat) =>
      '<button type="button" class="chip' + (state.trends.category === cat ? ' is-active' : '') +
      '" data-trend-cat="' + escapeHtml(cat) + '" aria-pressed="' + (state.trends.category === cat) + '">' +
      escapeHtml(cat) + '</button>'
    ).join('');
  }

  async function loadTrends(force) {
    if (state.trends.loading) return;
    const category = state.trends.category;
    state.trends.loading = true;
    state.trends.error = null;

    const refreshBtn = $('refresh-trends-btn');
    refreshBtn.disabled = true;
    if (force) refreshBtn.classList.add('is-spinning');
    if (!state.trends.data) {
      $('trend-list').innerHTML = loadingHtml('인기검색어 스냅샷을 불러오는 중…');
      $('trend-status').innerHTML = '';
    }

    try {
      const raw = await fetchTrendsSnapshot();
      state.trends.meta = {
        refreshedAt: raw.refreshedAt || null,
        refreshedAtLabel: raw.refreshedAtLabel || formatKstLabel(raw.refreshedAt),
        sourceLabel: raw.sourceLabel || DEFAULT_SOURCE_LABEL
      };
      state.trends.data = buildTrendsResponse(raw, category);
      state.trends.error = null;
      updateSnapshotHeader(state.trends.meta);
    } catch (err) {
      state.trends.error = (err && err.message) || '인기검색어 스냅샷을 불러오지 못했어요.';
      state.trends.data = null;
      if (!state.trends.meta) updateSnapshotHeader(null);
    } finally {
      state.trends.loading = false;
      refreshBtn.disabled = false;
      refreshBtn.classList.remove('is-spinning');
    }

    renderTrends();
  }

  function renderTrends() {
    const list = $('trend-list');
    const strip = $('trend-status');
    const data = state.trends.data;

    if (state.trends.error) {
      $('trend-count').textContent = '–';
      strip.innerHTML = '';
      list.innerHTML = emptyHtml('📡', '인기검색어 스냅샷을 불러오지 못했어요', state.trends.error,
        '<button type="button" class="btn btn-primary" data-action="retry-trends">다시 시도</button>');
      return;
    }

    if (!data) {
      list.innerHTML = loadingHtml('인기검색어 스냅샷을 불러오는 중…');
      strip.innerHTML = '';
      return;
    }

    $('trend-count').textContent = String(data.total);

    const isLive = data.source === 'live';
    const timeLabel = data.refreshedAtLabel || formatKstLabel(data.refreshedAt);
    strip.innerHTML =
      '<span class="source-pill snapshot"><span class="source-dot"></span>' + (isLive ? '스냅샷' : '샘플 스냅샷') + '</span>' +
      '<span class="status-message">' + escapeHtml(data.message) + '</span>' +
      '<span class="status-meta">수집 항목 ' + data.liveCount + ' · 샘플 ' + data.sampleCount +
      (timeLabel ? ' · 기준 ' + escapeHtml(timeLabel) : '') + '</span>';

    if (!data.items || data.items.length === 0) {
      list.innerHTML = emptyHtml('🔍', '표시할 인기검색어가 없어요', '스냅샷 파일에 이 카테고리 항목이 없어요. 다른 카테고리를 골라 보거나 스냅샷을 다시 읽어 보세요.',
        '<button type="button" class="btn btn-primary" data-action="retry-trends">스냅샷 다시 읽기</button>');
      return;
    }

    list.innerHTML = data.items.map((item, idx) => {
      const sourceLive = item.source === 'live';
      const saved = !!item.keyword && state.savedKeywords.has(item.keyword);
      const catClass = CATEGORY_CLASS[item.category] || 'issue';
      const newsHtml = item.newsTitle
        ? (item.newsUrl
          ? '<a class="news" href="' + escapeHtml(item.newsUrl) + '" target="_blank" rel="noopener noreferrer">' +
            (item.newsSource ? '<span class="news-source">' + escapeHtml(item.newsSource) + '</span>' : '') +
            escapeHtml(item.newsTitle) + '</a>'
          : '<p class="news-empty">' + escapeHtml(item.newsTitle) + '</p>')
        : '<p class="news-empty">관련 기사 정보가 없어요</p>';

      const buttonHtml = saved
        ? '<button type="button" class="btn btn-saved" disabled>✓ 글감에 저장됨</button>'
        : '<button type="button" class="btn btn-soft save-trend-btn" data-action="save-trend" data-keyword="' +
          escapeHtml(item.keyword) + '" data-category="' + escapeHtml(item.category) + '">＋ 글감으로 저장</button>';

      return '<article class="trend-card' + (sourceLive ? '' : ' is-sample') + '" style="animation-delay:' + Math.min(idx * 25, 220) + 'ms">' +
        '<div class="trend-top">' +
          '<span class="rank">' + escapeHtml(item.rank) + '</span>' +
          '<div class="trend-tags">' +
            '<span class="tag cat-' + catClass + '">' + escapeHtml(item.category) + '</span>' +
            '<span class="badge ' + (sourceLive ? 'badge-live' : 'badge-sample') + '">' + (sourceLive ? '인기검색어' : '샘플') + '</span>' +
          '</div>' +
        '</div>' +
        '<h3 class="trend-keyword">' + escapeHtml(item.keyword) + '</h3>' +
        (item.traffic ? '<span class="traffic">검색량 ' + escapeHtml(item.traffic) + '</span>' : '') +
        newsHtml +
        '<div class="trend-foot">' + buttonHtml + '</div>' +
      '</article>';
    }).join('');
  }

  async function handleReloadTrends() {
    await loadTrends(true);
    const d = state.trends.data;
    if (state.trends.error) {
      showToast(state.trends.error, 'error');
    } else if (d) {
      showToast('스냅샷 파일을 다시 읽었어요. (수집 항목 ' + d.liveCount + '개 · 샘플 ' + d.sampleCount + '개)');
    }
  }

  async function saveTrendToBoard(btn) {
    if (state.busy) return;
    const keyword = btn.getAttribute('data-keyword') || '';
    const category = btn.getAttribute('data-category') || '이슈';
    if (!keyword) return;
    state.busy = true;
    btn.disabled = true;
    btn.textContent = '저장 중…';
    try {
      localCreateIdea({ title: keyword, category: category, sourceKeyword: keyword, generateTemplate: true });
      showToast('글감 보드에 저장했어요. 제목 후보와 아웃라인이 자동 생성됐어요.');
      await refreshBoardData();
      renderTrends();
    } catch (err) {
      showToast(err.message || '저장에 실패했어요.', 'error');
      btn.disabled = false;
      btn.textContent = '＋ 글감으로 저장';
    } finally {
      state.busy = false;
    }
  }

  /* ── ② 내 글감 보드 ──────────────────────── */
  function renderStatusChips() {
    const options = [{ value: ALL, label: ALL }].concat(STATUSES);
    $('status-chips').innerHTML = options.map((opt) =>
      '<button type="button" class="chip' + (state.ideas.status === opt.value ? ' is-active' : '') +
      '" data-status-filter="' + opt.value + '" aria-pressed="' + (state.ideas.status === opt.value) + '">' +
      opt.label + '</button>'
    ).join('');
  }

  function renderStats() {
    const s = state.stats;
    if (!s) { $('stats-grid').innerHTML = ''; return; }
    const topCategory = Object.keys(s.byCategory || {}).sort((a, b) => s.byCategory[b] - s.byCategory[a])[0];
    const cards = [
      { label: '전체 글감', value: s.total, sub: '모든 상태 합계', color: 'var(--accent)' },
      { label: '아이디어', value: s.ideaCount, sub: '저장만 해 둔 글감', color: 'var(--violet)' },
      { label: '작성중', value: s.draftingCount, sub: '초안 작성 단계', color: 'var(--amber)' },
      { label: '발행완료', value: s.publishedCount, sub: '발행률 ' + s.publishedRate + '%' + (topCategory ? ' · 인기 ' + topCategory : ''), color: 'var(--mint)' }
    ];
    $('stats-grid').innerHTML = cards.map((c) =>
      '<div class="stat-card" style="--stat-color:' + c.color + '">' +
        '<div class="stat-label">' + escapeHtml(c.label) + '</div>' +
        '<div class="stat-value">' + escapeHtml(c.value) + '</div>' +
        '<div class="stat-sub">' + escapeHtml(c.sub) + '</div>' +
      '</div>'
    ).join('');
  }

  function buildIdeaParams() {
    return {
      status: state.ideas.status,
      category: state.ideas.category,
      q: state.ideas.q,
      sort: state.ideas.sort
    };
  }

  async function loadIdeas() {
    state.ideas.loading = true;
    state.ideas.error = null;
    if (!state.ideas.items.length) {
      $('idea-list').innerHTML = loadingHtml('글감을 불러오는 중…');
    }
    try {
      const data = localListIdeas(buildIdeaParams());
      state.ideas.items = data.items || [];
      state.ideas.error = null;
    } catch (err) {
      state.ideas.error = err.message || '글감 목록을 불러오지 못했어요.';
      state.ideas.items = [];
    } finally {
      state.ideas.loading = false;
    }
    renderIdeas();
  }

  async function loadAllIdeas() {
    try {
      const data = localListIdeas({});
      state.allIdeas = data.items || [];
      state.savedKeywords = new Set(state.allIdeas.map((i) => i.sourceKeyword).filter(Boolean));
    } catch (err) { /* 통계·저장표시용 보조 데이터라 조용히 무시 */ }
    $('idea-count').textContent = String(state.allIdeas.length);
    // 저장 키워드 목록이 갱신되면 트렌드 카드의 '저장됨' 표시도 다시 그린다.
    if (state.trends.data) renderTrends();
  }

  async function loadStats() {
    try {
      state.stats = localStats();
    } catch (err) { state.stats = null; }
    renderStats();
  }

  async function refreshBoardData() {
    await Promise.all([loadAllIdeas(), loadIdeas(), loadStats()]);
  }

  function renderIdeas() {
    const list = $('idea-list');
    if (state.ideas.error) {
      list.innerHTML = emptyHtml('⚠️', '글감을 불러오지 못했어요', state.ideas.error,
        '<button type="button" class="btn btn-primary" data-action="retry-ideas">다시 시도</button>');
      return;
    }
    if (!state.ideas.items.length) {
      const filtered = state.ideas.status !== ALL || state.ideas.category !== ALL || (state.ideas.q && state.ideas.q.trim());
      if (filtered) {
        list.innerHTML = emptyHtml('🗂', '조건에 맞는 글감이 없어요', '필터나 검색어를 바꿔 보세요.',
          '<button type="button" class="btn btn-ghost" data-action="reset-filters">필터 초기화</button>');
      } else {
        list.innerHTML = emptyHtml('🌱', '아직 저장한 글감이 없어요', '인기검색어 탭에서 키워드를 골라 저장하거나 직접 새 글감을 등록해 보세요.',
          '<button type="button" class="btn btn-primary" data-action="go-trends">인기검색어 보러 가기</button>');
      }
      return;
    }

    list.innerHTML = state.ideas.items.map((idea) => {
      const catClass = CATEGORY_CLASS[idea.category] || 'issue';
      const candidates = Array.isArray(idea.titleCandidates) ? idea.titleCandidates : [];
      const hasDetails = candidates.length > 0 || !!idea.outline;

      const detailsHtml = hasDetails
        ? '<details class="idea-details">' +
            '<summary>제목 후보 ' + candidates.length + '개 · 아웃라인 보기</summary>' +
            (candidates.length
              ? '<ol class="cand-list">' + candidates.map((c) => '<li>' + escapeHtml(c) + '</li>').join('') + '</ol>'
              : '') +
            (idea.outline ? '<pre class="outline">' + escapeHtml(idea.outline) + '</pre>' : '') +
          '</details>'
        : '';

      const statusButtons = STATUSES.map((s) =>
        '<button type="button" class="status-btn' + (idea.status === s.value ? ' is-active' : '') +
        '" data-action="status" data-status="' + s.value + '"' +
        (idea.status === s.value ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' + s.label + '</button>'
      ).join('');

      return '<article class="idea-card" data-id="' + idea.id + '">' +
        '<div class="idea-card-head">' +
          '<div class="idea-tags">' +
            '<span class="status-pill ' + escapeHtml(idea.status) + '">' + escapeHtml(idea.statusLabel || STATUS_LABEL[idea.status] || idea.status) + '</span>' +
            '<span class="tag cat-' + catClass + '">' + escapeHtml(idea.category) + '</span>' +
            (idea.sourceKeyword ? '<span class="keyword-chip" title="원본 키워드">🔎 ' + escapeHtml(idea.sourceKeyword) + '</span>' : '') +
          '</div>' +
          '<span class="idea-date">' + escapeHtml(formatDateTime(idea.updatedAt)) + ' 수정</span>' +
        '</div>' +
        '<h3 class="idea-title">' + escapeHtml(idea.title) + '</h3>' +
        (idea.notes ? '<p class="idea-notes">' + escapeHtml(idea.notes) + '</p>' : '') +
        (idea.publishedUrl
          ? '<a class="published-link" href="' + escapeHtml(idea.publishedUrl) + '" target="_blank" rel="noopener noreferrer">발행 글 보기 ↗</a>'
          : '') +
        detailsHtml +
        '<div class="idea-actions">' +
          '<div class="status-switch" role="group" aria-label="상태 변경">' + statusButtons + '</div>' +
          '<div class="action-btns">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="copy">📋 마크다운 복사</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="edit">수정</button>' +
            '<button type="button" class="btn btn-ghost btn-sm danger" data-action="delete">삭제</button>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function findIdea(id) {
    return state.ideas.items.find((i) => String(i.id) === String(id));
  }

  async function handleIdeaAction(event) {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');

    if (action === 'retry-ideas') { loadIdeas(); return; }
    if (action === 'go-trends') { switchTab('trends'); return; }
    if (action === 'reset-filters') {
      state.ideas.status = ALL;
      state.ideas.category = ALL;
      state.ideas.q = '';
      $('idea-category-filter').value = ALL;
      $('idea-search').value = '';
      renderStatusChips();
      loadIdeas();
      return;
    }

    const card = target.closest('.idea-card');
    if (!card) return;
    const idea = findIdea(card.getAttribute('data-id'));
    if (!idea) return;

    if (action === 'status') {
      const nextStatus = target.getAttribute('data-status');
      if (!nextStatus || nextStatus === idea.status || state.busy) return;
      state.busy = true;
      card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        localPatchIdea(idea.id, { status: nextStatus });
        showToast("상태를 '" + (STATUS_LABEL[nextStatus] || nextStatus) + "'로 바꿨어요.");
        await refreshBoardData();
      } catch (err) {
        showToast(err.message || '상태 변경에 실패했어요.', 'error');
        card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      } finally {
        state.busy = false;
      }
      return;
    }

    if (action === 'copy') {
      target.disabled = true;
      try {
        const fresh = localGetIdea(idea.id);
        const text = toMarkdown(fresh);
        const ok = await copyText(text);
        showToast(ok ? '마크다운을 클립보드에 복사했어요.' : '복사에 실패했어요. 내보내기를 이용해 주세요.', ok ? undefined : 'error');
      } catch (err) {
        showToast(err.message || '복사에 실패했어요.', 'error');
      } finally {
        target.disabled = false;
      }
      return;
    }

    if (action === 'edit') {
      openIdeaModal(idea);
      return;
    }

    if (action === 'delete') {
      if (state.busy) return;
      if (!window.confirm('"' + idea.title + '" 글감을 삭제할까요?\n삭제한 글감은 되돌릴 수 없어요.')) return;
      state.busy = true;
      target.disabled = true;
      try {
        localDeleteIdea(idea.id);
        showToast('글감을 삭제했어요.');
        await refreshBoardData();
      } catch (err) {
        showToast(err.message || '삭제에 실패했어요.', 'error');
        target.disabled = false;
      } finally {
        state.busy = false;
      }
    }
  }

  async function exportMarkdown() {
    const btn = $('export-btn');
    btn.disabled = true;
    try {
      const list = localListIdeas(buildIdeaParams()).items;
      const text = toCollectionMarkdown(list, new Date());
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = String(now.getFullYear()) + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'blog-ideas-' + stamp + '.md';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast('마크다운 파일을 내려받았어요.');
    } catch (err) {
      showToast(err.message || '내보내기에 실패했어요.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  /* ── 글감 모달 ───────────────────────────── */
  function fillSelect(select, options) {
    select.innerHTML = options.map((o) => '<option value="' + escapeHtml(o.value) + '">' + escapeHtml(o.label) + '</option>').join('');
  }

  function resetTemplatePreview() {
    const preview = $('template-preview');
    preview.classList.add('is-hidden');
    preview.innerHTML = '';
  }

  function openIdeaModal(idea) {
    const modal = $('idea-modal');
    const isEdit = !!idea;

    $('modal-title').textContent = isEdit ? '글감 수정' : '새 글감';
    $('modal-save').textContent = isEdit ? '수정 저장' : '저장';
    $('idea-id').value = isEdit ? idea.id : '';
    $('idea-title').value = isEdit ? idea.title : '';
    $('idea-category').value = isEdit ? idea.category : (state.ideas.category !== ALL ? state.ideas.category : '이슈');
    $('idea-status').value = isEdit ? idea.status : 'Idea';
    $('idea-keyword').value = isEdit && idea.sourceKeyword ? idea.sourceKeyword : '';
    $('idea-url').value = isEdit && idea.publishedUrl ? idea.publishedUrl : '';
    $('idea-notes').value = isEdit && idea.notes ? idea.notes : '';

    $('idea-generate').checked = !isEdit;
    $('generate-label').textContent = isEdit ? '제목 후보·아웃라인 템플릿 다시 생성' : '제목 후보·아웃라인 템플릿 자동 생성';
    resetTemplatePreview();

    modal.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('idea-title').focus(), 30);
  }

  function closeIdeaModal() {
    $('idea-modal').classList.add('is-hidden');
    document.body.style.overflow = '';
  }

  async function previewTemplate() {
    const keyword = ($('idea-keyword').value.trim() || $('idea-title').value.trim());
    const category = $('idea-category').value;
    if (!keyword) {
      showToast('키워드나 제목을 먼저 입력해 주세요.', 'error');
      $('idea-title').focus();
      return;
    }
    if (keyword.length > MAX_TITLE_LENGTH) {
      showToast('키워드는 ' + MAX_TITLE_LENGTH + '자 이하로 입력해 주세요.', 'error');
      return;
    }
    const btn = $('preview-template-btn');
    btn.disabled = true;
    try {
      const tpl = generateTemplate(keyword, category);
      const preview = $('template-preview');
      preview.innerHTML =
        '<h4>예상 제목 후보 ' + tpl.titleCandidates.length + '개</h4>' +
        '<ol class="cand-list">' + tpl.titleCandidates.map((c) => '<li>' + escapeHtml(c) + '</li>').join('') + '</ol>' +
        '<h4>아웃라인</h4>' +
        '<pre class="outline">' + escapeHtml(tpl.outline) + '</pre>';
      preview.classList.remove('is-hidden');
    } catch (err) {
      showToast(err.message || '템플릿을 만들지 못했어요.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function submitIdeaForm(event) {
    event.preventDefault();
    const id = $('idea-id').value;
    const isEdit = !!id;
    const title = $('idea-title').value.trim();
    const category = $('idea-category').value;
    const status = $('idea-status').value;
    const sourceKeyword = $('idea-keyword').value.trim();
    const publishedUrl = $('idea-url').value.trim();
    const notes = $('idea-notes').value;
    const generate = $('idea-generate').checked;

    if (!title) {
      showToast('제목을 입력해 주세요.', 'error');
      $('idea-title').focus();
      return;
    }
    if (publishedUrl && !/^https?:\/\/\S+$/i.test(publishedUrl)) {
      showToast('발행 URL은 http:// 또는 https://로 시작하는 주소여야 해요.', 'error');
      $('idea-url').focus();
      return;
    }

    const saveBtn = $('modal-save');
    const originalLabel = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = '저장 중…';

    try {
      if (isEdit) {
        localUpdateIdea(id, {
          title: title,
          category: category,
          status: status,
          sourceKeyword: sourceKeyword,
          notes: notes,
          publishedUrl: publishedUrl,
          regenerateTemplate: generate
        });
        showToast('글감을 수정했어요.');
      } else {
        localCreateIdea({
          title: title,
          category: category,
          status: status,
          sourceKeyword: sourceKeyword || null,
          notes: notes || null,
          publishedUrl: publishedUrl || null,
          generateTemplate: generate
        });
        showToast(generate ? '글감을 저장했어요. 제목 후보와 아웃라인이 생성됐어요.' : '글감을 저장했어요.');
      }
      closeIdeaModal();
      await refreshBoardData();
      renderTrends();
    } catch (err) {
      showToast(err.message || '저장에 실패했어요.', 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = originalLabel;
    }
  }

  /* ── 이벤트 바인딩 & 초기화 ───────────────── */
  function bindEvents() {
    // 탭
    document.querySelectorAll('.tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => switchTab(tabBtn.getAttribute('data-tab')));
    });

    // 트렌드 카테고리 칩
    $('trend-category-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-trend-cat]');
      if (!chip) return;
      const cat = chip.getAttribute('data-trend-cat');
      if (cat === state.trends.category && state.trends.data) return;
      state.trends.category = cat;
      state.trends.data = null;
      state.trends.error = null;
      renderTrendCategoryChips();
      loadTrends(false);
    });

    $('refresh-trends-btn').addEventListener('click', handleReloadTrends);

    $('trend-list').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.getAttribute('data-action');
      if (action === 'retry-trends') {
        handleReloadTrends();
      } else if (action === 'save-trend') {
        saveTrendToBoard(target);
      }
    });

    // 상태 필터 칩
    $('status-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-status-filter]');
      if (!chip) return;
      state.ideas.status = chip.getAttribute('data-status-filter');
      renderStatusChips();
      loadIdeas();
    });

    $('idea-category-filter').addEventListener('change', (e) => {
      state.ideas.category = e.target.value;
      loadIdeas();
    });

    $('idea-sort').addEventListener('change', (e) => {
      state.ideas.sort = e.target.value;
      loadIdeas();
    });

    let searchTimer = null;
    $('idea-search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const value = e.target.value;
      searchTimer = setTimeout(() => {
        state.ideas.q = value;
        loadIdeas();
      }, 250);
    });

    $('new-idea-btn').addEventListener('click', () => openIdeaModal(null));
    $('export-btn').addEventListener('click', exportMarkdown);
    $('idea-list').addEventListener('click', handleIdeaAction);

    // 모달
    $('modal-close').addEventListener('click', closeIdeaModal);
    $('modal-cancel').addEventListener('click', closeIdeaModal);
    $('idea-modal').addEventListener('mousedown', (e) => {
      if (e.target === $('idea-modal')) closeIdeaModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('idea-modal').classList.contains('is-hidden')) closeIdeaModal();
    });
    $('preview-template-btn').addEventListener('click', previewTemplate);
    $('idea-form').addEventListener('submit', submitIdeaForm);
  }

  function init() {
    // 셀렉트 옵션 구성
    fillSelect($('idea-category'), CATEGORIES.map((c) => ({ value: c, label: c })));
    fillSelect($('idea-status'), STATUSES);
    fillSelect($('idea-category-filter'), [{ value: ALL, label: '전체 카테고리' }].concat(CATEGORIES.map((c) => ({ value: c, label: c }))));
    fillSelect($('idea-sort'), [
      { value: 'newest', label: '최신순' },
      { value: 'updated', label: '최근 수정순' },
      { value: 'oldest', label: '오래된순' },
      { value: 'title', label: '제목순' }
    ]);
    $('idea-sort').value = 'newest';

    renderTrendCategoryChips();
    renderStatusChips();
    bindEvents();

    if (window.location.hash === '#ideas') switchTab('ideas');

    loadTrends(false);
    refreshBoardData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
