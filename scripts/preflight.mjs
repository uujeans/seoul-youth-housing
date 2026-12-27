// 접속 사전 점검: 실행 환경(특히 GitHub Actions)에서 서울시 사이트의
// 목록 / 상세 / 첨부 PDF / 단지 사진에 실제로 접근되는지 확인한다.
// 하나라도 막히면 0이 아닌 코드로 종료해 워크플로를 실패시킨다.

import * as soco from './soco.mjs';
import { extractAttachments } from './soco.mjs';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} | ${name} | ${detail}`);
}

let firstBoardId = null;
let firstAtch = null;

// 1) 목록 (동적 로딩 JSON)
try {
  const json = await soco.fetchNoticePage(1);
  const list = json?.resultList || [];
  firstBoardId = list[0]?.boardId ?? null;
  const hasContent = typeof list[0]?.content === 'string' && list[0].content.length > 50;
  record('목록 JSON', list.length > 0 && hasContent,
    `${list.length}건, 전체 ${json?.pagingInfo?.totRow}건, 본문포함=${hasContent}`);
} catch (err) {
  record('목록 JSON', false, err.message);
}

// 2) 상세 페이지 + 첨부 목록
if (firstBoardId) {
  try {
    const html = await soco.fetchNoticeView(firstBoardId);
    const atts = extractAttachments(html);
    firstAtch = atts.find((a) => a.ext === 'pdf') || atts[0] || null;
    record('상세 페이지', html.length > 5000, `boardId=${firstBoardId}, ${html.length}바이트, 첨부 ${atts.length}개`);
  } catch (err) {
    record('상세 페이지', false, err.message);
  }
} else {
  record('상세 페이지', false, '목록 실패로 건너뜀');
}

// 3) 첨부 PDF
if (firstAtch) {
  try {
    const { contentType, buf } = await soco.fetchFile(firstAtch.url);
    const isPdf = /pdf/i.test(contentType) || buf.slice(0, 5).toString('latin1') === '%PDF-';
    record('첨부 PDF', isPdf && buf.length > 10000, `${contentType}, ${Math.round(buf.length / 1024)}KB`);
  } catch (err) {
    record('첨부 PDF', false, err.message);
  }
} else {
  record('첨부 PDF', false, '첨부를 찾지 못해 건너뜀');
}

// 4) 단지 목록 + 사진
try {
  const hl = await soco.fetchHomeList(20);
  const rows = hl?.resultList || [];
  const withImg = rows.find((r) => r.fileId && r.fileSn != null);
  record('단지 목록 JSON', rows.length > 0, `${rows.length}건 (전체 ${hl?.listCnt}건)`);

  if (withImg) {
    const { contentType, buf } = await soco.fetchFile(soco.URLS.file(withImg.fileId, withImg.fileSn), soco.URLS.homeList);
    const sig = buf.slice(0, 4);
    const isImg = (sig[0] === 0xff && sig[1] === 0xd8) || (sig[0] === 0x89 && sig[1] === 0x50)
      || buf.slice(0, 3).toString('latin1') === 'GIF' || buf.slice(0, 4).toString('latin1') === 'RIFF';
    record('단지 사진', isImg && buf.length > 1024, `${contentType}, ${Math.round(buf.length / 1024)}KB`);
  } else {
    record('단지 사진', false, '사진 있는 단지를 찾지 못함');
  }
} catch (err) {
  record('단지 목록 JSON / 단지 사진', false, err.message);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n사전 점검 결과: ${results.length - failed.length}/${results.length} 통과`);
if (failed.length) {
  console.error('막힌 항목: ' + failed.map((f) => f.name).join(', '));
  console.error('실행 환경에서 서울시 사이트 접근이 차단되었습니다. 수집을 중단합니다.');
  process.exit(1);
}
