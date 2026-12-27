// 서울시 청년안심주택 공고 수집기
// - 서울시 공개 게시판/단지정보만 읽는다.
// - 요청 간격 1초, 일부 실패해도 나머지는 저장, 전체 실패 시 기존 데이터 유지.
// 사용: node scripts/collect.mjs [--days 60] [--max-pages 12] [--no-pdf]

import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as soco from './soco.mjs';
import {
  GU_BY_CODE, htmlToText, parseApplyPeriod, parseSchedule, parseSupplyInfo,
  parseEligibility, parseApplyLink, parseDepositRatio, parseEligibilityFromPdf, parseHomeView,
  titleToComplexName, nameMatchScore,
} from './parse.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const DATA_DIR = join(DOCS, 'data');
const IMG_DIR = join(DOCS, 'images');
const NOTICES_PATH = join(DATA_DIR, 'notices.json');

const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const RECENT_DAYS = Number(argVal('--days', '60'));
const MAX_PAGES = Number(argVal('--max-pages', '12'));
const SKIP_PDF = args.includes('--no-pdf');

const log = (...a) => console.log(`[${new Date().toISOString()}]`, ...a);
const warn = (...a) => console.warn(`[${new Date().toISOString()}] WARN`, ...a);

/** 현재 한국 시각 */
function nowKST() {
  return new Date();
}
function kstDateString(d = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(d).replace(' ', 'T') + '+09:00';
}

/* ---------------------------------------------------------------- 단지 매칭 */

function buildHomeIndex(homeList) {
  return (homeList || []).map((h) => ({
    homeCode: String(h.homeCode),
    homeName: h.homeName || h.adresDetail || '',
    adresGu: h.adresGu || null,
    adres: h.adres || null,
    subway: h.optionSubway || null,
    fileId: h.fileId || null,
    fileSn: h.fileSn != null ? Number(h.fileSn) : null,
    depositLow: h.moneyDepositLow ?? null,
    rentLow: h.moneyRentalLow ?? null,
    managerComp: h.managerComp || null,
  }));
}

function matchHome(title, gu, homes) {
  const want = titleToComplexName(title);
  if (!want) return null;
  let best = null;
  for (const h of homes) {
    if (!h.homeName) continue;
    let score = nameMatchScore(want, h.homeName);
    if (gu && h.adresGu && gu === h.adresGu) score += 0.08;
    if (!best || score > best.score) best = { home: h, score };
  }
  if (best && best.score >= 0.55) return best;
  return null;
}

/* ------------------------------------------------------------------ 이미지 */

/** 매직 바이트로 이미지 포맷 판별 (서버가 octet-stream 으로 주는 경우 대비) */
function sniffImageExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  return null;
}

function existingImageFor(homeCode) {
  if (!existsSync(IMG_DIR)) return null;
  const hit = readdirSync(IMG_DIR).find((f) => f.startsWith(`home_${homeCode}.`));
  return hit ? `images/${hit}` : null;
}

let sharpPromise = null;
async function getSharp() {
  if (!sharpPromise) {
    sharpPromise = import('sharp').then((m) => m.default).catch(() => {
      warn('sharp 미설치 — 사진을 원본 그대로 저장합니다.');
      return null;
    });
  }
  return sharpPromise;
}

async function ensureHomeImage(home) {
  if (!home || !home.fileId || home.fileSn == null) return null;
  const already = existingImageFor(home.homeCode);
  if (already) return already;
  try {
    const { contentType, buf } = await soco.fetchFile(soco.URLS.file(home.fileId, home.fileSn), soco.URLS.homeList);
    const ext = sniffImageExt(buf);
    if (!ext || buf.length < 1024) {
      warn(`단지 사진이 이미지가 아님 homeCode=${home.homeCode} type=${contentType} bytes=${buf.length}`);
      return null;
    }
    mkdirSync(IMG_DIR, { recursive: true });

    // 카드/상세용으로 가로 1000px JPEG 로 축소 (모바일 로딩 속도 + 저장소 용량)
    const sharp = await getSharp();
    if (sharp) {
      try {
        const out = await sharp(buf, { failOn: 'none' })
          .rotate()
          .resize({ width: 1000, withoutEnlargement: true })
          .jpeg({ quality: 78, mozjpeg: true })
          .toBuffer();
        const rel = `images/home_${home.homeCode}.jpg`;
        writeFileSync(join(DOCS, rel), out);
        log(`사진 저장 ${rel} (${Math.round(buf.length / 1024)}KB → ${Math.round(out.length / 1024)}KB)`);
        return rel;
      } catch (err) {
        warn(`사진 변환 실패(원본 저장) homeCode=${home.homeCode}: ${err.message}`);
      }
    }
    const rel = `images/home_${home.homeCode}.${ext}`;
    writeFileSync(join(DOCS, rel), buf);
    log(`사진 저장 ${rel} (${Math.round(buf.length / 1024)}KB)`);
    return rel;
  } catch (err) {
    warn(`단지 사진 실패 homeCode=${home.homeCode}: ${err.message}`);
    return null;
  }
}

/* --------------------------------------------------------------------- PDF */

let pdfjsPromise = null;
async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').catch((err) => {
      warn(`pdfjs 로드 실패(보증금 비율 추출 생략): ${err.message}`);
      return null;
    });
  }
  return pdfjsPromise;
}

async function pdfTextOf(url) {
  if (SKIP_PDF) return null;
  const pdfjs = await getPdfjs();
  if (!pdfjs) return null;
  try {
    const { contentType, buf } = await soco.fetchFile(url);
    if (!/pdf/.test(contentType)) return null;
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false,
      verbosity: 0,
    }).promise;
    let text = '';
    const pages = Math.min(doc.numPages, 20);
    for (let p = 1; p <= pages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      text += ' ' + content.items.map((i) => i.str).join(' ');
    }
    await doc.destroy?.();
    return text.replace(/\s+/g, ' ');
  } catch (err) {
    warn(`PDF 처리 실패 ${url}: ${err.message}`);
    return null;
  }
}

/* -------------------------------------------------------------- 공고 수집 */

function isWithinRecent(optn1, days) {
  if (!optn1) return false;
  const d = new Date(`${optn1}T00:00:00+09:00`);
  if (Number.isNaN(d.getTime())) return false;
  return (Date.now() - d.getTime()) / 86400000 <= days;
}

async function collectRawNotices() {
  const rows = [];
  let totRow = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await soco.fetchNoticePage(page);
    totRow = json?.pagingInfo?.totRow ?? totRow;
    const list = json?.resultList || [];
    if (!list.length) break;
    rows.push(...list);
    log(`목록 ${page}페이지 ${list.length}건 (누적 ${rows.length}/${totRow})`);
    const oldest = list[list.length - 1]?.optn1;
    if (oldest && !isWithinRecent(oldest, RECENT_DAYS)) break;
    if (json?.pagingInfo?.totPage && page >= json.pagingInfo.totPage) break;
  }
  return { rows, totRow };
}

/* ---------------------------------------------------------------- 메인 로직 */

async function main() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(IMG_DIR, { recursive: true });

  const prev = existsSync(NOTICES_PATH)
    ? JSON.parse(readFileSync(NOTICES_PATH, 'utf8'))
    : { generatedAt: null, notices: [] };
  const prevById = new Map((prev.notices || []).map((n) => [String(n.boardId), n]));
  log(`기존 공고 ${prevById.size}건`);

  // 1) 공고 목록
  let raw;
  try {
    raw = await collectRawNotices();
  } catch (err) {
    warn(`목록 수집 전체 실패: ${err.message}`);
    warn('기존 데이터를 그대로 유지하고 종료합니다.');
    process.exitCode = 1;
    return;
  }

  const recent = raw.rows.filter((r) => isWithinRecent(r.optn1, RECENT_DAYS));
  log(`최근 ${RECENT_DAYS}일 공고 ${recent.length}건 (게시판 전체 ${raw.totRow}건)`);

  // 2) 단지 목록 (사진/구/임대료)
  let homes = [];
  try {
    const hl = await soco.fetchHomeList(300);
    homes = buildHomeIndex(hl?.resultList);
    log(`단지 목록 ${homes.length}건`);
  } catch (err) {
    warn(`단지 목록 실패(사진/임대조건 일부 생략): ${err.message}`);
  }

  const homeViewCache = new Map();
  async function getHomeDetail(homeCode) {
    if (homeViewCache.has(homeCode)) return homeViewCache.get(homeCode);
    let result = null;
    try {
      const html = await soco.fetchHomeView(homeCode);
      result = parseHomeView(html);
    } catch (err) {
      warn(`단지 상세 실패 homeCode=${homeCode}: ${err.message}`);
    }
    homeViewCache.set(homeCode, result);
    return result;
  }

  // 3) 공고별 상세 처리
  //    진행중(= 청약 마감 일시가 지나지 않음)인 공고만 새로 담는다.
  //    이미 저장된 공고는 마감되었더라도 갱신해서 "완료"로 남긴다.
  const collected = [];
  let failed = 0;
  let skippedClosed = 0;
  const nowTs = nowKST().getTime();
  for (const row of recent) {
    const boardId = String(row.boardId);
    try {
      const text = htmlToText(row.content);
      const period = parseApplyPeriod(text, row.optn4);
      const gu = GU_BY_CODE[row.gubunCd] || null;

      // 마감 시각을 못 찾으면 목록의 청약시작일(optn4) 23:59 로 보수 처리
      let endISO = period.endISO;
      let endSource = period.endISO ? 'content' : null;
      if (!endISO && row.optn4) {
        endISO = `${row.optn4}T23:59:00+09:00`;
        endSource = 'fallback-optn4';
      }

      const isClosed = !endISO || new Date(endISO).getTime() < nowTs;
      if (isClosed && !prevById.has(boardId)) {
        skippedClosed++;
        continue; // 이미 마감된 신규 공고는 담지 않는다
      }

      // 첨부파일
      let attachments = [];
      try {
        const viewHtml = await soco.fetchNoticeView(boardId);
        attachments = soco.extractAttachments(viewHtml);
      } catch (err) {
        warn(`상세 페이지 실패 boardId=${boardId}: ${err.message}`);
        const old = prevById.get(boardId);
        if (old?.attachments) attachments = old.attachments;
      }
      const pdfs = attachments.filter((a) => a.ext === 'pdf');

      // 단지 매칭
      const matched = matchHome(row.nttSj, gu, homes);
      const home = matched?.home || null;

      // 평수별 임대조건 (단지 상세)
      let rentGroups = [];
      let homeInfo = {};
      if (home) {
        const detail = await getHomeDetail(home.homeCode);
        if (detail) {
          rentGroups = detail.groups;
          homeInfo = detail.info;
        }
      }

      // 보증금 비율 / 신청자격 (PDF) — 기존 값이 있으면 재사용해 요청을 줄인다
      const old = prevById.get(boardId);
      let depositRatio = old?.depositRatio ?? null;
      let pdfEligibility = old?.pdfEligibility ?? null;
      if (pdfs.length && (depositRatio === null || pdfEligibility === null) && !old?.pdfParsed) {
        const t = await pdfTextOf(pdfs[0].url);
        if (t) {
          depositRatio = depositRatio ?? parseDepositRatio(t);
          pdfEligibility = parseEligibilityFromPdf(t);
        }
      }

      // 공급유형별 신청 가능 계층 (청년 / 신혼부부)
      const tenantTypes = [...new Set(
        rentGroups.flatMap((g) => g.units.flatMap((u) => String(u.eligibility || '').split(/[,/·]/)))
          .map((s) => s.trim()).filter(Boolean),
      )];

      const image = await ensureHomeImage(home);

      collected.push({
        boardId: Number(boardId),
        title: String(row.nttSj || '').trim(),
        complexName: home?.homeName || titleToComplexName(row.nttSj) || null,
        gu,
        kind: row.optn2 === '1' ? '공공' : row.optn2 === '2' ? '민간' : null,
        round: row.optn5 === '1' ? '최초' : row.optn5 === '2' ? '추가' : null,
        operator: row.optn3 || null,
        noticeDate: row.optn1 || null,
        applyStart: period.startISO || (row.optn4 ? `${row.optn4}T00:00:00+09:00` : null),
        applyEnd: endISO,
        applyEndSource: endSource,
        applyPeriodText: period.line || null,
        schedule: parseSchedule(text),
        supplyInfo: parseSupplyInfo(text),
        eligibility: parseEligibility(text),
        pdfEligibility: pdfEligibility || [],
        pdfParsed: true,
        tenantTypes,
        applyLink: parseApplyLink(row.content),
        noticeUrl: soco.URLS.noticeView(boardId),
        attachments: attachments.map(({ name, url, ext }) => ({ name, url, ext })),
        pdfUrl: pdfs[0]?.url || null,
        depositRatio,
        homeCode: home?.homeCode || null,
        homeUrl: home ? soco.URLS.homeView(home.homeCode) : null,
        homeAddress: home?.adres || null,
        subway: home?.subway || null,
        homeInfo,
        rentGroups,
        image,
        views: row.inqireCo ?? null,
        collectedAt: kstDateString(),
      });
      log(`수집 ${boardId} ${row.nttSj} | 마감 ${endISO} | 단지 ${home?.homeName || '매칭없음'} | 타입 ${rentGroups.reduce((s, g) => s + g.units.length, 0)}개`);
    } catch (err) {
      failed++;
      warn(`공고 처리 실패 boardId=${boardId}: ${err.message}`);
      const old = prevById.get(boardId);
      if (old) collected.push(old);
    }
  }

  log(`이미 마감된 신규 공고 ${skippedClosed}건은 담지 않았습니다.`);

  if (!collected.length && !prevById.size) {
    warn('수집 결과가 비어 있어 기존 데이터를 유지합니다.');
    process.exitCode = 1;
    return;
  }

  // 4) 병합 — boardId 기준 갱신, 기존 공고는 보존(마감 공고도 "완료"로 남김)
  const merged = new Map(prevById);
  for (const n of collected) merged.set(String(n.boardId), { ...(prevById.get(String(n.boardId)) || {}), ...n });

  const notices = [...merged.values()].sort((a, b) => Number(b.boardId) - Number(a.boardId));

  const out = {
    generatedAt: kstDateString(),
    source: '서울시 청년안심주택 (soco.seoul.go.kr) 공개 공고',
    recentDays: RECENT_DAYS,
    boardTotal: raw.totRow ?? null,
    collectedCount: collected.length,
    failedCount: failed,
    skippedClosed,
    notices,
  };
  writeFileSync(NOTICES_PATH, JSON.stringify(out, null, 1) + '\n', 'utf8');

  const nowMs = Date.now();
  const active = notices.filter((n) => n.applyEnd && new Date(n.applyEnd).getTime() >= nowMs);
  log(`저장 완료: 전체 ${notices.length}건, 이번 수집 ${collected.length}건, 실패 ${failed}건`);
  log(`현재 진행중 ${active.length}건 / 완료 ${notices.length - active.length}건`);

  writeFileSync(join(DATA_DIR, 'status.json'), JSON.stringify({
    lastRunAt: kstDateString(),
    totalNotices: notices.length,
    activeNotices: active.length,
    collectedCount: collected.length,
    failedCount: failed,
  }, null, 1) + '\n', 'utf8');
}

await main();
