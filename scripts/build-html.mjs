// 템플릿 + 최신 수집 데이터 -> 단일 HTML 파일 생성
// 사용: node scripts/build-html.mjs --base https://<user>.github.io/<repo>/ [--out "청년안심주택.html"]

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

let base = argVal('--base', '');
const outName = argVal('--out', '청년안심주택.html');

const configPath = join(ROOT, 'site.config.json');
if (!base && existsSync(configPath)) {
  base = JSON.parse(readFileSync(configPath, 'utf8')).pagesBase || '';
}
if (!base) {
  console.error('GitHub Pages 주소가 필요합니다. --base https://<user>.github.io/<repo>/ 또는 site.config.json 의 pagesBase');
  process.exit(1);
}
if (!base.endsWith('/')) base += '/';

const dataPath = join(ROOT, 'docs', 'data', 'notices.json');
if (!existsSync(dataPath)) {
  console.error('docs/data/notices.json 이 없습니다. 먼저 node scripts/collect.mjs 를 실행하세요.');
  process.exit(1);
}
const data = JSON.parse(readFileSync(dataPath, 'utf8'));

// HTML 안에 넣을 때 </script> 로 깨지지 않도록 이스케이프
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const embedded = JSON.stringify(data)
  .replace(/</g, '\\u003c')
  .replace(/>/g, '\\u003e')
  .split(LS).join('\\u2028')
  .split(PS).join('\\u2029');

const template = readFileSync(join(ROOT, 'scripts', 'template.html'), 'utf8');
const html = template
  .replace('__DATA_URL__', base + 'data/notices.json')
  .replace('__IMAGE_BASE__', base)
  .replace('__EMBEDDED_DATA__', embedded);

if (html.includes('__EMBEDDED_DATA__') || html.includes('__DATA_URL__')) {
  console.error('템플릿 치환에 실패했습니다.');
  process.exit(1);
}

const outPath = join(ROOT, outName);
writeFileSync(outPath, html, 'utf8');

// 같은 파일을 GitHub Pages 에도 올려 두면 링크로도 열어볼 수 있다
mkdirSync(join(ROOT, 'docs'), { recursive: true });
writeFileSync(join(ROOT, 'docs', 'index.html'), html, 'utf8');

const active = data.notices.filter((n) => n.applyEnd && new Date(n.applyEnd) >= new Date()).length;
console.log(`생성 완료: ${outName}`);
console.log(`  크기        : ${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(0)}KB`);
console.log(`  내장 공고   : ${data.notices.length}건 (진행중 ${active}건)`);
console.log(`  데이터 주소 : ${base}data/notices.json`);
