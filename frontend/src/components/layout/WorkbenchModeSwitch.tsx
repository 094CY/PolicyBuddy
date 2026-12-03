import { FileSearch, PenTool, MessageSquare } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

type ModeKey = 'policy' | 'material' | 'chat';

const MODES: { key: ModeKey; label: string; icon: React.ElementType }[] = [
  { key: 'policy', label: '校准模式', icon: FileSearch },
  { key: 'material', label: '材料模式', icon: PenTool },
  { key: 'chat', label: '对话模式', icon: MessageSquare },
];

/**
 * 新任务工作区统一的模式切换：校准 / 材料 / 对话三种输出形态共用
 * 「上传材料 + 描述或消息」输入，不再单列「新对话」一级导航。
 * 选中态是卡片浮起 + 强调色图标（分段控件），不用纯黑实心块。
 */
export default function WorkbenchModeSwitch() {
  const {
    homeUIState, setHomeUIState, setPage,
    setActiveTaskId, setActiveChatSessionId,
  } = useAppStore();

  const active: ModeKey = homeUIState.activeModule === 'chat' ? 'chat'
    : homeUIState.activeModule === 'material' ? 'material' : 'policy';

  const select = (key: ModeKey) => {
    setActiveTaskId(null);
    if (key === 'chat') {
      // 点「对话模式」即开始一条空白新对话，不再需要孤立的 + 按钮
      setActiveChatSessionId(null);
      setPage('chat');
      setHomeUIState({ activeModule: 'chat' });
      return;
    }
    setActiveChatSessionId(null);
    setPage('home');
    setHomeUIState({
      activeModule: key,
      selectedScene: key === 'policy' ? 'A' : 'M1',
      showResult: false,
      result: null,
      lastGeneratedContent: '',
      chatMessages: [],
    });
  };

  return (
    <div className="relative flex justify-center shrink-0">
      <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[var(--pc-item)] border border-[var(--pc-border)]">
        {MODES.map(({ key, label, icon: Icon }) => {
          const isActive = active === key;
          return (
            <button
              key={key}
              onClick={() => select(key)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] transition-all ${
                isActive
                  ? 'bg-[var(--pc-card)] text-[var(--pc-text-primary)] font-medium border border-[var(--pc-border)] shadow-sm'
                  : 'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 ${isActive ? 'text-[var(--pc-accent)]' : ''}`} />
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
