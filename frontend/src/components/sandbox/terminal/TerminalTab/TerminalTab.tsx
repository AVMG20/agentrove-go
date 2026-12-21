import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { SquareTerminal, Unplug, WifiOff } from 'lucide-react';
import { logger } from '@/utils/logger';
import '@xterm/xterm/css/xterm.css';

import { Button } from '@/components/ui/primitives/Button/Button';
import { EmptyState } from '@/components/ui/shared/EmptyState/EmptyState';
import { useResolvedTheme } from '@/hooks/useResolvedTheme';
import { apiClient, WS_BASE_URL } from '@/lib/api';

import { useXterm } from '@/hooks/useXterm';
import { TerminalSearch } from '@/components/sandbox/terminal/TerminalSearch/TerminalSearch';
import type { TerminalSize } from '@/types/sandbox.types';
import styles from './TerminalTab.module.scss';

export interface TerminalTabProps {
  isVisible: boolean;
  sandboxId?: string;
  terminalId?: string;
  // Workspace-relative shell start dir (the chat's worktree); root when unset.
  cwd?: string;
  // Sent on connect so the box points claude, codex and agy at this account.
  profileId?: string;
  shouldClose?: boolean;
  onClosed?: () => void;
}

type SessionState = 'idle' | 'connecting' | 'reconnecting' | 'ready' | 'error' | 'disconnected';

const encoder = new TextEncoder();

// Mirrors backend WS_CLOSE_* codes in app/constants.py
const WS_CLOSE_NORMAL = 1000;
const WS_CLOSE_AUTH_FAILED = 4001;
const WS_CLOSE_SANDBOX_NOT_FOUND = 4004;
const WS_CLOSE_INVALID_CWD = 4005;

// Unexpected drops (backend restart, network blip) retry on their own with
// exponential backoff (1s, 2s, 4s) before falling back to the Reconnect button.
const MAX_AUTO_RECONNECTS = 3;
const RECONNECT_BASE_DELAY_MS = 1000;

export function TerminalTab({
  isVisible,
  sandboxId,
  terminalId,
  cwd,
  profileId,
  shouldClose = false,
  onClosed,
}: TerminalTabProps) {
  const resolvedTheme = useResolvedTheme();
  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const [closeReason, setCloseReason] = useState<string | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);

  const lastSentSizeRef = useRef<TerminalSize | null>(null);
  const hasSentInitRef = useRef(false);
  const focusOnNextWriteRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const isClosingRef = useRef(false);
  const isVisibleRef = useRef(isVisible);
  const shouldCloseRef = useRef(shouldClose);
  // Auto-reconnects since the last healthy session; reset once the PTY answers.
  const autoReconnectsRef = useRef(0);

  const resetWsRefs = useCallback(() => {
    wsRef.current = null;
    hasSentInitRef.current = false;
    focusOnNextWriteRef.current = false;
    lastSentSizeRef.current = null;
  }, []);

  const handleFit = useCallback((size: TerminalSize) => {
    if (!hasSentInitRef.current) {
      return;
    }

    const ws = wsRef.current;
    const lastSent = lastSentSizeRef.current;

    if (
      !ws ||
      ws.readyState !== WebSocket.OPEN ||
      (lastSent && lastSent.rows === size.rows && lastSent.cols === size.cols)
    ) {
      return;
    }

    ws.send(JSON.stringify({ type: 'resize', rows: size.rows, cols: size.cols }));
    lastSentSizeRef.current = size;
  }, []);

  const { fitTerminal, isReady, searchAddonRef, terminalRef, wrapperRef } = useXterm({
    isVisible,
    mode: resolvedTheme,
    onData: (data: string) => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(encoder.encode(data));
      }
    },
    onFit: handleFit,
  });

  shouldCloseRef.current = shouldClose;
  isVisibleRef.current = isVisible;

  useEffect(() => {
    if (!sandboxId || !isReady) return;

    // Reset on every (re)connect so stale screen contents and cursor position
    // do not leak into the next PTY — the server repaints via tmux on request.
    terminalRef.current?.reset();

    const params = new URLSearchParams();
    if (terminalId) params.set('terminalId', terminalId);
    if (cwd) params.set('cwd', cwd);
    if (profileId) params.set('profile_id', profileId);
    const query = params.toString();
    const wsUrl = `${WS_BASE_URL}/${sandboxId}/terminal${query ? `?${query}` : ''}`;

    setSessionState('connecting');
    setCloseReason(null);

    let cancelled = false;
    let teardown: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = (token: string) => {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      hasSentInitRef.current = false;
      focusOnNextWriteRef.current = true;
      lastSentSizeRef.current = null;

      const handleOpen = () => {
        ws.send(JSON.stringify({ type: 'auth', token }));

        const size =
          fitTerminal() ??
          (terminalRef.current
            ? { rows: terminalRef.current.rows, cols: terminalRef.current.cols }
            : { rows: 24, cols: 80 });

        ws.send(JSON.stringify({ type: 'init', rows: size.rows, cols: size.cols }));
        hasSentInitRef.current = true;
        lastSentSizeRef.current = size;
      };

      const handleStdout = (data: string) => {
        const terminal = terminalRef.current;
        if (!terminal) {
          return;
        }
        const focusAfterWrite = focusOnNextWriteRef.current;
        focusOnNextWriteRef.current = false;
        terminal.write(
          data,
          focusAfterWrite
            ? () => {
                // Reattached tmux modes must be parsed before focus so TUIs
                // receive the focus event and paint without a user click.
                if (wsRef.current !== ws) {
                  return;
                }
                terminal.refresh(0, terminal.rows - 1);
                if (isVisibleRef.current) {
                  terminal.focus();
                }
              }
            : undefined,
        );
        autoReconnectsRef.current = 0;
        setSessionState((prev) => (prev === 'connecting' ? 'ready' : prev));
      };

      const handleMessage = (event: MessageEvent) => {
        if (typeof event.data !== 'string') {
          return;
        }

        let message: Record<string, unknown>;
        try {
          message = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          logger.error('Malformed terminal frame', 'TerminalTab', event.data);
          return;
        }

        // Server ping is a NAT/LB keepalive — no pong is expected.
        if (message.type === 'ping') {
          return;
        }
        if (message.type === 'stdout' && typeof message.data === 'string') {
          handleStdout(message.data);
          return;
        }
        if (message.type === 'init') {
          const rows = typeof message.rows === 'number' ? message.rows : undefined;
          const cols = typeof message.cols === 'number' ? message.cols : undefined;
          if (rows && cols) {
            lastSentSizeRef.current = { rows, cols };
          }
          // A reattach with an unchanged size produces no output on its own,
          // so ask tmux for a repaint now that this socket can display it —
          // an earlier connection torn down mid-handshake may have consumed
          // the previous repaint.
          ws.send(JSON.stringify({ type: 'refresh' }));
          autoReconnectsRef.current = 0;
          setSessionState('ready');
        }
      };

      // A socket error is always followed by a close event, which owns the
      // state transition. Setting 'error' here used to make handleClose skip
      // the 'disconnected' state, leaving a dead terminal with no Reconnect.
      const handleError = () => {
        logger.error('Terminal socket error', 'TerminalTab');
      };

      const handleClose = (event: CloseEvent) => {
        resetWsRefs();
        // User-initiated tab close tears the socket down on purpose — don't
        // surface that as an unexpected disconnect.
        if (isClosingRef.current) {
          return;
        }
        // The server closes with WS_CLOSE_AUTH_FAILED / WS_CLOSE_SANDBOX_NOT_FOUND
        // and a human-readable reason. Surface both so the overlay can tell the
        // user why the connection dropped instead of showing a generic message.
        if (
          event.code === WS_CLOSE_AUTH_FAILED ||
          event.code === WS_CLOSE_SANDBOX_NOT_FOUND ||
          event.code === WS_CLOSE_INVALID_CWD
        ) {
          setCloseReason(event.reason || null);
          setSessionState('error');
          return;
        }
        // Any other close while this effect is live (backend restart, network
        // drop) is unexpected — retry with backoff, then offer a manual
        // reconnect instead of a frozen terminal. A normal closure is the
        // server ending this viewer on purpose (another tab attached to the
        // terminal, or the shell exited): retrying would steal the terminal
        // back and ping-pong between tabs, so only offer Reconnect.
        if (event.code !== WS_CLOSE_NORMAL && autoReconnectsRef.current < MAX_AUTO_RECONNECTS) {
          const delay = RECONNECT_BASE_DELAY_MS * 2 ** autoReconnectsRef.current;
          autoReconnectsRef.current += 1;
          setSessionState('reconnecting');
          retryTimer = setTimeout(() => setConnectAttempt((attempt) => attempt + 1), delay);
          return;
        }
        setSessionState('disconnected');
      };

      const handleBeforeUnload = () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'detach' }));
        }
        ws.close();
      };

      ws.addEventListener('open', handleOpen);
      ws.addEventListener('message', handleMessage);
      ws.addEventListener('error', handleError);
      ws.addEventListener('close', handleClose);
      window.addEventListener('beforeunload', handleBeforeUnload);

      teardown = () => {
        window.removeEventListener('beforeunload', handleBeforeUnload);
        ws.removeEventListener('open', handleOpen);
        ws.removeEventListener('message', handleMessage);
        ws.removeEventListener('error', handleError);
        ws.removeEventListener('close', handleClose);

        if (!shouldCloseRef.current && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'detach' }));
        }
        ws.close();
        resetWsRefs();
      };
    };

    // Mint a fresh token instead of reading the cached one, which may be expired.
    void apiClient
      .getValidToken()
      .then((token) => {
        if (cancelled) return;
        if (!token) {
          // Route the null-token case through the catch so both auth
          // failures share one error path.
          throw new Error('Missing terminal auth token');
        }
        connect(token);
      })
      .catch((error) => {
        if (!cancelled) {
          logger.error('Terminal auth token mint failed', 'TerminalTab', error);
          setSessionState('error');
          setCloseReason('Terminal authentication failed');
        }
      });

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      teardown?.();
      setSessionState('idle');
    };
  }, [
    sandboxId,
    terminalId,
    cwd,
    profileId,
    isReady,
    connectAttempt,
    fitTerminal,
    terminalRef,
    resetWsRefs,
  ]);

  useEffect(() => {
    if (!shouldClose || isClosingRef.current) {
      return;
    }

    isClosingRef.current = true;
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'close' }));
    }
    ws?.close();
    resetWsRefs();
    setSessionState('idle');
    onClosed?.();
  }, [shouldClose, onClosed, resetWsRefs]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }

    requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  }, [isVisible, terminalRef]);

  const overlayMessage = !isReady
    ? 'Initializing terminal...'
    : sessionState === 'connecting'
      ? 'Connecting to terminal…'
      : sessionState === 'reconnecting'
        ? 'Connection lost — reconnecting…'
        : sessionState === 'error'
          ? (closeReason ?? 'Terminal connection interrupted')
          : sessionState === 'disconnected'
            ? 'Terminal disconnected'
            : null;
  // Every terminal state that isn't retrying on its own gets a manual way out.
  const canReconnect = sessionState === 'error' || sessionState === 'disconnected';
  const overlayIcon = canReconnect
    ? Unplug
    : isReady && sessionState === 'reconnecting'
      ? WifiOff
      : SquareTerminal;

  const handleReconnect = () => {
    autoReconnectsRef.current = 0;
    setConnectAttempt((attempt) => attempt + 1);
  };

  return (
    <div className={styles['terminal-tab']}>
      <div className={styles['terminal-tab-body']}>
        <div
          ref={wrapperRef}
          className={clsx(
            styles['terminal-surface'],
            !isVisible && styles['terminal-surface--hidden'],
          )}
        />
      </div>
      <TerminalSearch
        isReady={isReady}
        mode={resolvedTheme}
        searchAddonRef={searchAddonRef}
        terminalRef={terminalRef}
      />
      {isVisible && overlayMessage && (
        <div className={styles['terminal-overlay']}>
          <EmptyState icon={overlayIcon} title={overlayMessage}>
            {canReconnect && (
              <Button variant="outline" size="sm" onClick={handleReconnect}>
                Reconnect
              </Button>
            )}
          </EmptyState>
        </div>
      )}
    </div>
  );
}
