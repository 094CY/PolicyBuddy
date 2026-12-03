import path from 'path';

/**
 * 修复 multer 的文件名编码问题。
 *
 * multer（busboy）按 Latin-1 解释 multipart 里的 UTF-8 文件名字节，
 * 导致中文文件名被双重编码（"省财政厅.pdf" → "çè´¢æ¿å.pdf"）。
 * 浏览器在 multipart 头中发送的是 UTF-8 字节，这里统一逆转：
 * Latin-1 解码 → 还原为原始 UTF-8 字符串。
 *
 * 判定逻辑：仅当字符串包含典型 mojibake 特征时才尝试修复，
 * 修复失败（含无法映射的码点）则原样返回，避免误伤正常 ASCII 文件名。
 */
export function fixFileName(name: string | undefined | null): string {
  if (!name) return '';
  // 快速通道：纯 ASCII 无需处理
  if (/^[\x00-\x7F]*$/.test(name)) return name;
  try {
    const fixed = Buffer.from(name, 'latin1').toString('utf8');
    // 修复成功且与原值不同（含 mojibake 特征字符）则采用
    if (fixed !== name && /[\u4e00-\u9fff\u3000-\u303F\uFF00-\uFFEF]/.test(fixed)) {
      return fixed;
    }
  } catch {
    /* ignore */
  }
  return name;
}

/** 提取扩展名（修复编码后再取） */
export function fixedExt(name: string | undefined | null): string {
  return path.extname(fixFileName(name)).toLowerCase();
}
