/**
 * 政务文件解析工具
 * 支持 PDF / Word(docx) / TXT / MD 的文本提取与结构化
 * 扫描件 PDF 自动走 OCR（sips 渲染 + tesseract）
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';

export interface ParsedFile {
  text: string;
  metadata: {
    title?: string;
    docNumber?: string;
    issuer?: string;
    date?: string;
    recipient?: string;
    pageCount?: number;
    wordCount: number;
    ocrUsed?: boolean;
    ocrEngine?: string;
    ocrScope?: 'first_page' | 'multi_page' | 'full_text_layer';
  };
}

function extractGovMetadata(text: string): ParsedFile['metadata'] {
  const meta: ParsedFile['metadata'] = { wordCount: text.length };

  const docNumMatch = text.match(/[\u4e00-\u9fa5a-zA-Z]+[〔\[]\d{4}[〕\]]\d+号/);
  if (docNumMatch) meta.docNumber = docNumMatch[0];

  const dateMatch = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (dateMatch) meta.date = `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`;

  const recipientMatch = text.match(/(?:^|\n)(各[^：:\n]{2,20}[：:]|主送[：:]\s*[^\n]{2,50})/m);
  if (recipientMatch) meta.recipient = recipientMatch[1].trim();

  const issuerMatch = text.slice(0, 300).match(/([\u4e00-\u9fa5]{3,15}(?:厅|局|委|部|办|委员会|人民政府))/);
  if (issuerMatch) meta.issuer = issuerMatch[1];

  return meta;
}

function parseTxt(filePath: string, maxBytes = 16000): ParsedFile {
  const buf = fs.readFileSync(filePath);
  const text = buf.toString('utf-8', 0, Math.min(buf.length, maxBytes));
  return { text, metadata: extractGovMetadata(text) };
}

function commandExists(cmd: string): boolean {
  const paths = (process.env.PATH || '').split(':');
  for (const p of paths) {
    const full = path.join(p, cmd);
    if (fs.existsSync(full)) return true;
  }
  return false;
}

/** 检测当前平台是否是 macOS */
const IS_MACOS = process.platform === 'darwin';

/** 用 sips 把 PDF 第一页渲染为 PNG，然后放大到 OCR_TARGET_HEIGHT px 提升识别率（仅 macOS） */
const OCR_TARGET_HEIGHT = 2400; // 放大目标高度，确保中文字符足够清晰

function renderPdfFirstPageToPng(pdfPath: string, outPngPath: string): boolean {
  if (!IS_MACOS) return false; // sips 仅 macOS 可用
  try {
    // 第一步：渲染为 PNG
    execFileSync('/usr/bin/sips', ['-s', 'format', 'png', pdfPath, '--out', outPngPath], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    if (!fs.existsSync(outPngPath)) return false;
    // 第二步：放大到目标高度（sips -Z 等比例缩放长边）
    try {
      execFileSync('/usr/bin/sips', ['-Z', String(OCR_TARGET_HEIGHT), outPngPath, '--out', outPngPath], {
        stdio: ['ignore', 'ignore', 'ignore'],
      });
    } catch {
      // 放大失败不影响识别，继续用原图
    }
    return fs.existsSync(outPngPath);
  } catch {
    return false;
  }
}

function getTesseractLanguages(): string {
  const cmd = fs.existsSync('/opt/homebrew/bin/tesseract') ? '/opt/homebrew/bin/tesseract' : 'tesseract';
  try {
    const out = execFileSync(cmd, ['--list-langs'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 2 * 1024 * 1024,
    });
    return out || '';
  } catch {
    return '';
  }
}

function getTesseractLangArg(): string {
  const langs = getTesseractLanguages();
  const hasChiSim = /\bchi_sim\b/.test(langs);
  const hasEng = /\beng\b/.test(langs);
  if (hasChiSim && hasEng) return 'chi_sim+eng';
  if (hasChiSim) return 'chi_sim';
  if (hasEng) return 'eng';
  return 'eng';
}

function runTesseract(imagePath: string, langArg: string): string {
  const cmd = fs.existsSync('/opt/homebrew/bin/tesseract') ? '/opt/homebrew/bin/tesseract' : 'tesseract';
  try {
    const out = execFileSync(cmd, [imagePath, 'stdout', '-l', langArg, '--psm', '6', '--dpi', '300'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024,
    });
    return out || '';
  } catch {
    return '';
  }
}

function renderPdfPagesToPng(pdfPath: string, tmpDir: string, maxPages: number): string[] {
  const images: string[] = [];
  if (commandExists('pdftoppm')) {
    const prefix = path.join(tmpDir, 'page');
    try {
      execFileSync('pdftoppm', ['-png', '-f', '1', '-l', String(maxPages), pdfPath, prefix], {
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      const files = fs.readdirSync(tmpDir)
        .filter((f) => /^page-\d+\.png$/.test(f))
        .sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0))
        .map((f) => path.join(tmpDir, f));
      images.push(...files);
    } catch {
      // fallback below
    }
  }

  if (images.length === 0) {
    const first = path.join(tmpDir, 'page-1.png');
    if (renderPdfFirstPageToPng(pdfPath, first)) images.push(first);
  }
  return images;
}

async function parsePdf(filePath: string, maxChars = 16000): Promise<ParsedFile> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse');
  const buf = fs.readFileSync(filePath);

  try {
    const data = await pdfParse(buf, { max: 50 });
    const rawText = (data.text as string).trim();
    const pageCount = data.numpages as number;

    if (rawText.length >= 100) {
      const text = rawText.slice(0, maxChars);
      const meta = extractGovMetadata(text);
      meta.pageCount = pageCount;
      meta.ocrUsed = false;
      meta.ocrScope = 'full_text_layer';
      if (data.info?.Title) meta.title = data.info.Title as string;
      return { text, metadata: meta };
    }

    // 扫描件 OCR：仅 macOS 支持，非 macOS 返回友好提示
    if (!IS_MACOS && !commandExists('pdftoppm')) {
      return {
        text: `【扫描件PDF检测】该文件文字层为空，疑似扫描件。当前运行平台（${process.platform}）不支持内置OCR，请先将PDF转为可复制文字层后重新上传，或安装 tesseract + pdftoppm 后重试。`,
        metadata: { pageCount, wordCount: 0, ocrUsed: false },
      };
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-ocr-'));
    try {
      const maxOcrPages = Number(process.env.OCR_MAX_PAGES || '20');
      const images = renderPdfPagesToPng(filePath, tmpDir, Number.isFinite(maxOcrPages) ? maxOcrPages : 20);
      if (images.length === 0) {
        return {
          text: `【扫描件OCR失败：PDF转图片失败，请确认已安装 pdftoppm 或 sips（macOS）】`,
          metadata: { pageCount, wordCount: 0, ocrUsed: true, ocrEngine: 'render+tesseract', ocrScope: 'first_page' },
        };
      }

      const langArg = getTesseractLangArg();
      const pageTexts: string[] = [];
      for (let i = 0; i < images.length; i += 1) {
        const txt = runTesseract(images[i], langArg).trim();
        if (txt) pageTexts.push(`【第${i + 1}页】\n${txt}`);
      }
      const ocrText = pageTexts.join('\n\n').trim();
      if (!ocrText) {
        return {
          text: '【扫描件OCR失败：识别结果为空】',
          metadata: { pageCount, wordCount: 0, ocrUsed: true, ocrEngine: 'render+tesseract', ocrScope: 'first_page' },
        };
      }

      const merged = [
        '【OCR识别结果（扫描件）】',
        `【说明】已执行免费OCR链路，识别页数：${images.length}，语言包：${langArg}`,
        ocrText,
      ].join('\n');
      const text = merged.slice(0, maxChars);
      const meta = extractGovMetadata(text);
      meta.pageCount = pageCount;
      meta.ocrUsed = true;
      meta.ocrEngine = commandExists('pdftoppm') ? 'pdftoppm+tesseract' : 'sips+tesseract';
      meta.ocrScope = images.length > 1 ? 'multi_page' : 'first_page';
      return { text, metadata: meta };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } catch {
    return {
      text: '【PDF解析失败，文件可能损坏或格式不支持】',
      metadata: { wordCount: 0 },
    };
  }
}

async function parseDocx(filePath: string, maxChars = 16000): Promise<ParsedFile> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mammoth = require('mammoth');
  try {
    const result = await mammoth.extractRawText({ path: filePath });
    const text = (result.value as string).slice(0, maxChars);
    return { text, metadata: extractGovMetadata(text) };
  } catch {
    return { text: '【Word 文件解析失败】', metadata: { wordCount: 0 } };
  }
}

/** 解析失败占位文本统一识别：这类文本绝不能当作正文交给下游 AI */
const FAILURE_MARKERS = [
  '【扫描件PDF检测】',
  '【扫描件OCR失败',
  '【PDF解析失败',
  '【Word 文件解析失败】',
];

export async function parseFile(filePath: string): Promise<ParsedFile> {
  const ext = path.extname(filePath).toLowerCase();
  let parsed: ParsedFile;
  switch (ext) {
    case '.pdf': parsed = await parsePdf(filePath); break;
    case '.docx':
    case '.doc': parsed = await parseDocx(filePath); break;
    case '.txt':
    case '.md':
    default: parsed = parseTxt(filePath); break;
  }
  if (FAILURE_MARKERS.some((m) => parsed.text.trimStart().startsWith(m))) {
    throw new Error(parsed.text.trim());
  }
  if (!parsed.text.trim()) {
    throw new Error('文件内容为空或无法提取文本，请确认文件不是空白/加密/损坏文件');
  }
  return parsed;
}
