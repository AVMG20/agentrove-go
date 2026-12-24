import { useState, useEffect, useMemo, useId } from 'react';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { BaseModal } from '@/components/ui/shared/BaseModal/BaseModal';
import { DialogFooter } from '@/components/ui/shared/DialogFooter/DialogFooter';
import { DialogError } from '@/components/ui/shared/DialogError/DialogError';
import { FileIcon } from '@/components/ui/shared/FileIcon/FileIcon';
import { Textarea } from '@/components/ui/primitives/Textarea/Textarea';
import type { CustomSkill } from '@/types/user.types';
import { skillService, type SkillFileEntry, type SkillLocation } from '@/services/skillService';
import styles from './SkillEditDialog.module.scss';

interface SkillEditDialogProps {
  isOpen: boolean;
  // The list the skill came from; the skill's own scope picks the copy.
  location: SkillLocation;
  skill: CustomSkill | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function SkillEditDialog({
  isOpen,
  location,
  skill,
  onClose,
  onSaved,
}: SkillEditDialogProps) {
  const workspaceId = location.workspaceId;
  const target = useMemo(() => ({ workspaceId, scope: skill?.scope }), [workspaceId, skill?.scope]);
  const titleId = useId();
  const [files, setFiles] = useState<SkillFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [modifiedFiles, setModifiedFiles] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !skill) return;
    setFiles([]);
    setSelectedPath(null);
    setModifiedFiles(new Map());
    setError(null);
    setLoading(true);

    let cancelled = false;
    void skillService
      .getSkillFiles(target, skill.sources[0], skill.name)
      .then((loaded) => {
        if (cancelled) return;
        // SKILL.md first: it is what the skill is.
        const sorted = [...loaded].sort(
          (a, b) =>
            Number(b.path === 'SKILL.md') - Number(a.path === 'SKILL.md') ||
            a.path.localeCompare(b.path),
        );
        setFiles(sorted);
        setSelectedPath(sorted.find((file) => !file.is_binary)?.path ?? null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : 'Failed to load skill files');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, skill, target]);

  const selectedFile = files.find((file) => file.path === selectedPath);
  const hasChanges = modifiedFiles.size > 0;

  const handleChange = (file: SkillFileEntry, value: string) => {
    const next = new Map(modifiedFiles);
    if (value === file.content) next.delete(file.path);
    else next.set(file.path, value);
    setModifiedFiles(next);
  };

  const handleSave = async () => {
    if (!skill) return;

    setSaving(true);
    setError(null);
    try {
      const merged = files.map((file) => {
        const modified = modifiedFiles.get(file.path);
        return modified === undefined ? file : { ...file, content: modified };
      });
      await skillService.updateSkill(target, skill.sources[0], skill.name, merged);
      await onSaved();
      onClose();
      toast.success('Saved');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Failed to update skill');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || !skill) return null;

  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      size="4xl"
      className={styles.dialog}
      ariaLabelledBy={titleId}
    >
      <h3 id={titleId} className={styles.title}>
        {skill.name}
      </h3>

      <div className={styles.content}>
        {loading && <p className={styles.placeholder}>Loading files…</p>}
        {files.length > 1 && (
          <ul className={styles.files} aria-label="Files">
            {files.map(({ path }) => (
              <li key={path}>
                <button
                  type="button"
                  className={clsx(styles.file, path === selectedPath && styles['file--selected'])}
                  onClick={() => setSelectedPath(path)}
                  aria-current={path === selectedPath || undefined}
                >
                  <FileIcon name={path} className={styles['file-icon']} />
                  <span className={styles['file-path']}>{path}</span>
                  {modifiedFiles.has(path) && (
                    <span className={styles.modified} role="img" aria-label="Changed" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {selectedFile?.is_binary && (
          <p className={styles.placeholder}>
            This file isn&apos;t text, so it can&apos;t be edited.
          </p>
        )}
        {selectedFile && !selectedFile.is_binary && (
          <Textarea
            // Undo stays within the file it belongs to.
            key={selectedFile.path}
            variant="unstyled"
            className={styles.editor}
            value={modifiedFiles.get(selectedFile.path) ?? selectedFile.content}
            onChange={(e) => handleChange(selectedFile, e.target.value)}
            aria-label={selectedFile.path}
            spellCheck={false}
          />
        )}
      </div>

      <DialogError error={error} />
      <DialogFooter
        onCancel={onClose}
        onSave={handleSave}
        saveLabel="Save changes"
        saving={saving}
        disabled={!hasChanges || loading}
        bordered
      />
    </BaseModal>
  );
}
