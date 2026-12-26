// Chạy lúc build: đọc markdown của bài, xác định mỗi khối code thuộc file nào.
// Luật (phải giống blog-plan/tools/runnable_scan.py):
//   - đoạn văn trước khối (tính từ heading gần nhất) có tên file trong backtick, ví dụ `x.py`
//       + trước tên file có "add/append/extend/thêm/nối" → khối được nối vào cuối file
//       + trước tên file có "save/create/write/named/lưu/tạo/ghi/đặt tên" → khối là cả file
//   - khối python không nhắc file nào → thuộc file của khối python trước đó
//   - khối không phải python chỉ được tính khi nó được "save" thành file (csv, json, ttl…)
//   - `<!-- norun -->` ngay trước khối → không chạy, không ghi vào file
//   - `<!-- file: x.py -->` / `<!-- file: x.py add -->` ngay trước khối → chỉ định rõ, thắng mọi luật đoán

export type PlanBlock = {
  lang: string;
  code: string;
  file: string | null;
  mode: 'save' | 'add' | 'inherit';
  norun: boolean;
};

const BLOCK = /```(\w*)\n([\s\S]*?)```/g;
const EXT = '(?:py|csv|json|ttl|nt|txt|md|yaml|yml|sql|jsonl|tsv)';
const FILE_RE = new RegExp('`([\\w./-]+\\.' + EXT + ')`');
const ADD_RE = /\b(add|append|extend)\b|thêm|nối/i;
const SAVE_RE = /\b(save|create|write|call it|named)\b|lưu|tạo|ghi|đặt tên/i;
const NORUN = /<!--\s*norun\s*-->\s*$/;
const HEADING = /^#{1,6} /gm;

const MARK = /<!--\s*file:\s*([\w./-]+)\s*(add)?\s*-->\s*$/;

function fileIntent(between: string): { mode: 'save' | 'add'; name: string } | null {
  const mk = MARK.exec(between.trimEnd());
  if (mk) return { mode: mk[2] ? 'add' : 'save', name: mk[1] };
  const m = FILE_RE.exec(between);
  if (!m) return null;
  const before = between.slice(0, m.index);
  if (ADD_RE.test(before)) return { mode: 'add', name: m[1] };
  if (SAVE_RE.test(before)) return { mode: 'save', name: m[1] };
  return null;
}

export function planFromMarkdown(body: string): PlanBlock[] {
  const blocks: PlanBlock[] = [];
  let cur: string | null = null;
  let prevEnd = 0;
  for (const m of body.matchAll(BLOCK)) {
    let between = body.slice(prevEnd, m.index);
    prevEnd = m.index! + m[0].length;
    let last = -1;
    for (const h of between.matchAll(HEADING)) last = h.index!;
    if (last >= 0) between = between.slice(last);
    const lang = m[1];
    const code = m[2];
    const intent = fileIntent(between);
    const isCode = lang === 'python';
    if (!isCode && !(intent && intent.mode === 'save')) continue;
    const file = intent ? intent.name : cur;
    const mode = intent ? intent.mode : 'inherit';
    if (isCode) cur = file;
    blocks.push({ lang, code, file, mode, norun: NORUN.test(between.trimEnd()) });
  }
  return blocks;
}

/** Trạng thái các file sau khi làm theo hết các khối của một bài. */
export function filesAfter(blocks: PlanBlock[], base: Record<string, string> = {}): Record<string, string> {
  const files = { ...base };
  const seen = new Set<string>();
  for (const b of blocks) {
    if (!b.file || b.norun) continue;
    if (b.mode === 'save' || !seen.has(b.file)) {
      // file nhắc lần đầu trong bài này: "add" vào file của bài trước thì nối, còn lại ghi mới
      files[b.file] = b.mode === 'add' && files[b.file] !== undefined ? files[b.file] + '\n' + b.code : b.code;
    } else {
      files[b.file] = files[b.file] + '\n' + b.code;
    }
    seen.add(b.file);
  }
  return files;
}
