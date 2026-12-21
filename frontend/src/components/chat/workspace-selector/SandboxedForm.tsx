import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Input } from '@/components/ui/primitives/Input/Input';
import type { SandboxedRepo } from '@/utils/sandboxedThread';
import styles from './NewProject.module.scss';

interface SandboxedFormProps {
  initial: SandboxedRepo;
  onBack: () => void;
  onDone: (repo: SandboxedRepo) => void;
}

// What a sandboxed thread starts with: an empty folder, or a clone of a repo.
// The token is for that clone only, since the thread can't see the user's.
export function SandboxedForm({ initial, onBack, onDone }: SandboxedFormProps) {
  const [gitUrl, setGitUrl] = useState(initial.gitUrl);
  const [gitToken, setGitToken] = useState(initial.gitToken);
  const done = () => onDone({ gitUrl: gitUrl.trim(), gitToken: gitUrl.trim() ? gitToken : '' });

  return (
    <div className={styles.form}>
      <div className={styles['form-header']}>
        <Button
          variant="unstyled"
          type="button"
          onClick={onBack}
          aria-label="Back"
          className={styles['back-button']}
        >
          <ArrowLeft className={styles['back-icon']} aria-hidden="true" />
        </Button>
        <span className={styles['form-title']}>Sandboxed thread</span>
      </div>
      <p className={styles.helper}>
        Runs in a box of its own. It can't see your other projects, your environment variables or
        your GitHub token, and its files are deleted with the thread.
      </p>
      <Input
        variant="unstyled"
        name="sandbox-git-url"
        aria-label="Git repository URL (optional)"
        autoComplete="off"
        spellCheck={false}
        value={gitUrl}
        onChange={(e) => setGitUrl(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done();
        }}
        placeholder="Git URL to clone (optional)"
        autoFocus
        className={styles['text-input']}
      />
      {gitUrl.trim() && (
        <Input
          variant="unstyled"
          type="password"
          name="sandbox-git-token"
          aria-label="Access token for a private repository (optional)"
          autoComplete="off"
          value={gitToken}
          onChange={(e) => setGitToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') done();
          }}
          placeholder="Token for a private repo (optional, used once)"
          className={styles['text-input']}
        />
      )}
      <div className={styles.actions}>
        <Button type="button" size="sm" onClick={done}>
          {gitUrl.trim() ? 'Clone into sandbox' : 'Start empty'}
        </Button>
      </div>
    </div>
  );
}
