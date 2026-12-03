import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import db from '../db';
import fs from 'fs';
import { UPLOADS_DIR } from '../utils/paths';
import { parseFile } from '../utils/fileParser';
import { fixFileName, fixedExt } from '../utils/fixFilename';

const router = Router();

const ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.md']);
const MAX_FILE_BYTES = Number(process.env.MAX_FILE_BYTES || 30 * 1024 * 1024);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const uniqueName = `${Date.now()}-${uuidv4().slice(0, 8)}${fixedExt(file.originalname)}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = fixedExt(file.originalname);
    if (!ALLOWED_EXT.has(ext)) {
      cb(new Error(`不支持的文件类型：${ext}`));
      return;
    }
    cb(null, true);
  },
});

router.post('/', (req, res) => {
  upload.single('file')(req, res, (err?: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const taskId = uuidv4();
    const scene = req.body.scene || 'custom';
    // 存绝对路径，避免 process.cwd() 在 App Bundle 中解析错误
    const filePath = req.file.path;
    // 修复中文文件名的双重编码（multer latin1 问题）
    const originalName = fixFileName(req.file.originalname);

    db.prepare('INSERT INTO tasks (id, fileName, scene, filePath, status, progress) VALUES (?, ?, ?, ?, ?, ?)')
      .run(taskId, originalName, scene, filePath, 'uploaded', 10);

    // 异步解析文件内容，写入 tasks.parsedContent 字段（不阻塞响应）
    // 解析失败必须落库标记，避免后续分析拿到空正文或把失败提示当作结论
    parseFile(filePath).then((parsed) => {
      try {
        try { db.exec('ALTER TABLE tasks ADD COLUMN parsedContent TEXT'); } catch { /* 列已存在 */ }
        try { db.exec("ALTER TABLE tasks ADD COLUMN parseStatus TEXT DEFAULT 'pending'"); } catch { /* 列已存在 */ }
        try { db.exec('ALTER TABLE tasks ADD COLUMN parseError TEXT'); } catch { /* 列已存在 */ }
        db.prepare("UPDATE tasks SET parsedContent = ?, parseStatus = 'parsed', parseError = NULL WHERE id = ?")
          .run(parsed.text.slice(0, 30000), taskId);
      } catch (e) {
        console.error('[Upload] 解析结果落库失败', taskId, e);
      }
    }).catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn('[Upload] 文件解析失败', taskId, msg);
      try {
        try { db.exec("ALTER TABLE tasks ADD COLUMN parseStatus TEXT DEFAULT 'pending'"); } catch { /* 列已存在 */ }
        try { db.exec('ALTER TABLE tasks ADD COLUMN parseError TEXT'); } catch { /* 列已存在 */ }
        db.prepare("UPDATE tasks SET parseStatus = 'failed', parseError = ? WHERE id = ?").run(msg, taskId);
      } catch (dbErr) {
        console.error('[Upload] 解析失败状态落库失败', taskId, dbErr);
      }
    });

    res.json({
      taskId,
      fileName: originalName,
      // 前端只拿到上传目录内的相对路径，避免暴露本机目录结构
      filePath: `uploads/${path.basename(req.file.path)}`,
      fileSize: req.file.size,
    });
  });
});

export default router;
