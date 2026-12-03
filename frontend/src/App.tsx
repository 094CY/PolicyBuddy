import { useEffect } from 'react';
import { useAppStore } from './stores/appStore';
import MainLayout from './components/layout/MainLayout';
import HomePage from './pages/HomePage';
import SkillsPage from './pages/SkillsPage';
import KnowledgePage from './pages/KnowledgePage';
import ChatPage from './pages/ChatPage';
import LoginPage from './pages/LoginPage';
import PolicyChainPage from './pages/PolicyChainPage';
import TaskDetailPage from './pages/TaskDetailPage';
import SettingsModal from './components/settings/SettingsModal';
import { api, setCurrentUserId } from './utils/api';
import type { ChatSession } from './types';

// 开发迭代模式：仅本地 dev 且显式注入 VITE_DEV_SKIP_LOGIN=true 时跳过登录。
// import.meta.env.DEV 在生产构建为常量 false，整个分支会被 tree-shake，硬编码身份不会进入产物。
const DEV_SKIP_LOGIN = import.meta.env.DEV && import.meta.env.VITE_DEV_SKIP_LOGIN === 'true';

export default function App() {
  const { isAuthenticated, mustChangePassword, currentPage, checkAuth, settings, currentUser, setChatSessions, settingsModalOpen, closeSettingsModal, activeTaskId } = useAppStore();

  // 应用启动时检查登录状态
  useEffect(() => {
    if (DEV_SKIP_LOGIN) {
      // 免登录模式：直接设置为已登录的 admin
      const store = useAppStore.getState();
      if (!store.isAuthenticated) {
        useAppStore.setState({
          isAuthenticated: true,
          currentUser: { id: 'u1', name: 'admin', role: 'super', department: '系统管理部' },
          mustChangePassword: false,
        });
        store.loadAllData().catch((e) => { console.error('[App] 初始化数据加载失败', e); });
      }
    } else {
      checkAuth();
    }
  }, []);

  // 主题切换：同步到 html class
  useEffect(() => {
    const html = document.documentElement;
    if (settings.theme === 'dark') {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }
  }, [settings.theme]);

  // 刷新页面后从本机存储恢复会话令牌，保证所有鉴权请求携带同一身份。
  useEffect(() => {
    const token = localStorage.getItem('pb_auth_token');
    if (isAuthenticated && token) setCurrentUserId(token);
  }, [isAuthenticated, currentUser?.id]);

  // 登录后立即加载会话列表，确保任务记录抽屉进入就能看到全部记录
  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id) return;
    api.getChatSessions(currentUser.id)
      .then((sessions) => setChatSessions(sessions as ChatSession[]))
      .catch((e) => console.warn('[App] 会话列表加载失败', e));
  }, [isAuthenticated, currentUser?.id]);

  // 未登录：显示登录页
  if (!isAuthenticated || mustChangePassword) {
    return <LoginPage />;
  }

  // 已登录：正常显示应用
  // 分析任务记录打开独立只读详情页；对话记录直接打开可继续发消息的对话工作台。
  const viewingTaskRecord = !!activeTaskId && currentPage !== 'chat';

  return (
    <MainLayout>
      {viewingTaskRecord ? <TaskDetailPage /> : (
        <>
          {currentPage === 'home' && <HomePage />}
          {currentPage === 'chain' && <PolicyChainPage />}
          {currentPage === 'skills' && <SkillsPage />}
          {currentPage === 'knowledge' && <KnowledgePage />}
          {currentPage === 'chat' && <ChatPage />}
        </>
      )}
      <SettingsModal open={settingsModalOpen} onClose={closeSettingsModal} />
    </MainLayout>
  );
}
