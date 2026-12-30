import { Spin } from './components/ui';
import { lazy, Suspense, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { session } from './lib/api';
import { navigate, registerWorker, viewFromHash } from './lib/nav';
registerWorker();
import { Icon, Logo } from './components/Icon';
import Home from './pages/Home';
import { History, Order } from './pages/Activity';
import { get } from './lib/api';
import { Fab, PinLock, Splash } from './components/Screens';
import { useQuery } from '@tanstack/react-query';

// Screens download when first needed, then stay cached.
const AuthFlow = lazy(() => import('./pages/Auth'));
const Settings = lazy(() => import('./pages/Settings'));
const Markets = lazy(() => import('./pages/Markets'));
const CoinPage = lazy(() => import('./pages/Markets').then((m) => ({ default: m.CoinPage })));
const Bills = lazy(() => import('./pages/Pay').then((m) => ({ default: m.Bills })));
const SendUser = lazy(() => import('./pages/Pay').then((m) => ({ default: m.SendUser })));
const Receive = lazy(() => import('./pages/Money').then((m) => ({ default: m.Receive })));
const SendCrypto = lazy(() => import('./pages/Money').then((m) => ({ default: m.SendCrypto })));
const TopUp = lazy(() => import('./pages/Money').then((m) => ({ default: m.TopUp })));
const Trade = lazy(() => import('./pages/Money').then((m) => ({ default: m.Trade })));
const Withdraw = lazy(() => import('./pages/Money').then((m) => ({ default: m.Withdraw })));
const Alerts = lazy(() => import('./pages/Engage').then((m) => ({ default: m.Alerts })));
const Notifications = lazy(() => import('./pages/Engage').then((m) => ({ default: m.Notifications })));
const Rewards = lazy(() => import('./pages/Engage').then((m) => ({ default: m.Rewards })));
const Statements = lazy(() => import('./pages/Engage').then((m) => ({ default: m.Statements })));
const Support = lazy(() => import('./pages/Engage').then((m) => ({ default: m.Support })));
const preload = () => { import('./pages/Engage'); import('./pages/Markets'); import('./pages/Money'); import('./pages/Pay'); import('./pages/Settings'); };

const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false } } });
const NAV = [['home', 'Home', 'home'], ['markets', 'Crypto', 'swap'], ['history', 'Activity', 'list'], ['rewards', 'Rewards', 'plus'], ['settings', 'Account', 'user']] as const;

function Shell() {
  const [view, setView] = useState(viewFromHash);
  useEffect(() => { const sync = () => { setView(viewFromHash()); window.scrollTo(0, 0); };
    addEventListener('popstate', sync); addEventListener('zv:nav', sync); addEventListener('hashchange', sync);
    return () => { removeEventListener('popstate', sync); removeEventListener('zv:nav', sync); removeEventListener('hashchange', sync); }; }, []);
  const cli = useQueryClient();
  useEffect(() => { // fetch what the next taps will need, and the other screens' code, while the person reads this one
    for (const [key, url] of [['me', '/api/me'], ['wallet', '/api/wallet'], ['payout', '/api/payout-accounts'], ['assets', '/api/assets'], ['prices', '/api/prices']] as const) cli.prefetchQuery({ queryKey: [key], queryFn: () => get(url) });
    const t = setTimeout(preload, 1200); return () => clearTimeout(t);
  }, []);
  useEffect(() => { // coming back from the payment page: show that order straight away
    const ref = new URLSearchParams(location.search).get('deposit');
    if (ref && /^[A-Za-z0-9-]{8,60}$/.test(ref)) { history.replaceState(null, '', '/#/' + encodeURIComponent('done:' + ref)); setView('done:' + ref); }
  }, []);
  const go = (v: string) => { cli.invalidateQueries({ queryKey: ['wallet'] }); navigate(v); };
  const base = view.split(':')[0];
  const unread = useQuery({ queryKey: ['unread'], queryFn: () => get<{ unread: number }>('/api/notifications?limit=1'), refetchInterval: 30000 });
  return (
    <div className="min-h-screen md:flex">
      <aside className="sticky top-0 hidden h-screen w-60 flex-none flex-col gap-1.5 border-r border-black/10 p-4 dark:border-white/10 md:flex">
        <div className="mb-6 flex items-center gap-4 px-2 pt-2 text-xl font-bold"><Logo />Zenvora</div>
        {NAV.map(([id, label, icon]) => <button key={id} onClick={() => go(id)} className={`flex items-center gap-3 rounded-2xl px-4 py-3 text-left font-semibold ${base === id ? 'bg-black/5 shadow-[inset_3px_0_0_#0e8f7e] dark:bg-white/10' : 'text-neutral-500'}`}><Icon n={icon} />{label}</button>)}
      </aside>
      <main className="relative min-w-0 flex-1 px-4 pb-28 pt-5 md:px-10 md:pb-10 md:pt-8">
        <button onClick={() => go('notifications')} aria-label={`Notifications${unread.data?.unread ? `, ${unread.data.unread} unread` : ''}`} className="absolute right-4 top-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/5 dark:bg-white/10 md:right-10 md:top-7">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7zM10 20a2 2 0 0 0 4 0" /></svg>
          {!!unread.data?.unread && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">{unread.data.unread > 9 ? '9+' : unread.data.unread}</span>}</button>
        <Suspense fallback={<Spin />}>
        {view === 'home' && <Home go={go} />}
        {view === 'topup' && <TopUp go={go} />}
        {view === 'markets' && <Markets go={go} />}
        {view === 'bills' && <Bills go={go} />}
        {view === 'send-user' && <SendUser go={go} />}
        {base === 'coin' && <CoinPage key={view} go={go} code={view.slice(5)} />}
        {view.startsWith('trade:') && <Trade key={view} go={go} start={view.split(':')[1] === 'sell' ? 'sell' : 'buy'} asset={view.split(':')[2]} />}
        {view === 'withdraw' && <Withdraw go={go} />}
        {view.startsWith('receive:') && <Receive key={view} go={go} asset={view.split(':')[1]} />}
        {view.startsWith('send:') && <SendCrypto key={view} go={go} asset={view.split(':')[1]} />}
        {view === 'history' && <History go={go} />}
        {view === 'settings' && <Settings go={go} />}
        {base === 'order' && <Order reference={view.slice(6)} go={go} />}
        {base === 'done' && <Order key={view} reference={view.slice(5)} go={go} fresh />}
        {view === 'notifications' && <Notifications go={go} />}
        {view === 'rewards' && <Rewards go={go} />}
        {view === 'alerts' && <Alerts go={go} />}
        {view === 'statements' && <Statements go={go} />}
        {base === 'support' && <Support go={go} id={view.includes(':') ? view.slice(8) : undefined} />}
        </Suspense>
      </main>
      {view === 'home' && <Fab go={go} />}
      <nav className="fixed inset-x-0 bottom-0 z-10 flex justify-around border-t border-black/10 bg-paper/90 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur dark:border-white/10 dark:bg-night/90 md:hidden">
        {NAV.map(([id, label, icon]) => <button key={id} onClick={() => go(id)} className={`flex w-20 flex-col items-center gap-1 py-1 text-xs font-semibold ${base === id || (id === 'markets' && base === 'coin') ? 'text-acc' : 'text-neutral-500'}`}><Icon n={icon} />{label}</button>)}
      </nav>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    let booting = true;
    session.onChange((s) => { if (!s) { setLocked(false); qc.clear(); } else if (booting) setLocked(true); setState(s ? 'in' : 'out'); });
    Promise.resolve(session.restore()).finally(() => { booting = false; }); // only a reopened session is locked, not a fresh sign-in
  }, []);
  if (state === 'loading') return <Splash />;
  return <QueryClientProvider client={qc}>{state !== 'in' ? <Suspense fallback={<Splash />}><AuthFlow /></Suspense> : locked ? <PinLock onOpen={() => setLocked(false)} /> : <Shell />}</QueryClientProvider>;
}
