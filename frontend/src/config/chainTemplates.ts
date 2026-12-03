/**
 * 政策链传导的链路模板。
 * 依据官方口径：财政直达资金监控贯穿「中央、省、市、县」四级；
 * 乡村振兴投入「中央统筹、省负总责、市县乡抓落实」；
 * 国办发〔2023〕1号要求跨部门综合监管「条块结合、区域联动」；
 * 国务院令第851号与地方规范性文件清理体现「废改立」版本衔接；
 * 审计署贯通协同机制体现「问题—整改—成果运用」逆向闭环。
 * 因此链路不硬编码 6 级行政层级，默认 3 环、最多 5 环，按业务选择模板。
 */
export type ChainType = 'admin' | 'fund' | 'dept' | 'version' | 'feedback' | 'custom';

export interface ChainTemplate {
  id: ChainType;
  label: string;
  hint: string;
  levels: string[];
  /** 注入到后端分析提示词的关注维度，确保切换模板不只是换标签 */
  focus: string;
}

export const CHAIN_TEMPLATES: ChainTemplate[] = [
  {
    id: 'admin', label: '行政层级', hint: '上级政策 → 本级方案 → 执行落地',
    levels: ['上级政策', '本级方案', '执行落地'],
    focus: '逐级转化中的指标缩水、执行变形、标准降低、要求缺失与程序简化',
  },
  {
    id: 'fund', label: '资金项目', hint: '资金下达 → 分配转发 → 实施方案',
    levels: ['资金下达文件', '分配转发文件', '县级实施方案'],
    focus: '资金额度、拨付时限、补助对象、绩效目标是否被截留、拆分或改变，以及项目单位责任是否明确',
  },
  {
    id: 'dept', label: '部门协同', hint: '牵头部门 → 配合部门 → 联合执行',
    levels: ['牵头部门文件', '配合部门文件', '联合执行方案'],
    focus: '职责边界、牵头与配合关系、联合事项有无遗漏或相互冲突、跨部门数据共享与线索移送是否闭环',
  },
  {
    id: 'version', label: '版本沿革', hint: '原文件 → 修订/清理决定 → 现行文本',
    levels: ['原政策文件', '修订或清理决定', '现行有效文本'],
    focus: '新旧条款衔接、已废止或失效条款是否仍被引用、效力状态与施行日期是否一致',
  },
  {
    id: 'feedback', label: '整改反馈', hint: '上级要求 → 基层反馈 → 整改落实',
    levels: ['上级要求', '基层执行反馈', '整改落实材料'],
    focus: '问题是否闭环、整改责任单位与时限是否明确、整改结果是否回写到制度或流程',
  },
  {
    id: 'custom', label: '自定义', hint: '自行命名每一环',
    levels: ['环节 1', '环节 2', '环节 3'],
    focus: '按自定义环节名称判断前后衔接一致性与责任落点',
  },
];

export const CHAIN_MAX_LEVELS = 5;

export function getChainTemplate(id: ChainType): ChainTemplate {
  return CHAIN_TEMPLATES.find((t) => t.id === id) || CHAIN_TEMPLATES[0];
}
