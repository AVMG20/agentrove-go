import toast from 'react-hot-toast';
import { useDraftField } from '@/hooks/useDraftField';
import {
  useAuthConfigQuery,
  useCurrentUserQuery,
  useSetRegistrationMutation,
} from '@/hooks/queries/useAuthQueries';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Select } from '@/components/ui/primitives/Select/Select';
import { SegmentedControl } from '@/components/ui/primitives/SegmentedControl/SegmentedControl';
import { Switch } from '@/components/ui/primitives/Switch/Switch';
import type { ApiFieldKey, GeneralSecretFieldConfig } from '@/types/settings.types';
import type { UserSettings } from '@/types/user.types';
import { useUIStore } from '@/store/uiStore';
import { Input } from '@/components/ui/primitives/Input/Input';
import { SecretInput } from '@/components/settings/inputs/SecretInput/SecretInput';
import { ModelSelector } from '@/components/chat/model-selector/ModelSelector';
import { THEMES } from '@/utils/theme';
import { PruneBoxRow } from './PruneBoxRow';
import styles from './GeneralSettingsTab.module.scss';

type GitIdentityField = 'git_author_name' | 'git_author_email';

interface GeneralSettingsTabProps {
  fields: GeneralSecretFieldConfig[];
  settings: UserSettings;
  revealedFields: Record<ApiFieldKey, boolean>;
  onPersistSecret: (field: ApiFieldKey, value: string) => void;
  onPersistGitIdentity: (field: GitIdentityField, value: string) => void;
  onCommitAttributionChange: (enabled: boolean) => void;
  onToggleVisibility: (field: ApiFieldKey) => void;
  onDeleteAllChats: () => void;
  onNotificationsEnabledChange: (enabled: boolean) => void;
  onTitleModelChange: (modelId: string) => void;
  onAutoCompactWindowChange: (tokens: number) => void;
  onBrowserToolsEnabledChange: (enabled: boolean) => void;
  onSendRightAwayChange: (enabled: boolean) => void;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className={styles['section-title']}>{title}</h3>
      <div className={styles.group}>{children}</div>
    </section>
  );
}

const AUTO_COMPACT_WINDOWS = [
  { value: 100_000, label: '100k' },
  { value: 250_000, label: '250k' },
  { value: 500_000, label: '500k' },
  { value: 750_000, label: '750k' },
  { value: 1_000_000, label: '1M' },
];

const THEME_OPTIONS = THEMES.map(({ value, label }) => ({ value, label }));

function ThemeControl() {
  const theme = useUIStore((state) => state.theme);
  const setTheme = useUIStore((state) => state.setTheme);
  return (
    <SegmentedControl
      options={THEME_OPTIONS}
      value={theme}
      onChange={setTheme}
      className={styles['theme-control']}
    />
  );
}

function SecretField({
  field,
  savedValue,
  isVisible,
  onPersist,
  onToggleVisibility,
}: {
  field: GeneralSecretFieldConfig;
  savedValue: string;
  isVisible: boolean;
  onPersist: (field: ApiFieldKey, value: string) => void;
  onToggleVisibility: (field: ApiFieldKey) => void;
}) {
  const { draft, setDraft, handleBlur } = useDraftField(savedValue, (v) => onPersist(field.key, v));

  return (
    <div>
      <div className={styles['field-header']}>
        <div>
          <h4 className={styles['setting-title']}>{field.label}</h4>
          <p className={styles['field-desc']}>{field.description}</p>
        </div>
      </div>
      <SecretInput
        value={draft}
        placeholder={field.placeholder}
        isVisible={isVisible}
        onChange={setDraft}
        onBlur={handleBlur}
        onToggleVisibility={() => onToggleVisibility(field.key)}
        helperText={field.helperText}
      />
    </div>
  );
}

function TextField({
  field,
  label,
  description,
  placeholder,
  type,
  autoComplete,
  savedValue,
  onPersist,
}: {
  field: GitIdentityField;
  label: string;
  description: string;
  placeholder: string;
  type: 'text' | 'email';
  autoComplete: string;
  savedValue: string;
  onPersist: (field: GitIdentityField, value: string) => void;
}) {
  const { draft, setDraft, handleBlur } = useDraftField(savedValue, (v) => onPersist(field, v));
  const id = `settings-${field}`;

  return (
    <div>
      <div className={styles['field-header']}>
        <div>
          <label htmlFor={id} className={styles['setting-title']}>
            {label}
          </label>
          <p className={styles['field-desc']}>{description}</p>
        </div>
      </div>
      <Input
        id={id}
        type={type}
        value={draft}
        placeholder={placeholder}
        autoComplete={autoComplete}
        maxLength={200}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={handleBlur}
        className={styles['text-input']}
      />
    </div>
  );
}

// Superuser-only: whether new accounts can sign up. When REGISTRATION_DISABLED
// pins it off on the server there's nothing to change here, so the section hides.
function AdministrationSection() {
  const { data: config } = useAuthConfigQuery();
  const setRegistration = useSetRegistrationMutation({
    onSuccess: (next) =>
      toast.success(next.registration_enabled ? 'Sign-ups enabled' : 'Sign-ups disabled', {
        id: 'settings-saved',
      }),
    onError: (error) => toast.error(error.message || 'Failed to update sign-ups'),
  });
  if (!config || config.registration_locked) return null;

  return (
    <Section title="Administration">
      <div className={styles['pref-row']}>
        <div className={styles['pref-text']}>
          <h4 className={styles['setting-title']}>Allow new sign-ups</h4>
          <p className={styles['field-desc']}>
            Let anyone with the link create an account on this instance.
          </p>
        </div>
        <Switch
          checked={config.registration_enabled}
          onCheckedChange={(enabled) => setRegistration.mutate(enabled)}
          disabled={setRegistration.isPending}
          aria-label="Allow new sign-ups"
        />
      </div>
    </Section>
  );
}

export function GeneralSettingsTab({
  fields,
  settings,
  revealedFields,
  onPersistSecret,
  onPersistGitIdentity,
  onCommitAttributionChange,
  onToggleVisibility,
  onDeleteAllChats,
  onNotificationsEnabledChange,
  onTitleModelChange,
  onAutoCompactWindowChange,
  onBrowserToolsEnabledChange,
  onSendRightAwayChange,
}: GeneralSettingsTabProps) {
  const isSuperuser = useCurrentUserQuery().data?.is_superuser ?? false;

  return (
    <div className={styles.general}>
      <h2 className={styles.title}>General</h2>
      <Section title="GitHub and commits">
        {fields.map((field) => (
          <SecretField
            key={field.key}
            field={field}
            savedValue={settings[field.key] ?? ''}
            isVisible={revealedFields[field.key]}
            onPersist={onPersistSecret}
            onToggleVisibility={onToggleVisibility}
          />
        ))}
        <TextField
          field="git_author_name"
          label="Commit name"
          description="Name Claude and other agents commit under. Leave empty to keep the box's git config."
          placeholder="Ada Lovelace"
          type="text"
          autoComplete="name"
          savedValue={settings.git_author_name ?? ''}
          onPersist={onPersistGitIdentity}
        />
        <TextField
          field="git_author_email"
          label="Commit email"
          description="Email Claude and other agents commit under. Leave empty to keep the box's git config."
          placeholder="ada@example.com"
          type="email"
          autoComplete="email"
          savedValue={settings.git_author_email ?? ''}
          onPersist={onPersistGitIdentity}
        />
        <div className={styles['pref-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Claude attribution</h4>
            <p className={styles['field-desc']}>
              Add Claude&apos;s Co-Authored-By line to commits and its footer to pull requests.
            </p>
          </div>
          <Switch
            checked={settings.commit_attribution}
            onCheckedChange={onCommitAttributionChange}
            aria-label="Claude attribution"
          />
        </div>
      </Section>

      <Section title="Preferences">
        <div className={styles['pref-row']}>
          <h4 className={styles['setting-title']}>Theme</h4>
          <ThemeControl />
        </div>
        <div className={styles['pref-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Notifications</h4>
            <p className={styles['field-desc']}>
              Send notifications for permission requests, questions, and finished or failed tasks.
            </p>
          </div>
          <Switch
            checked={settings.notifications_enabled}
            onCheckedChange={onNotificationsEnabledChange}
            aria-label="Notifications"
          />
        </div>
        <div className={styles['pref-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Send messages right away</h4>
            <p className={styles['field-desc']}>
              A message sent while an agent works interrupts it. Claude keeps running commands and
              subagents going in the background; other agents stop and start on your message. Off:
              Claude reads it after its current step, other agents after their turn.
            </p>
          </div>
          <Switch
            checked={settings.send_right_away}
            onCheckedChange={onSendRightAwayChange}
            aria-label="Send messages right away"
          />
        </div>
        <div className={styles['pref-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Helper model</h4>
            <p className={styles['field-desc']}>
              Used for chat titles, prompt enhancing, and AI commit messages and PR descriptions.
            </p>
          </div>
          <ModelSelector
            selectedModelId={settings.title_model_id}
            onModelChange={onTitleModelChange}
            dropdownAlign="right"
          />
        </div>
        <div className={styles['pref-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Auto-compact</h4>
            <p className={styles['field-desc']}>
              Claude summarizes the conversation once its context reaches this many tokens.
            </p>
          </div>
          <div className={styles['select-control']}>
            <Select
              value={settings.auto_compact_window}
              onChange={(e) => onAutoCompactWindowChange(Number(e.target.value))}
              className={styles.select}
              aria-label="Auto-compact"
            >
              {AUTO_COMPACT_WINDOWS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {settings.browser_available !== false && (
          <div className={styles['pref-row']}>
            <div className={styles['pref-text']}>
              <h4 className={styles['setting-title']}>Browser tools</h4>
              <p className={styles['field-desc']}>
                Let agents drive the headless browser in your box to test web apps. It starts on
                first use and stops when idle; you can watch it in the Browser view.
              </p>
            </div>
            <Switch
              checked={settings.browser_tools_enabled}
              onCheckedChange={onBrowserToolsEnabledChange}
              aria-label="Browser tools"
            />
          </div>
        )}
      </Section>

      {isSuperuser && <AdministrationSection />}

      <Section title="Data">
        <div className={styles['data-row']}>
          <div className={styles['pref-text']}>
            <h4 className={styles['setting-title']}>Delete all threads</h4>
            <p className={styles['field-desc']}>
              Permanently deletes every thread and its history. This can&apos;t be undone.
            </p>
          </div>
          <Button
            type="button"
            onClick={onDeleteAllChats}
            variant="outline"
            size="sm"
            className={styles['delete-button']}
          >
            Delete all
          </Button>
        </div>
        <PruneBoxRow />
      </Section>
    </div>
  );
}
