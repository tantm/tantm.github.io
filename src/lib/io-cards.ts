// IO cards: ghép "khối code → **Output:** → khối output" thành một thẻ liền nhau,
// để người đọc thấy input và kết quả cùng lúc.
//
// Bài có `runnable: true`: mỗi khối python có nút Run / Edit / Reset, chạy bằng Pyodide
// trong Web Worker, theo đúng cách người đọc làm theo bài:
//   - đoạn văn trước khối nói "Save as / Lưu thành `x.py`"  → khối là nội dung file x.py
//   - đoạn văn nói "Add to / Thêm vào `x.py`"               → khối được nối vào cuối x.py
//   - không nhắc file nào                                   → thuộc file của khối trước đó
// Chạy khối k = ghi mọi file (trạng thái tại khối k) vào thư mục làm việc, rồi chạy
// lặng lẽ các khối trước của cùng file, sau đó chạy khối k và in output của riêng nó.
// Khối có `<!-- norun -->` ngay trước: không có nút Run và không chạy làm phần chuẩn bị.
// Logic tách file phải giống blog-plan/tools/runnable_scan.py.

const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';
const TIMEOUT_MS = 20000;

const T = {
  en: {
    output: 'Output',
    run: '▶ Run',
    running: 'Running…',
    edit: 'Edit',
    reset: 'Reset',
    loading: 'Loading Python in your browser (about 10 MB, first run only)…',
    match: 'Same as the output in the post ✓',
    matchNum: 'Same as the post ✓ (timings and sizes differ per machine)',
    yours: 'Your output',
    timeout: 'Stopped after 20 s (infinite loop?)',
    hint: 'Edit the code, then Run (Ctrl+Enter) to see what changes.',
    file: 'file',
  },
  vi: {
    output: 'Output',
    run: '▶ Chạy',
    running: 'Đang chạy…',
    edit: 'Sửa',
    reset: 'Khôi phục',
    loading: 'Đang tải Python vào trình duyệt (khoảng 10 MB, chỉ lần đầu)…',
    match: 'Giống hệt output trong bài ✓',
    matchNum: 'Giống output trong bài ✓ (số đo thời gian, kích thước tuỳ máy)',
    yours: 'Output của bạn',
    timeout: 'Đã dừng sau 20 giây (vòng lặp vô hạn?)',
    hint: 'Sửa code rồi bấm Chạy (Ctrl+Enter) để xem output đổi thế nào.',
    file: 'file',
  },
};

const WORKER_SRC = `
importScripts('${PYODIDE}pyodide.js');
const ready = (async () => {
  const py = await loadPyodide({ indexURL: '${PYODIDE}' });
  await py.loadPackage('sqlite3');
  py.runPython(\`
import sys, io, os, traceback, importlib
os.makedirs('/work', exist_ok=True)
os.chdir('/work')
if '/work' not in sys.path:
    sys.path.insert(0, '/work')
def __run(files, setup, code):
    for name in list(os.listdir('/work')):
        p = os.path.join('/work', name)
        if os.path.isfile(p):
            os.remove(p)
    for name, text in files.items():
        d = os.path.dirname(name)
        if d:
            os.makedirs(d, exist_ok=True)
        with open(name, 'w') as f:
            f.write(text)
        mod = name[:-3].replace('/', '.') if name.endswith('.py') else None
        if mod:
            sys.modules.pop(mod, None)
    importlib.invalidate_caches()
    g = {'__name__': '__main__'}
    for s in setup:
        old, olde = sys.stdout, sys.stderr
        sys.stdout = sys.stderr = io.StringIO()
        try:
            exec(s, g)
        except BaseException:
            pass
        finally:
            sys.stdout, sys.stderr = old, olde
    buf = io.StringIO()
    old, olde = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = buf
    try:
        exec(code, g)
    except SystemExit:
        pass
    except BaseException:
        traceback.print_exc()
    finally:
        sys.stdout, sys.stderr = old, olde
    return buf.getvalue()
\`);
  return py;
})();
onmessage = async (e) => {
  const { id, files, setup, code } = e.data;
  try {
    const py = await ready;
    py.globals.set('__files', py.toPy(files));
    py.globals.set('__setup', py.toPy(setup));
    py.globals.set('__code', code);
    postMessage({ id, out: py.runPython('__run(__files, __setup, __code)') });
  } catch (err) {
    postMessage({ id, out: String(err) });
  }
};
`;

type Job = { files: Record<string, string>; setup: string[]; code: string };
type Runner = { run(job: Job): Promise<string> };

function makeRunner(): Runner {
  let worker: Worker | null = null;
  let seq = 0;
  const spawn = () =>
    new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })));
  return {
    run(job) {
      if (!worker) worker = spawn();
      const id = ++seq;
      const w = worker;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          w.terminate();
          worker = null; // lần sau tạo worker mới
          resolve('\u0000timeout');
        }, TIMEOUT_MS);
        const onMsg = (e: MessageEvent) => {
          if (e.data.id !== id) return;
          clearTimeout(timer);
          w.removeEventListener('message', onMsg);
          resolve(e.data.out as string);
        };
        w.addEventListener('message', onMsg);
        w.postMessage({ id, ...job });
      });
    },
  };
}

// ---- Tách file từ đoạn văn trước khối code (giống runnable_scan.py) ----
const FILE_RE = /`([\w./-]+\.(?:py|csv|json|ttl|nt|txt|md|yaml|yml|sql|jsonl|tsv))`/;
const ADD_RE = /\b(add|append|extend)\b|thêm|nối/i;
const SAVE_RE = /\b(save|create|write|call it|named)\b|lưu|tạo|ghi|đặt tên/i;

export function fileIntent(between: string): { mode: 'save' | 'add'; name: string } | null {
  const m = FILE_RE.exec(between);
  if (!m) return null;
  const before = between.slice(0, m.index);
  if (ADD_RE.test(before)) return { mode: 'add', name: m[1] };
  if (SAVE_RE.test(before)) return { mode: 'save', name: m[1] };
  return null;
}

const norm = (s: string) =>
  s
    .replace(/\n+$/, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .trim();
const maskNums = (s: string) => norm(s).replace(/\d+(?:[.,]\d+)*/g, '#').replace(/ +/g, ' ');

const OUT_LANGS = new Set(['text', 'console', 'output', 'plaintext', 'txt', '']);

function hasNoRun(el: Element): boolean {
  let n: Node | null = el.previousSibling;
  while (n && n.nodeType === Node.TEXT_NODE && !n.textContent?.trim()) n = n.previousSibling;
  return !!n && n.nodeType === Node.COMMENT_NODE && /norun/.test(n.textContent ?? '');
}

type Block = {
  lang: string;
  original: string;
  current: string;
  file: string | null; // file mà khối này thuộc về
  mode: 'save' | 'add' | 'inherit';
  norun: boolean;
};

export function initIoCards() {
  const prose = document.getElementById('prose');
  if (!prose) return;
  const lang = document.documentElement.lang === 'vi' ? 'vi' : 'en';
  const t = T[lang];
  const runnable = prose.dataset.runnable === 'python';
  const runner = runnable ? makeRunner() : null;
  let warmed = false;

  // Pass 1: kế hoạch chạy tính sẵn lúc build (src/lib/io-plan.ts), nhúng ở #io-plan.
  // Khối python thứ n trong kế hoạch ứng với pre[data-language="python"] thứ n trong bài.
  type Plan = { base: Record<string, string>; blocks: Omit<Block, 'original' | 'current'>[] & { code: string }[] };
  let plan: Plan = { base: {}, blocks: [] };
  try {
    plan = JSON.parse(document.getElementById('io-plan')?.textContent || '{"base":{},"blocks":[]}');
  } catch {
    /* bài không runnable */
  }
  const blocks: Block[] = (plan.blocks as unknown as (Block & { code: string })[]).map((b) => ({
    lang: b.lang,
    original: b.code,
    current: b.code,
    file: b.file,
    mode: b.mode,
    norun: b.norun,
  }));
  const wraps = Array.from(prose.querySelectorAll<HTMLElement>(':scope > .code-wrap'));
  const blockOf = new Map<HTMLElement, number>();
  const pyIdx = blocks.map((b, i) => (b.lang === 'python' ? i : -1)).filter((i) => i >= 0);
  Array.from(prose.querySelectorAll<HTMLElement>('pre[data-language="python"]')).forEach((pre, n) => {
    const wrap = pre.parentElement;
    if (wrap && n < pyIdx.length && norm(pre.textContent ?? '') === norm(blocks[pyIdx[n]].original)) {
      blockOf.set(wrap, pyIdx[n]);
    }
  });

  const filesAt = (k: number) => {
    const files: Record<string, string> = { ...plan.base };
    const seen = new Set<string>();
    for (let i = 0; i <= k; i++) {
      const b = blocks[i];
      if (!b.file || b.norun) continue;
      if (b.mode === 'save' || !seen.has(b.file)) {
        files[b.file] = b.mode === 'add' && files[b.file] !== undefined ? files[b.file] + '\n' + b.current : b.current;
      } else {
        files[b.file] = files[b.file] + '\n' + b.current;
      }
      seen.add(b.file);
    }
    return files;
  };
  const setupFor = (k: number) => {
    const f = blocks[k].file;
    let out: string[] = [];
    for (let i = 0; i < k; i++) {
      const b = blocks[i];
      if (b.lang !== 'python' || b.norun || b.file !== f) continue;
      if (b.mode === 'save') out = [];
      out.push(b.current);
    }
    // "add" vào file của Part trước: phần đầu file đó cũng phải chạy trước
    const first = blocks.findIndex((b) => b.file === f && b.lang === 'python' && !b.norun);
    if (f && plan.base[f] !== undefined && blocks[first]?.mode === 'add' && f.endsWith('.py')) out.unshift(plan.base[f]);
    if (blocks[k].mode === 'save') out = [];
    return out;
  };

  // Pass 2: dựng thẻ cho từng khối python
  for (const wrap of wraps) {
    const pre = wrap.querySelector('pre');
    if (!pre || pre.dataset.language !== 'python') continue;
    const index = blockOf.get(wrap);
    if (index === undefined) continue;
    const block = blocks[index];
    const canRun = !!runner && !block.norun;

    const label = wrap.nextElementSibling;
    const outWrap = label?.nextElementSibling ?? null;
    const isLabel =
      label?.tagName === 'P' && /^(Output|Kết quả)/i.test(label.querySelector('strong')?.textContent ?? '');
    const outPre = outWrap?.querySelector('pre');
    const isOut = !!outPre && OUT_LANGS.has(outPre.dataset.language ?? '');

    if (!(isLabel && isOut) && !canRun) continue;

    const card = document.createElement('div');
    card.className = 'io-card';
    wrap.replaceWith(card);
    card.appendChild(wrap);

    const bar = document.createElement('div');
    bar.className = 'io-bar';
    const title = document.createElement('span');
    title.className = 'io-title';
    if (isLabel && isOut && label) {
      title.innerHTML = label.innerHTML.replace(/:\s*(<\/strong>)?\s*$/, '$1');
      label.remove();
    } else {
      title.textContent = t.output;
    }
    bar.appendChild(title);
    card.appendChild(bar);

    let outBox: HTMLPreElement;
    if (isLabel && isOut && outWrap && outPre) {
      outWrap.remove();
      outBox = outPre as HTMLPreElement;
    } else {
      outBox = document.createElement('pre');
      outBox.className = 'astro-code';
      outBox.hidden = true;
      bar.hidden = true;
    }
    outBox.classList.add('io-out');
    const originalOut = outBox.textContent ?? '';
    card.appendChild(outBox);

    if (!canRun || !runner) continue;

    const tools = document.createElement('div');
    tools.className = 'io-tools';
    const runBtn = Object.assign(document.createElement('button'), { className: 'io-btn io-run', textContent: t.run });
    const editBtn = Object.assign(document.createElement('button'), { className: 'io-btn', textContent: t.edit });
    const resetBtn = Object.assign(document.createElement('button'), { className: 'io-btn', textContent: t.reset, hidden: true });
    const status = Object.assign(document.createElement('span'), { className: 'io-status' });
    if (block.file) {
      const tag = Object.assign(document.createElement('span'), { className: 'io-file', textContent: block.file });
      tools.append(runBtn, editBtn, resetBtn, tag, status);
    } else {
      tools.append(runBtn, editBtn, resetBtn, status);
    }
    card.insertBefore(tools, bar);

    let editor: HTMLTextAreaElement | null = null;
    const sizeEditor = () => {
      if (!editor) return;
      editor.style.height = 'auto';
      editor.style.height = `${editor.scrollHeight + 2}px`;
    };

    editBtn.addEventListener('click', () => {
      if (editor) return;
      editor = document.createElement('textarea');
      editor.className = 'io-editor';
      editor.spellcheck = false;
      editor.value = block.current;
      editor.setAttribute('aria-label', t.edit);
      editor.addEventListener('input', () => {
        block.current = editor!.value;
        sizeEditor();
      });
      editor.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') runBtn.click();
        if (e.key === 'Tab') {
          e.preventDefault();
          editor!.setRangeText('    ', editor!.selectionStart, editor!.selectionEnd, 'end');
          block.current = editor!.value;
        }
      });
      wrap.hidden = true;
      card.insertBefore(editor, wrap);
      sizeEditor();
      editor.focus();
      editBtn.hidden = true;
      resetBtn.hidden = false;
      status.textContent = t.hint;
      delete status.dataset.state;
    });

    resetBtn.addEventListener('click', () => {
      block.current = block.original;
      editor?.remove();
      editor = null;
      wrap.hidden = false;
      editBtn.hidden = false;
      resetBtn.hidden = true;
      outBox.textContent = originalOut;
      outBox.hidden = !originalOut;
      bar.hidden = !originalOut && !isOut;
      outBox.classList.remove('io-fresh', 'io-err');
      status.textContent = '';
      delete status.dataset.state;
    });

    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      runBtn.textContent = t.running;
      if (!warmed) status.textContent = t.loading;
      const out = await runner.run({ files: filesAt(index), setup: setupFor(index), code: block.current });
      warmed = true;
      runBtn.disabled = false;
      runBtn.textContent = t.run;
      const timedOut = out === '\u0000timeout';
      const text = timedOut ? t.timeout : out.replace(/\n$/, '');
      bar.hidden = false;
      outBox.hidden = false;
      outBox.textContent = text;
      outBox.classList.add('io-fresh');
      outBox.classList.toggle('io-err', timedOut || /Traceback \(most recent call last\)/.test(text));
      let state: 'match' | 'diff' | 'none' = originalOut ? 'diff' : 'none';
      let msg = t.yours;
      if (originalOut && norm(text) === norm(originalOut)) {
        state = 'match';
        msg = t.match;
      } else if (originalOut && maskNums(text) === maskNums(originalOut)) {
        state = 'match';
        msg = t.matchNum;
      }
      status.textContent = msg;
      status.dataset.state = state;
    });
  }
}
