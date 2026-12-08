import { useState } from 'react';
import { Check, Copy, Globe, Smartphone, Terminal, X } from 'lucide-react';

interface QuickAccessModalProps {
  open: boolean;
  onClose: () => void;
}

export function QuickAccessModal({ open, onClose }: QuickAccessModalProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!open) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3001';
  const cliCommand = 'npm run build:cli && npm link && tasksnap "fixed auth bug on mobile"';
  const quickUrl = `${origin}/?quick=1`;
  const bookmarkletHref = `javascript:(function(){var t=(window.getSelection&&window.getSelection().toString())||document.title||'';window.open('${origin}/?quick=1&text='+encodeURIComponent(t),'tasksnap_quick','width=560,height=540,menubar=no,toolbar=no,status=no');})();`;

  async function copyText(text: string, which: 'cmd' | 'url') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'cmd') {
        setCopiedCmd(true);
        setTimeout(() => setCopiedCmd(false), 1800);
      } else {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 1800);
      }
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-access-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#12151C] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="quick-access-title" className="text-base font-semibold text-zinc-100">
              Add Tasks Without Opening the App
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Log tasks straight from your terminal or any browser tab.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="Close quick access"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-zinc-200">
              <Terminal className="h-3.5 w-3.5 text-indigo-400" />
              1. Terminal / IDE CLI
            </div>
            <p className="mb-2.5 text-xs text-zinc-400">
              Run <code className="text-zinc-200">tasksnap &quot;rough note&quot;</code> right in VS Code or your shell, press <code className="text-zinc-200">Enter</code> to confirm.
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2">
              <code className="flex-1 truncate font-mono text-[11px] text-zinc-300">
                {cliCommand}
              </code>
              <button
                type="button"
                onClick={() => void copyText(cliCommand, 'cmd')}
                className="shrink-0 rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
                title="Copy CLI setup command"
              >
                {copiedCmd ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-zinc-200">
              <Globe className="h-3.5 w-3.5 text-indigo-400" />
              2. Browser Bookmarklet &amp; Quick Popout
            </div>
            <p className="mb-3 text-xs text-zinc-400">
              Drag this button to your bookmarks bar. Click it on any page (PR, Slack, docs) to capture selected text in a tiny popup:
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={bookmarkletHref}
                onClick={(e) => e.preventDefault()}
                draggable
                className="inline-flex cursor-grab items-center gap-1.5 rounded-lg bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-200 ring-1 ring-indigo-500/40 transition hover:bg-indigo-500/30"
                title="Drag to your bookmarks bar"
              >
                + TaskSnap Quick Add
              </a>

              <button
                type="button"
                onClick={() => void copyText(quickUrl, 'url')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-300 transition hover:border-zinc-700"
              >
                {copiedUrl ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied URL
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy ?quick=1 URL
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-zinc-200">
              <Smartphone className="h-3.5 w-3.5 text-indigo-400" />
              3. Mobile App (iOS &amp; Android PWA)
            </div>
            <p className="text-xs text-zinc-400">
              Open this URL on your phone and tap <strong className="text-zinc-200">Add to Home Screen</strong> for full-screen voice &amp; quick task capture anywhere.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
