import { useEffect, useState } from 'react';
import { FolderClock, Moon, Plus, Sun } from 'lucide-react';
import { MyPollsModal } from './components/MyPollsModal';
import { ConfirmPollPage } from './pages/ConfirmPollPage';
import { CreatePollPage } from './pages/CreatePollPage';
import { PollPage } from './pages/PollPage';

type Route =
  | { kind: 'home' }
  | { kind: 'poll'; id: string }
  | { kind: 'confirm'; id: string };

const THEME_KEY = 'slotin:theme';

function getInitialDark(): boolean {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return false;
}

function parseRoute(pathname: string): Route {
  const pollMatch = pathname.match(/^\/p\/([a-zA-Z0-9_-]+)\/?$/);
  if (pollMatch) return { kind: 'poll', id: pollMatch[1] };

  const confirmMatch = pathname.match(/^\/c\/([a-zA-Z0-9_-]+)\/?$/);
  if (confirmMatch) return { kind: 'confirm', id: confirmMatch[1] };

  return { kind: 'home' };
}

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [myPollsOpen, setMyPollsOpen] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(() => getInitialDark());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    function onPopState() {
      setPathname(window.location.pathname);
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function toggleTheme() {
    setIsDark((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  function navigate(to: string) {
    window.history.pushState({}, '', to);
    setPathname(window.location.pathname);
    setMyPollsOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const route = parseRoute(pathname);

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-zinc-950">
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: Brand + Page Context */}
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex shrink-0 items-center gap-2 text-sm font-bold tracking-tight text-zinc-950"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 64 64"
                fill="none"
                aria-hidden="true"
                className="h-7 w-7 shrink-0 rounded-lg ring-1 ring-zinc-200 dark:ring-zinc-800"
              >
                <rect width="64" height="64" rx="10" fill="#09090B" />
                <rect x="16" y="14" width="32" height="9" rx="1.5" fill="#FAFAFA" />
                <rect x="16" y="27.5" width="18" height="9" rx="1.5" fill="#3B82F6" />
                <rect x="38" y="27.5" width="10" height="9" rx="1.5" fill="#27272A" />
                <rect x="16" y="41" width="32" height="9" rx="1.5" fill="#FAFAFA" />
                <rect x="16" y="21" width="9" height="8" fill="#FAFAFA" />
                <rect x="39" y="34" width="9" height="9" fill="#FAFAFA" />
              </svg>
              <span className={route.kind !== 'home' ? 'hidden sm:inline' : ''}>Slotin</span>
            </button>
            <div id="header-left-slot" className="flex min-w-0 items-center" />
          </div>

          {/* Center: Contextual tabs (Timeline | Dashboard | Confirm poll) */}
          <div id="header-center-slot" className="flex items-center" />

          {/* Right: Contextual actions + Theme toggle + My polls + New poll */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div id="header-actions-slot" className="flex items-center gap-1.5" />

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 transition-colors hover:bg-zinc-50 hover:text-zinc-950"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setMyPollsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950"
            >
              <FolderClock className="h-3.5 w-3.5 text-zinc-500" />
              <span className="hidden md:inline">My polls</span>
            </button>

            {route.kind !== 'home' && (
              <button
                type="button"
                onClick={() => navigate('/')}
                title="Create new poll"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">New</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <MyPollsModal
        open={myPollsOpen}
        onClose={() => setMyPollsOpen(false)}
        onNavigate={navigate}
      />

      <main>
        {route.kind === 'poll' ? (
          <PollPage
            pollId={route.id}
            onGoHome={() => navigate('/')}
            onOpenConfirmPoll={(cid) => navigate(`/c/${cid}`)}
          />
        ) : route.kind === 'confirm' ? (
          <ConfirmPollPage
            confirmPollId={route.id}
            onGoHome={() => navigate('/')}
            onOpenSourcePoll={(pid, tab) =>
              navigate(tab === 'dashboard' ? `/p/${pid}?tab=dashboard` : `/p/${pid}`)
            }
          />
        ) : (
          <CreatePollPage onCreated={(id) => navigate(`/p/${id}`)} />
        )}
      </main>
    </div>
  );
}
