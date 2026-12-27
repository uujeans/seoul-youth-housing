// 서울시 청년안심주택(soco.seoul.go.kr) 공개 데이터 접근 계층
// 모든 요청 사이에 최소 1초 간격을 둔다.

const ORIGIN = 'https://soco.seoul.go.kr';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LIST_REFERER = `${ORIGIN}/youth/bbs/BMSR00015/list.do?menuNo=400008`;
const HOME_REFERER = `${ORIGIN}/youth/pgm/home/yohome/list.do?menuNo=400002`;

export const URLS = {
  noticeList: `${ORIGIN}/youth/bbs/BMSR00015/list.do?menuNo=400008`,
  noticeView: (boardId) => `${ORIGIN}/youth/bbs/BMSR00015/view.do?boardId=${boardId}&menuNo=400008`,
  homeList: HOME_REFERER,
  homeView: (homeCode) => `${ORIGIN}/youth/pgm/home/yohome/view.do?menuNo=400002&homeCode=${homeCode}`,
  file: (atchFileId, fileSn) => `${ORIGIN}/coHouse/cmmn/file/fileDown.do?atchFileId=${atchFileId}&fileSn=${fileSn}`,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequestAt = 0;
const MIN_GAP_MS = 1000;

async function throttle() {
  const wait = MIN_GAP_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

/** 공통 요청 (3회 재시도, 지수 백오프) */
async function request(url, { method = 'GET', body = null, referer = LIST_REFERER, accept = 'text/html,application/xhtml+xml', timeoutMs = 45000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    await throttle();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const headers = {
        'User-Agent': UA,
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
        Accept: accept,
        Referer: referer,
      };
      if (method === 'POST') {
        headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
        headers['X-Requested-With'] = 'XMLHttpRequest';
      }
      const res = await fetch(url, { method, headers, body, signal: ac.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) await sleep(1500 * attempt);
    }
  }
  throw lastErr;
}

/** 공고 목록 한 페이지 (본문 content 포함) */
export async function fetchNoticePage(pageIndex) {
  const body = new URLSearchParams({
    bbsId: 'BMSR00015',
    pageIndex: String(pageIndex),
    searchAdresGu: '',
    searchCondition: '',
    searchKeyword: '',
    optn2: '',
    optn5: '',
  });
  const res = await request(`${ORIGIN}/youth/pgm/home/yohome/bbsListJson.json`, {
    method: 'POST',
    body,
    referer: LIST_REFERER,
    accept: 'application/json, text/javascript, */*; q=0.01',
  });
  return res.json();
}

/** 상세 페이지 HTML */
export async function fetchNoticeView(boardId) {
  const res = await request(URLS.noticeView(boardId), { referer: LIST_REFERER });
  return res.text();
}

/** 상세 페이지에서 첨부파일 목록 추출 */
export function extractAttachments(viewHtml) {
  const out = [];
  const seen = new Set();
  const re = /href=["'](\/coHouse\/cmmn\/file\/fileDown\.do\?atchFileId=([^"'&]+)&(?:amp;)?fileSn=(\d+))["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(viewHtml)) !== null) {
    const name = m[4].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    if (!name) continue;
    const key = `${m[2]}|${m[3]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      url: `${ORIGIN}${m[1].replace(/&amp;/g, '&')}`,
      atchFileId: m[2],
      fileSn: Number(m[3]),
      ext: (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase(),
    });
  }
  return out;
}

/** 단지 목록 (사진 fileId, 구, 임대료 범위 포함) */
export async function fetchHomeList(rowCount = 300) {
  const body = new URLSearchParams({
    pageNum: '1',
    rowCount: String(rowCount),
    searchPresale: '',
    searchTheme: '',
    searchMovinHoman: '',
    searchHouseType: '',
    searchHouseForm: '',
    searchAdresGu: '',
    searchSil: '',
    searchWrd: '',
  });
  const res = await request(`${ORIGIN}/youth/pgm/home/yohome/yoHomeListJson.json`, {
    method: 'POST',
    body,
    referer: HOME_REFERER,
    accept: 'application/json, text/javascript, */*; q=0.01',
  });
  return res.json();
}

/** 단지 상세 HTML */
export async function fetchHomeView(homeCode) {
  const res = await request(URLS.homeView(homeCode), { referer: HOME_REFERER });
  return res.text();
}

/** 파일 바이너리 (사진/PDF) */
export async function fetchFile(url, referer = LIST_REFERER) {
  const res = await request(url, { referer, accept: '*/*' });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  return { contentType, buf };
}
