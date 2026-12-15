import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './tokens.css';
import './global.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { ApiRequestError } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ShortcutsProvider } from './components/Shortcuts';
import { LoadingState } from './components/States';
import { ToastProvider } from './components/Toasts';
import { ConsentGate } from './contribute/ConsentDialog';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProjectsPage } from './pages/ProjectsPage';

// spec 94d (start time): the projects list loads at once; a project, the studio, the character page and the rarer
// pages load when first opened, so the first screen does not wait for their code
const ProjectPage = lazy(() => import('./pages/ProjectPage').then((m) => ({ default: m.ProjectPage })));
const StudioPage = lazy(() => import('./studio/StudioPage').then((m) => ({ default: m.StudioPage })));
const CharacterPage = lazy(() => import('./characters/CharacterPage').then((m) => ({ default: m.CharacterPage })));
const JudgePage = lazy(() => import('./pages/JudgePage').then((m) => ({ default: m.JudgePage })));
const LibraryAdminPage = lazy(() => import('./pages/LibraryAdminPage').then((m) => ({ default: m.LibraryAdminPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const KnowledgeReviewPage = lazy(() => import('./pages/KnowledgeReviewPage').then((m) => ({ default: m.KnowledgeReviewPage })));
const WelcomePage = lazy(() => import('./onboarding/WelcomePage').then((m) => ({ default: m.WelcomePage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      // a 404 will not change by asking again
      retry: (count, err) => !(err instanceof ApiRequestError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary>
          <ToastProvider>
            <ShortcutsProvider>
              <Suspense fallback={<LoadingState label="Opening" />}>
                <Routes>
                  <Route path="/" element={<ProjectsPage />} />
                  <Route path="/welcome" element={<WelcomePage />} />
                  <Route path="/p/:projectId" element={<ProjectPage />} />
                  <Route path="/p/:projectId/c/:characterId" element={<CharacterPage />} />
                  <Route path="/p/:projectId/e/:effectId" element={<StudioPage />} />
                  <Route path="/judge" element={<JudgePage />} />
                  <Route path="/library-admin" element={<LibraryAdminPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/knowledge-review" element={<KnowledgeReviewPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
              <ConsentGate />
            </ShortcutsProvider>
          </ToastProvider>
        </ErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
