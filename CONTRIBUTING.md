<!-- origin: 094CY/PolicyBuddy -->
# 参与与二次开发

欢迎为学习、研究与非商业性技术交流而修改本项目。开始前请先阅读
[LICENSE](./LICENSE) 与 [NOTICE.md](./NOTICE.md)。

## 可以做什么

- 修复缺陷、改进交互、补充文档
- 接入你自己的模型服务或本地推理服务
- 扩展政策校准场景、材料模板与通用 Agent Skills 技能

## 提 Issue / PR

- Issue 请说明运行环境、复现步骤与期望行为
- **不要**在 Issue、PR、截图或日志里粘贴任何 API Key、账号、令牌或真实用户数据
- PR 请保持改动聚焦，附上改动目的与验证方式
- 提交前确认没有把 `.env`、本地数据目录、`node_modules/`、构建产物加入版本控制

## 本地开发环境

```bash
npm install
npm run bootstrap
npm run dev
npm run build
npm run test:smoke
```

## 扩展点

| 想改什么 | 从哪里入手 |
|---|---|
| 校准场景与提示词 | `backend/src/routes/analyze.ts` |
| 材料模板与流式生成 | `backend/src/routes/materials.ts` |
| 政策链模板 | `frontend/src/config/chainTemplates.ts`、`backend/src/routes/analyze.ts` |
| 技能解析与通用 SKILL.md 兼容 | `backend/src/routes/skills.ts` |
| 知识库与全文检索 | `backend/src/routes/knowledge.ts`、`backend/src/utils/kbIndex.ts` |
| 统一输入框架 | `frontend/src/components/composer/UnifiedComposer.tsx` |

## 约定

- 不引入会锁定特定厂商的硬编码地址、密钥或凭据
- 注释描述代码当前做什么、为什么；变更历史写在提交信息里
- 保持「未配置任何模型时界面明确显示未配置，不生成假结果」这一底线
