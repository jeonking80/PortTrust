import { Link, Route, Routes } from 'react-router';
import type { OrgPortal, Portal } from './api';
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
        <Route path="handovers/:handoverId" element={<HandoverPage />} />
      </Route>
      <Route path="*" element={<main className="home"><h1>없는 화면입니다</h1><Link to="/">처음으로</Link></main>} />
    </Routes>
  );
}

function Home() {
  return (
    <main className="home">
      <h1>PortTrust</h1>
      <p>터미널과 운송사가 함께 확인하는 컨테이너 인수·인계 기록</p>
      <nav className="portals">
        {(Object.keys(PORTALS) as Portal[]).map((portal) => (
          <Link key={portal} to={`/${portal}`} className="card" data-portal={portal}>
            <strong>{PORTALS[portal].name}</strong>
            <span>{PORTALS[portal].description}</span>
          </Link>
        ))}
      </nav>
    </main>
  );
}
