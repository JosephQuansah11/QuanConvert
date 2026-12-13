import React, { useEffect, useRef, useState } from 'react';
import { Sun, Moon, Plus } from 'lucide-react';
import { AudioStudio } from './components/AudioStudio';
import { ImageStudio } from './components/ImageStudio';

type WorkspaceMode = 'audio' | 'image';

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceMode>('audio');
  const [darkMode, setDarkMode] = useState(false);
  const triggerAddRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setWorkspace('audio');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            SonikFrame
          </a>

          {/* Zone 2: Clean Single-Line Text Navigation Links */}
          <nav className="flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setWorkspace('audio')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                workspace === 'audio'
                  ? 'border-blue-600 text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Audio Converter
            </button>
            <button
              type="button"
              onClick={() => setWorkspace('image')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                workspace === 'image'
                  ? 'border-blue-600 text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Image Studio
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="hidden sm:inline-flex items-center gap-1.5 py-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => triggerAddRef.current?.()}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Files
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Viewport */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-7">
        {workspace === 'audio' ? (
          <AudioStudio externalTriggerAddRef={triggerAddRef} />
        ) : (
          <ImageStudio externalTriggerAddRef={triggerAddRef} />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-[1360px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>SonikFrame Media Studio · MP3, WAV, FLAC & WebP, AVIF</span>
          <span>Temporary conversion buffers auto-expire after 45 minutes</span>
        </div>
      </footer>
    </div>
  );
}
