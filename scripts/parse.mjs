// 서울시 청년안심주택 공고 본문 파싱 유틸 (의존성 없음, 단위 테스트 가능)

export const GU_BY_CODE = {
  '01': '강남구', '02': '강동구', '03': '강북구', '04': '강서구', '05': '관악구',
  '06': '광진구', '07': '구로구', '08': '금천구', '09': '노원구', '10': '도봉구',
  '11': '동대문구', '12': '동작구', '13': '마포구', '14': '서대문구', '15': '서초구',
  '16': '성동구', '17': '성북구', '18': '송파구', '19': '양천구', '20': '영등포구',
  '21': '용산구', '22': '은평구', '23': '종로구', '24': '중구', '25': '중랑구',
};

/** 공고 본문 HTML을 줄 단위 평문으로 변환 */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|div|tr|li|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');
}

/** 두 자리 연도를 4자리로 (’26 -> 2026) */
function normYear(y) {
  const n = Number(y);
  if (n >= 1000) return n;
  return n >= 70 ? 1900 + n : 2000 + n;
}

/**
 * 한 줄에서 날짜/시각 토큰을 등장 순서대로 추출한다.
 * 지원: 2026. 12. 28. / ’26. 12. 28. / 2026.12.28 / 12. 29. (월일만)
 */
function scanDateTokens(line) {
  const out = [];
  // 연.월.일
  const full = /(?:['‘’`]\s*)?(\d{2}|\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?/g;
  let m;
  while ((m = full.exec(line)) !== null) {
    out.push({ kind: 'full', index: m.index, end: full.lastIndex, y: normYear(m[1]), mo: Number(m[2]), d: Number(m[3]) });
  }
  // 월.일 (연.월.일 매치 영역과 겹치지 않는 것만)
  const md = /(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?/g;
  while ((m = md.exec(line)) !== null) {
    const s = m.index;
    const e = md.lastIndex;
    const overlaps = out.some((t) => t.kind === 'full' && s < t.end && e > t.index);
    if (overlaps) continue;
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    out.push({ kind: 'md', index: s, end: e, mo, d });
  }
  return out.sort((a, b) => a.index - b.index);
}

function scanTimeTokens(line) {
  const out = [];
  const re = /(\d{1,2})\s*:\s*(\d{2})/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 24 || mi > 59) continue;
    out.push({ index: m.index, h, mi });
  }
  return out;
}

/** KST 기준 로컬 시각을 ISO(+09:00) 문자열로 */
export function kstISO(y, mo, d, h = 0, mi = 0) {
  // 24:00 은 다음 날 00:00
  let yy = y, mm = mo, dd = d, hh = h;
  if (hh >= 24) {
    hh -= 24;
    const t = new Date(Date.UTC(y, mo - 1, d + 1));
    yy = t.getUTCFullYear(); mm = t.getUTCMonth() + 1; dd = t.getUTCDate();
  }
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(yy, 4)}-${p(mm)}-${p(dd)}T${p(hh)}:${p(mi)}:00+09:00`;
}

/**
 * 청약 일정(시작/마감)을 본문 텍스트에서 추출.
 * @param {string} text  htmlToText 결과
 * @param {string} applyStartISO  목록 API optn4 (YYYY-MM-DD) — 연도 추정 보조
 * @returns {{startISO:string|null, endISO:string|null, source:string|null, line:string|null}}
 */
export function parseApplyPeriod(text, applyStartISO) {
  const lines = String(text || '').split('\n');
  const hintYear = applyStartISO ? Number(String(applyStartISO).slice(0, 4)) : new Date().getUTCFullYear();

  const strong = [];
  const weak = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (/페이지|홈페이지|바로가기|http/i.test(line) && !/\d\s*:\s*\d{2}/.test(line)) continue;
    const isApply = /청약\s*(신청|접수|기간)|인터넷\s*청약|신청\s*기간|접수\s*기간|청약일/.test(line);
    if (!isApply) continue;
    const dates = scanDateTokens(line);
    if (dates.length === 0) continue;
    const times = scanTimeTokens(line);
    const entry = { line, dates, times };
    if (/청약\s*신청\s*:|청약\s*접수일?\s*:|청약\s*기간\s*:|신청\s*기간\s*:/.test(line)) strong.push(entry);
    else weak.push(entry);
  }

  const cand = strong.length ? strong : weak;
  if (!cand.length) return { startISO: null, endISO: null, source: null, line: null };

  // 가장 많은 정보를 담은 줄(날짜+시각 개수)을 사용
  cand.sort((a, b) => (b.dates.length + b.times.length) - (a.dates.length + a.times.length));
  const { line, dates, times } = cand[0];

  // 연도 채우기: md 토큰은 직전 full 토큰의 연도를 쓰되 월이 줄어들면 +1년
  let curYear = dates.find((d) => d.kind === 'full')?.y ?? hintYear;
  let prevMonth = null;
  const resolved = dates.map((t) => {
    if (t.kind === 'full') {
      curYear = t.y;
      prevMonth = t.mo;
      return { y: t.y, mo: t.mo, d: t.d };
    }
    let y = curYear;
    if (prevMonth !== null && t.mo < prevMonth) {
      y = curYear + 1;
      curYear = y;
    }
    prevMonth = t.mo;
    return { y, mo: t.mo, d: t.d };
  });

  const first = resolved[0];
  const last = resolved[resolved.length - 1];
  const startT = times.length >= 2 ? times[0] : null;
  const endT = times.length ? times[times.length - 1] : null;

  const startISO = kstISO(first.y, first.mo, first.d, startT ? startT.h : 0, startT ? startT.mi : 0);
  const endISO = endT
    ? kstISO(last.y, last.mo, last.d, endT.h, endT.mi)
    : kstISO(last.y, last.mo, last.d, 23, 59);

  return { startISO, endISO, source: 'content', line };
}

/** 본문에서 전체 일정 항목(■ 라벨 : 값)을 뽑아 배열로 */
export function parseSchedule(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    const m = line.match(/^[■●▶○\-*※]?\s*([^:：]{2,40}?)\s*[:：]\s*(.+)$/);
    if (!m) continue;
    const label = m[1].replace(/^[■●▶○\-*※]\s*/, '').trim();
    const value = m[2].trim();
    if (!/모집공고|청약|서류|계약|발표|제출|입주|당첨|접수/.test(label)) continue;
    if (/^https?:/i.test(value)) continue;
    if (value.length > 120) continue;
    if (!/\d/.test(value)) continue;
    out.push({ label, value });
  }
  // 중복 제거
  const seen = new Set();
  return out.filter((x) => {
    const k = x.label + '|' + x.value;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 본문에서 모집 세대수 문구 추출 */
export function parseSupplyInfo(text) {
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (/공급\s*호수|공급호수|모집\s*세대|공급\s*세대/.test(line) && /\d/.test(line)) {
      return line.replace(/^[■●▶○\-*※]\s*/, '').replace(/^.*?[:：]\s*/, '').trim();
    }
  }
  return null;
}

/** 본문에서 신청자격 문구 추출 */
export function parseEligibility(text) {
  const out = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, ' ').trim();
    if (/신청\s*자격|입주\s*자격|신청\s*대상/.test(line) && line.length > 8) {
      const v = line.replace(/^[■●▶○\-*※]\s*/, '');
      if (!/^https?:/i.test(v)) out.push(v);
    }
  }
  return out.length ? out.slice(0, 3) : [];
}

/** 본문에서 청약 신청 사이트 링크 추출 (HTML 원본에서) */
export function parseApplyLink(html) {
  const text = String(html || '');
  const anchors = [...text.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  for (const a of anchors) {
    const href = a[1].trim();
    if (!/^https?:\/\//i.test(href)) continue;
    if (/soco\.seoul\.go\.kr/i.test(href)) continue;
    return href;
  }
  // 평문 URL
  const plain = htmlToText(html).match(/https?:\/\/[^\s"'<>)]+/);
  if (plain && !/soco\.seoul\.go\.kr/i.test(plain[0])) return plain[0].replace(/[.,]$/, '');
  return null;
}

/**
 * PDF 텍스트에서 임대보증금 비율 전환 안내 추출.
 * 오탐을 피하기 위해 "임대보증금 비율을 …% 단위로 전환" 문구와
 * 임대조건표 머리글("보증금 50% 보증금 60% …")만 신뢰한다.
 */
export function parseDepositRatio(pdfText) {
  const t = String(pdfText || '').replace(/\s+/g, ' ');
  const m = t.match(/임대보증금\s*비율을?\s*([0-9%,\s및~또는·]{4,60}?)\s*단위로\s*전환/);
  if (m) {
    const ratios = [...m[1].matchAll(/(\d{2,3})\s*%/g)].map((x) => Number(x[1])).filter((n) => n >= 10 && n <= 100);
    if (ratios.length >= 2) {
      return { ratios: [...new Set(ratios)].sort((a, b) => a - b), note: '임대보증금 비율 전환 가능 (공고문 기준)' };
    }
  }
  // 임대조건표 머리글: "보증금 50% 보증금 60% 보증금 70%" 가 연속으로 나오는 경우만
  const header = t.match(/((?:보증금\s*\d{2,3}\s*%\s*){2,})/);
  if (header) {
    const ratios = [...header[1].matchAll(/(\d{2,3})\s*%/g)].map((x) => Number(x[1])).filter((n) => n >= 10 && n <= 100);
    const uniq = [...new Set(ratios)].sort((a, b) => a - b);
    if (uniq.length >= 2) return { ratios: uniq, note: '공고문 임대조건표 기준' };
  }
  return null;
}

/** PDF 텍스트에서 신청자격 핵심 요건을 요약 */
export function parseEligibilityFromPdf(pdfText) {
  const t = String(pdfText || '').replace(/\s+/g, ' ');
  if (!t) return [];
  const out = [];
  const age = t.match(/(\d{2})\s*세\s*이상\s*(\d{2})\s*세\s*이하/);
  if (age) out.push(`만 ${age[1]}세 이상 ${age[2]}세 이하`);
  if (/무주택/.test(t)) out.push('무주택 요건 충족 (세대원 전원)');
  const income = t.match(/월평균\s*소득의?\s*(\d{2,3})\s*%\s*이하/);
  if (income) out.push(`전년도 도시근로자 월평균소득 ${income[1]}% 이하`);
  const car = t.match(/자동차가액\s*([\d,]+)\s*만\s*원?\s*이내/);
  if (car) out.push(`자동차가액 ${car[1]}만원 이내`);
  const asset = t.match(/자산\s*가액\s*((?:\d+\s*억\s*)?[\d,]+\s*만\s*원?)\s*이하/);
  if (asset) out.push(`본인 자산 ${asset[1].replace(/\s+/g, '')} 이하`);
  if (/청년\s*및\s*신혼부부|신혼부부/.test(t) && !out.some((x) => x.includes('신혼부부'))) {
    // 공급 유형 정보는 rentGroups 쪽에서 별도로 제공하므로 여기서는 생략
  }
  return out;
}

/**
 * 공급유형 표기에서 전용면적(㎡)을 추출.
 * "17.84A" -> 17.84 / "25타입(20.20)" -> 20.20 / "19B" -> 19
 * 소수점이 있는 값을 우선하고, 없으면 정수를 쓴다.
 */
export function parseAreaM2(areaType) {
  const s = String(areaType || '');
  const decimals = [...s.matchAll(/(\d{1,3}\.\d{1,2})/g)].map((m) => Number(m[1])).filter((n) => n >= 5 && n <= 200);
  if (decimals.length) {
    // 괄호 안의 값이 실제 전용면적인 경우가 많다
    const inParen = s.match(/\(([^)]*?(\d{1,3}\.\d{1,2})[^)]*?)\)/);
    if (inParen) {
      const v = Number(inParen[2]);
      if (v >= 5 && v <= 200) return v;
    }
    return decimals[0];
  }
  const ints = [...s.matchAll(/(\d{1,3})/g)].map((m) => Number(m[1])).filter((n) => n >= 5 && n <= 200);
  return ints.length ? ints[0] : null;
}

/**
 * 단지 상세 페이지(view.do?homeCode=)에서 평수별 임대조건 표를 추출.
 * 표 컬럼: 구분 / 공급유형(면적) / 신청자격 / 전체세대수 / 보증금 / 월임대료 / (예상)관리비
 * @returns {{groups:Array<{supplyType:string,totalUnits:number|null,units:Array}>, info:Object}}
 */
export function parseHomeView(html) {
  const src = String(html || '');
  const groups = [];

  // "특별공급 : 52" / "일반공급 : 207" 라벨과 바로 뒤의 표를 짝지음
  const labelRe = /<div[^>]*>\s*(특별공급|일반공급|공공임대|공공지원민간임대)\s*[:：]\s*([\d,]*)\s*<\/div>/gi;
  const labels = [];
  let lm;
  while ((lm = labelRe.exec(src)) !== null) {
    labels.push({ name: lm[1], total: lm[2] ? Number(lm[2].replace(/,/g, '')) : null, at: lm.index });
  }

  const tableRe = /<table[^>]*class=["'][^"']*boardTable[^"']*["'][^>]*>([\s\S]*?)<\/table>/gi;
  const tables = [];
  let tm;
  while ((tm = tableRe.exec(src)) !== null) tables.push({ html: tm[1], at: tm.index });

  for (const tb of tables) {
    const label = [...labels].filter((l) => l.at < tb.at).sort((a, b) => b.at - a.at)[0];
    if (!label) continue;
    if (!/보증금/.test(tb.html) || !/월임대료/.test(tb.html)) continue;

    const units = [];
    const rowRe = /<tr>([\s\S]*?)<\/tr>/gi;
    let rm;
    while ((rm = rowRe.exec(tb.html)) !== null) {
      const cells = [...rm[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
        .map((c) => c[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim());
      if (cells.length < 7) continue;
      const [roomType, areaType, eligibility, unitCount, deposit, rent, maintenance] = cells;
      const num = (s) => {
        const v = String(s).replace(/[^\d]/g, '');
        return v ? Number(v) : null;
      };
      if (!areaType || !num(deposit)) continue;
      units.push({
        roomType: roomType || null,
        areaType,
        areaM2: parseAreaM2(areaType),
        eligibility: eligibility || null,
        units: num(unitCount),
        deposit: num(deposit),
        rent: num(rent),
        maintenance: num(maintenance),
      });
    }
    if (units.length) groups.push({ supplyType: label.name, totalUnits: label.total, units });
  }

  // 단지 기본 정보 (규모 / 시행사 / 입주예정일 / 홈페이지 등)
  const info = {};
  const infoRe = /<strong>\s*([^<:：]{2,20})\s*[:：]\s*(?:<\/strong>)?([\s\S]{0,200}?)<\/p>/gi;
  let im;
  while ((im = infoRe.exec(src)) !== null) {
    const key = im[1].trim();
    const val = im[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    if (!val || val.length > 150) continue;
    if (/규모|시행사|시공사|최초모집공고일|입주|대표전화|홈페이지|주소|주택명|지하철/.test(key)) {
      if (!info[key]) info[key] = val;
    }
  }
  const homepage = src.match(/홈페이지\s*[:：]\s*(?:<\/strong>)?\s*<a[^>]+href=["'](https?:\/\/[^"']+)["']/i);
  if (homepage) info['홈페이지'] = homepage[1];

  return { groups, info };
}

/** 공고 제목에서 단지명 후보 추출 */
export function titleToComplexName(title) {
  return String(title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(최초|추가|재)?\s*모집\s*공고문?/g, ' ')
    .replace(/입주자|예비입주자|청년안심주택|공공지원민간임대|공공임대|민간임대/g, ' ')
    .replace(/\d+년\s*\d+차/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 단지명 매칭 점수 (0~1) */
export function nameMatchScore(a, b) {
  const norm = (s) => String(s || '').replace(/[\s()·\-_,.]/g, '').replace(/청년안심주택/g, '');
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9 - Math.abs(x.length - y.length) / Math.max(x.length, y.length) * 0.2;
  // 2-gram 자카드
  const grams = (s) => { const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
  const gx = grams(x), gy = grams(y);
  let inter = 0;
  for (const g of gx) if (gy.has(g)) inter++;
  const uni = gx.size + gy.size - inter;
  return uni ? inter / uni : 0;
}
