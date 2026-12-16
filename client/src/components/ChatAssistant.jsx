import { useEffect, useRef, useState } from 'react';
import { useMatch } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { fetchChatStatus, sendChatMessage } from '../api/chat.js';
import { getApiErrorMessage } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ChatToolResult } from './ChatToolResult.jsx';
import { MarkdownText } from './MarkdownText.jsx';

const STARTER_PROMPTS = [
  'List all my connected repositories and their health scores.',
  'What are the top 5 hotspot files in this repository?',
  'Which files have single-owner bus factor risk?',
  'Is PR #1 risky? Explain the reasons.',
];

/**
 * Floating launcher + slide-over drawer chat assistant backed by /api/chat and MCP tools.
 * Rendered on all authenticated pages.
 */
export function ChatAssistant() {
  const { user, loading: authLoading } = useAuth();
  const directRepoMatch = useMatch('/repos/:id');
  const nestedRepoMatch = useMatch('/repos/:id/*');
  const activeRepoId = directRepoMatch?.params?.id || nestedRepoMatch?.params?.id;

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [showToolsList, setShowToolsList] = useState(false);

  const endRef = useRef(null);

  useEffect(() => {
    if (!open || !user) return;
    let active = true;

    async function loadStatus() {
      setStatusLoading(true);
      try {
        const res = await fetchChatStatus();
        if (active) setStatus(res);
      } catch (err) {
        if (active) {
          setError(getApiErrorMessage(err, 'Unable to check MCP assistant status'));
        }
      } finally {
        if (active) setStatusLoading(false);
      }
    }

    loadStatus();
    return () => {
      active = false;
    };
  }, [open, user]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (authLoading || !user) {
    return null;
  }

  const submitPrompt = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: trimmed };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setError('');
    setSending(true);

    try {
      const res = await sendChatMessage({
        message: trimmed,
        history,
        repoId: activeRepoId,
      });

      const assistantMsg = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        toolCalls: res.toolCalls || [],
        repoName: res.repoContext?.fullName || null,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to get response from MCP assistant'));
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitPrompt(input);
  };

  return (
    <>
      {/* Floating Launcher Button */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open MCP AI Assistant"
          className="fixed right-5 bottom-5 z-40 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg transition hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none"
        >
          <Sparkles className="h-4 w-4" />
          <span>Ask Repo X-Ray</span>
        </button>
      )}

      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Slide-over Drawer */}
      <aside
        aria-label="Repo X-Ray MCP Assistant"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-slate-200 bg-slate-50 shadow-2xl transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Bot className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Repo X-Ray Assistant</h2>
              <p className="text-xs text-slate-500">
                Ask questions backed by live repository analytics
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setError('');
                }}
                title="Clear conversation"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close assistant"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Status & Available MCP Tools Strip */}
        <div className="border-b border-slate-200 bg-white px-5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {statusLoading ? (
                <span className="text-slate-500">Connecting to MCP...</span>
              ) : status?.mcpConnected ? (
                <button
                  type="button"
                  onClick={() => setShowToolsList((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200 transition hover:bg-emerald-100"
                >
                  <Wrench className="h-3 w-3" />
                  MCP Ready &middot; {status.tools?.length || 0} tools
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-rose-200">
                  <AlertCircle className="h-3 w-3" />
                  MCP Unavailable
                </span>
              )}

              {activeRepoId && (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200">
                  Current repo active
                </span>
              )}
            </div>
          </div>

          {showToolsList && status?.tools?.length > 0 && (
            <ul className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5">
              {status.tools.map((t) => (
                <li key={t.name} className="text-[11px] text-slate-600">
                  <span className="font-mono font-semibold text-slate-800">{t.name}</span>
                  {t.description ? ` — ${t.description}` : ''}
                </li>
              ))}
            </ul>
          )}

          {status && !status.configured && (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800">
              <strong>GEMINI_API_KEY</strong> is not configured on the backend. Add it to{' '}
              <code>server/.env</code> and restart the server to enable chat.
            </div>
          )}

          {status?.mcpError && (
            <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700">
              MCP error: {status.mcpError}
            </div>
          )}
        </div>

        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {messages.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-600 shadow-2xs">
                Ask anything about your synced repositories. Answers are grounded in live{' '}
                <strong className="text-slate-800">MCP analytics tools</strong> — click any tool
                badge under an answer to inspect its data.
              </div>

              <div>
                <p className="mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  Suggested questions
                </p>
                <div className="flex flex-col gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending || (status && !status.configured)}
                      onClick={() => submitPrompt(prompt)}
                      className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/40 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-2xl rounded-br-xs bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-xs">
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-2">
                  <div className="rounded-2xl rounded-bl-xs border border-slate-200 bg-white px-4 py-3 shadow-2xs">
                    <MarkdownText content={msg.content} />
                  </div>

                  {msg.toolCalls?.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="px-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                        Tools Checked ({msg.toolCalls.length})
                      </p>
                      {msg.toolCalls.map((tool, toolIdx) => (
                        <ChatToolResult
                          key={tool.id || `${tool.name}-${toolIdx}`}
                          tool={tool}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 shadow-2xs">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              <span>Checking repository data via MCP...</span>
            </div>
          )}

          {error && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError('')}
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleFormSubmit}
          className="border-t border-slate-200 bg-white p-3.5"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder="Ask about hotspots, bus factor, coupling, or PR risk..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}
