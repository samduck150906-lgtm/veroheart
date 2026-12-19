import React, { useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  ExternalLink,
  FlaskConical,
  Home,
  Inbox,
  LayoutDashboard,
  LayoutList,
  LogOut,
  Menu,
  NotebookPen,
  Settings,
  ShoppingBag,
  Tag,
  Trash2,
  Users,
  DatabaseZap,
  X,
  ScanSearch,
} from 'lucide-react';
import { clearAdminSession } from '../../lib/adminSession';
import './admin.css';

/** 메뉴 이름만으로는 뭘 하는 곳인지 알기 어려운 화면이 있어 한 줄로 설명한다. */
const MENU_DESCRIPTIONS: Record<string, string> = {
  '/admin': '오늘의 등록 현황과 처리해야 할 운영 항목을 한눈에 봅니다.',
  '/admin/products': '앱에 노출되는 제품을 등록·수정하고 노출 여부와 상단 고정을 관리합니다.',
  '/admin/categories': '앱 홈·검색에 보이는 카테고리와 그 순서를 직접 관리합니다.',
  '/admin/price-approvals': '판매처에서 가격이 바뀐 제품입니다. 승인해야 앱 가격이 바뀝니다.',
  '/admin/product-requests': '사용자가 검색했지만 없어서 등록을 요청한 제품입니다.',
  '/admin/scan-submissions': '자동 판정하지 못한 제품 스캔과 실패 건을 확인하고 처리합니다.',
  '/admin/ingredients': '성분 사전을 관리하고, 사전에 없어 매칭되지 않은 원료명을 검수합니다.',
  '/admin/data-quality': '원재료·영양정보·바코드·이미지가 빠진 제품을 공식 출처로 채워 넣는 작업 목록입니다.',
  '/admin/users': '회원·반려동물·찜·활동을 조회하고 보호자 문의에 따라 프로필을 정정합니다.',
  '/admin/diary': '보호자의 급여 기록을 조회하고 사유를 남겨 정정합니다.',
  '/admin/reviews': '회원 별점을 조회하고 사유를 남겨 숨기거나 복구합니다.',
  '/admin/audit': '관리자 처리 담당자와 변경 전후 내용·사유를 확인합니다.',
  '/admin/trash': '삭제한 제품·성분을 되살릴 수 있는 안전망입니다. 영구 삭제 전까지 보관됩니다.',
  '/admin/settings': '점검 모드·가입 허용 등 앱 전체에 적용되는 스위치입니다.',
};

const AdminLayout: React.FC = () => {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const menuItems = useMemo(
    () => [
      { path: '/admin', icon: <LayoutDashboard size={18} />, label: '대시보드' },
      { path: '/admin/users', icon: <Users size={18} />, label: '회원 관리' },
      { path: '/admin/products', icon: <ShoppingBag size={18} />, label: '제품 관리' },
      { path: '/admin/ingredients', icon: <FlaskConical size={18} />, label: '성분 관리' },
      { path: '/admin/categories', icon: <LayoutList size={18} />, label: '카테고리 관리' },
      { path: '/admin/price-approvals', icon: <Tag size={18} />, label: '판매가 승인' },
      { path: '/admin/product-requests', icon: <Inbox size={18} />, label: '제품 등록 요청' },
      { path: '/admin/scan-submissions', icon: <ScanSearch size={18} />, label: '스캔 검토' },
      { path: '/admin/data-quality', icon: <DatabaseZap size={18} />, label: '데이터 품질' },
      { path: '/admin/diary', icon: <NotebookPen size={18} />, label: '식이 다이어리' },
      { path: '/admin/reviews', icon: <Inbox size={18} />, label: '별점 관리' },
      { path: '/admin/audit', icon: <LayoutList size={18} />, label: '관리자 변경 이력' },
      { path: '/admin/trash', icon: <Trash2 size={18} />, label: '휴지통' },
      { path: '/admin/settings', icon: <Settings size={18} />, label: '시스템 설정' },
    ],
    [],
  );

  useEffect(() => {
    document.body.classList.add('admin-mode');
    const root = document.getElementById('root');
    root?.classList.add('admin-mode');
    return () => {
      document.body.classList.remove('admin-mode');
      root?.classList.remove('admin-mode');
    };
  }, []);

  const activeMenu = menuItems.find((item) =>
    item.path === '/admin' ? location.pathname === '/admin' : location.pathname.startsWith(item.path),
  );

  useEffect(() => {
    document.title = `${activeMenu?.label ?? '페이지를 찾을 수 없음'} | VERORO Admin`;
  }, [activeMenu?.label, location.pathname]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, []);

  return (
    <div className="admin-shell">
      {mobileOpen && (
        <button type="button" className="admin-sidebar-scrim" aria-label="메뉴 닫기" onClick={() => setMobileOpen(false)} />
      )}
      <aside className={`admin-sidebar ${mobileOpen ? 'open' : ''}`} aria-label="관리자 메뉴">
        <div className="admin-logo-wrap">
          <img className="admin-logo-badge" src="/veroro-mark-192.png" alt="" aria-hidden="true" />
          <div className="admin-logo-text">
            <h2><img src="/veroro-logo.png" width="100" height="21" alt="VERORO" /></h2>
            <p>Admin Console</p>
          </div>
          <button type="button" className="admin-sidebar-close" aria-label="메뉴 닫기" onClick={() => setMobileOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <nav className="admin-nav">
          {menuItems.slice(0, 4).map((item) => {
            const active = item.path === '/admin'
              ? location.pathname === '/admin'
              : location.pathname.startsWith(item.path);
            return (
              <Link key={item.path} to={item.path} onClick={() => setMobileOpen(false)} className={`admin-nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
          <details open={menuItems.slice(4).some(item => item.path === activeMenu?.path)}>
            <summary className="admin-nav-link" style={{ cursor: 'pointer' }}>기타 운영 기능</summary>
            {menuItems.slice(4).map(item => <Link key={item.path} to={item.path} onClick={() => setMobileOpen(false)} className={`admin-nav-link ${item.path === activeMenu?.path ? 'active' : ''}`} aria-current={item.path === activeMenu?.path ? 'page' : undefined}>
              {item.icon}<span>{item.label}</span>
            </Link>)}
          </details>
        </nav>

        <div className="admin-sidebar-footer">
          <a href="https://veroro-app.netlify.app/" target="_blank" rel="noreferrer" className="admin-sidebar-btn">
            <Home size={16} />
            <span>서비스 홈 보기</span>
            <ExternalLink size={13} className="admin-sidebar-external" />
          </a>
          <button
            type="button"
            className="admin-sidebar-btn"
            onClick={() => {
              clearAdminSession();
              window.location.reload();
            }}
          >
            <LogOut size={16} />
            <span>로그아웃</span>
          </button>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-topbar">
          <button type="button" className="admin-menu-button" aria-label="메뉴 열기" onClick={() => setMobileOpen(true)}>
            <Menu size={20} />
          </button>
          <div className="admin-topbar-copy">
            <h1>{activeMenu?.label ?? '관리자 콘솔'}</h1>
            <p>{MENU_DESCRIPTIONS[activeMenu?.path ?? ''] ?? '성분 분석·식이 다이어리 서비스의 운영 데이터를 관리하세요.'}</p>
          </div>
          <div className="admin-profile-chip">
            <div className="admin-profile-avatar">AD</div>
            <div className="admin-profile-meta">
              <strong>관리자</strong>
              <span>인증됨</span>
            </div>
          </div>
        </header>

        <section className="admin-content animate-fade-in">
          <Outlet />
        </section>
      </main>
    </div>
  );
};

export default AdminLayout;
