// 저장소에 올라갈 파일에 개인정보/토큰/로컬 경로가 섞이지 않았는지 검사한다.
// 사용: node scripts/privacy-check.mjs [추가로 검사할 파일...]

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git']);
const TEXT_EXT = new Set(['.mjs', '.js', '.json', '.html', '.yml', '.yaml', '.md', '.txt', '.css']);

const RULES = [
  { name: '윈도우 로컬 경로',   re: /[A-Za-z]:\\+Users\\+[^\\"'\s]+/g },
  // URL 경로(.../pgm/home/yohome/...)와 구분하기 위해 앞에 문자/슬래시가 없을 때만 본다
  { name: '사용자 홈 경로',     re: /(?<![\w/])\/(?:home|Users)\/[A-Za-z0-9._-]{2,}/g },
  { name: '이메일 주소',        re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { name: 'GitHub 토큰',        re: /\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { name: 'AWS 액세스 키',      re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Bearer 토큰',        re: /\bBearer\s+[A-Za-z0-9\-._~+/]{20,}/g },
  { name: 'private key 블록',   re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: '주민등록번호 형태',  re: /\b\d{6}\s*-\s*[1-4]\d{6}\b/g },
];

// 공개 자료에 정상적으로 들어가는 값은 예외로 둔다
const ALLOW = [
  /41898282\+github-actions\[bot\]@users\.noreply\.github\.com/,
  /github-actions\[bot\]/,
  /@users\.noreply\.github\.com/,   // noreply 주소 형식 자체는 허용
  /e·seo/i,
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const extra = process.argv.slice(2).filter((p) => existsSync(p));
const files = [...walk(ROOT), ...extra.map((p) => join(process.cwd(), p))];

const findings = [];
let scanned = 0;

for (const file of files) {
  const ext = (file.match(/\.[a-z0-9]+$/i)?.[0] || '').toLowerCase();
  if (!TEXT_EXT.has(ext)) continue;
  scanned++;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { continue; }

  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    const hits = text.match(rule.re) || [];
    for (const hit of hits) {
      if (ALLOW.some((a) => a.test(hit))) continue;
      findings.push({ file: relative(ROOT, file) || file, rule: rule.name, hit: hit.slice(0, 120) });
    }
  }
}

console.log(`검사한 텍스트 파일: ${scanned}개`);
if (!findings.length) {
  console.log('개인정보/토큰/로컬 경로: 발견되지 않음 ✓');
  process.exit(0);
}
console.error(`\n발견 ${findings.length}건:`);
for (const f of findings) console.error(` - [${f.rule}] ${f.file} : ${f.hit}`);
process.exit(1);
