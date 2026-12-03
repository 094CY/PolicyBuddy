<!-- origin: 094CY/PolicyBuddy -->
# PolicyBuddy

一个可在本机运行的政策校准与材料撰写工作台：把上级政策与执行材料放在一起比对、生成规范材料、按业务链路分析传导偏差，并把结果沉淀为可检索的知识资产。

**用途限制**：本项目仅供个人学习、研究与非商业性技术交流，**禁止任何商业用途**。仓库不含任何政策原文、密钥、账号或真实用户数据；模型服务由使用者自行接入并自行承担合规责任。

![新任务工作台：三种模式与统一输入框架](./screenshots/workbench.jpg)

> 界面截图为演示数据，政策名称、需求描述与模型名均为虚构示例。

## 它能做什么

- **政策校准**：五个场景（一致性校验、单文件解析、合规预审、执行清单、决策简报）分别使用不同的后端指令，输出结论先行、可分区阅读的分析报告。
- **材料撰写**：七类材料模板（含材料润色）走同一输入框架，流式生成、继续调整、导出 Word / TXT。
- **对话问答**：可上传材料、引用知识库、选择技能，会话历史保存在服务端并可继续输入。
- **政策链传导分析**：六类业务链路模板（行政层级、资金项目、部门协同、版本沿革、整改反馈、自定义），默认 3 环、最多 5 环，模板真实改变模型分析视角。

![政策链：六类模板与可编辑环节](./screenshots/policy-chain.jpg)

- **知识库**：政策文件、文件规范、地方知识、工作数据、科室模板、行业标准六类数据，支持上传解析、FTS5 全文检索与中文兜底、按范围组织、@知识库 引用。

![知识库：按范围与分类组织的知识资产](./screenshots/knowledge.jpg)

- **技能库**：12 条内置技能与校准 A-E / 材料 M1-M7 一一对应；支持导入通用 Agent Skills 的 `SKILL.md`（YAML frontmatter + Markdown 正文）、编辑、挂载场景、启停与导出。
- **模型接入**：预设模板与「已接入模型」严格分离；本机推理服务可探测后一次接入，云端模型由使用者填写端点、模型 ID 与密钥。
- **权限与审计**：服务端角色 × 模块权限矩阵、部门字典、签名令牌登录；变更类操作写入操作日志并支持中文 CSV 导出。

未配置任何模型时，界面明确显示「未配置模型」并禁用生成按钮，不会返回示例结果。

## 快速开始

环境要求：Node.js ≥ 20，npm ≥ 10。

```bash
git clone https://github.com/094CY/PolicyBuddy.git
cd PolicyBuddy
cp .env.example .env
npm install
npm run bootstrap
./启动PolicyBuddy.command
# 或开发模式：npm run dev
# 打开 http://127.0.0.1:5173/
```

首次启动会在本机数据目录生成随机初始管理员口令（文件名 `initial-password.txt`），登录后需按引导修改。
若设置了 `ADMIN_INITIAL_PASSWORD`，则以该值为初始口令。

## 配置

| 变量 | 必填 | 说明 |
|---|---|---|
| `PORT` | 否 | 后端端口，默认 3001 |
| `BIND_HOST` | 否 | 监听地址，默认仅本机 |
| `ALLOWED_ORIGINS` | 否 | 前端来源白名单，逗号分隔 |
| `AUTH_STRICT` | 否 | 设为 0 可在本机开发时放宽读接口；默认严格鉴权 |
| `AUTH_TOKEN_TTL_MS` | 否 | 登录令牌有效期，默认 24 小时 |
| `LLM_ALLOWED_HOSTS` | 否 | 自建模型服务的额外允许域名 |
| `PB_LOCAL_MODEL_HOST` | 否 | 本机推理服务探测地址，默认 localhost |
| `KNOWLEDGE_URL_HOSTS` | 否 | 政务网页抓取的额外允许域名 |
| `VITE_API_URL` | 否 | 前后端分域部署时的后端地址 |

模型端点、模型 ID 与密钥在「设置 → AI 模型」中填写，只保存在本机；前端不内置任何厂商密钥。

## 项目结构

```
frontend/                 React + TypeScript + Vite 界面
  src/components/composer/ 统一输入框架
  src/pages/              工作台、政策链、知识库、技能库、任务详情
backend/                  Express + TypeScript 服务
  src/routes/             分析、材料、对话、知识库、技能、权限、模型
  src/services/           技能匹配与场景挂载
  src/utils/              模型调用、会话、全文索引、审计、文件解析
scripts/                  原生模块校验
启动PolicyBuddy.command    本机一键启动
```

## 常见问题

- **没有模型能用吗？**：知识库整理、任务记录查看、权限设置等不依赖模型；所有 AI 生成入口在未配置模型时明确禁用。
- **支持哪些技能格式？**：通用 Agent Skills `SKILL.md`（`name` / `description` 等 frontmatter + Markdown 正文）可直接导入；正文即系统指令，也支持含 `SKILL.md` 的 ZIP 技能包。
- **数据放在哪里？**：SQLite 数据库与上传文件位于运行用户的主目录下，仓库与发布副本均不含业务数据。

## 许可与声明

- 许可：见 [LICENSE](./LICENSE)（禁止任何商业用途）
- 第三方接口、数据与隐私：见 [NOTICE.md](./NOTICE.md)
- 安全：见 [SECURITY.md](./SECURITY.md)
- 参与与二次开发：见 [CONTRIBUTING.md](./CONTRIBUTING.md)
