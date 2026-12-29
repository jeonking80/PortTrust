import { ArrowRight, Monitor, Truck, Warehouse, type LucideIcon } from 'lucide-react';
import { Link, Route, Routes } from 'react-router';
import type { OrgPortal, Portal } from './api';
import { Harbor } from './Harbor';
import { HandoverPage } from './HandoverPage';
import { HandoverList } from './HandoverList';
import { PORTALS } from './labels';
import { MonitorPage } from './MonitorPage';
import { PortalShell } from './PortalShell';
import { RegisterPage } from './RegisterPage';
import { RequestsPage } from './RequestsPage';

export function App() {
  return (
    <Routes>
      <Route index element={<Home />} />
      {(['terminal', 'carrier'] satisfies OrgPortal[]).map((portal) => (
        <Route key={portal} path={portal} element={<PortalShell key={portal} portal={portal} />}>
          <Route index element={<HandoverList />} />
          {portal === 'terminal' && <Route path="new" element={<RegisterPage />} />}
          <Route path="handovers/:handoverId" element={<HandoverPage />} />
          <Route path="requests" element={<RequestsPage />} />
        </Route>
      ))}
      <Route path="monitor" element={<PortalShell key="monitor" portal="monitor" />}>
        <Route index element={<MonitorPage />} />
        <Route path="handovers" element={<HandoverList />} />
        <Route path="handovers/:handoverId" element={<HandoverPage />} />
      </Route>
      <Route path="*" element={<main className="not-found"><h1>없는 화면입니다</h1><p>주소가 바뀌었거나 잘못 입력되었습니다.</p><Link className="button" to="/">처음으로</Link></main>} />
    </Routes>
  );
}

const ICONS: Record<Portal, LucideIcon> = { terminal: Warehouse, carrier: Truck, monitor: Monitor };
const FLOW = [
  ['터미널이 등록', '컨테이너 번호와 상태, 현장 사진을 남깁니다.'],
  ['기사가 확인', '봉인과 외관을 직접 보고 입력합니다.'],
  ['양측이 승인', '같은 내용에 두 기관이 모두 승인합니다.'],
  ['인계 완료', '기록은 양쪽에 똑같이 남고 고칠 수 없습니다.'],
];

function Home() {
  return (
    <main className="home">
      <title>PortTrust</title>
      <section className="hero">
        <Harbor />
        <div><p className="logo">PortTrust</p><h1>컨테이너 인계,<br />양쪽이 같은 기록을 봅니다</h1></div>
      </section>
      <section className="roles">
        <h2>어떤 일을 하시나요?</h2>
        <nav>
          {(Object.keys(PORTALS) as Portal[]).map((portal) => {
            const Icon = ICONS[portal];
            return (
              <Link key={portal} to={`/${portal}`} data-portal={portal}>
                <Icon aria-hidden /><span><strong>{PORTALS[portal].who}</strong><small>{PORTALS[portal].description}</small></span><ArrowRight aria-hidden />
              </Link>
            );
          })}
        </nav>
        <h2>이렇게 진행됩니다</h2>
        <ol className="flow">{FLOW.map(([title, text], i) => <li key={title}><b>{i + 1}</b><strong>{title}</strong><span>{text}</span></li>)}</ol>
      </section>
    </main>
  );
}
