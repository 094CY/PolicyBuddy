import os from 'os';
import path from 'path';
import fs from 'fs';

/** 所有持久化数据统一放在 ~/.policy-calibration/ */
export const DATA_DIR = path.join(os.homedir(), '.policy-calibration');

/** 上传文件持久化目录（与 DB 同目录，不受 App Bundle 只读限制） */
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

// 确保目录存在
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

/**
 * 将数据库中存储的 filePath（可能是旧的 "uploads/xxx" 相对路径，或绝对路径）
 * 统一解析为绝对路径。
 */
export function resolveFilePath(filePath: string): string {
  if (path.isAbsolute(filePath)) return filePath;
  // 旧格式: "uploads/xxxx.pdf" → 映射到 UPLOADS_DIR
  if (filePath.startsWith('uploads/')) {
    return path.join(UPLOADS_DIR, filePath.slice('uploads/'.length));
  }
  return path.join(UPLOADS_DIR, filePath);
}
