import { memo } from 'react';
import { SendButton, StopButton } from './SendButton';
import type { SendButtonStatus } from './SendButton';
import { AttachButton } from './AttachButton';
import { EnhanceButton } from './EnhanceButton';
import { Textarea } from './Textarea';
import { InputControls } from './InputControls';
import { ComposerField } from './ComposerField';
import { ComposerAttachmentSlots } from './ComposerAttachmentSlots';
import { SelectionAttachments } from './SelectionAttachments';
import { InputSuggestionsPanel } from './InputSuggestionsPanel';
import { ComposerUsage } from './ComposerUsage';
import { ComposerAccount } from './ComposerAccount';
import { InputProvider } from './InputProvider';
import { ComposerBranch } from './ComposerBranch';
import { useInputContext } from '@/hooks/useInputContext';
import { useIsMobile } from '@/hooks/useIsMobile';
import type { ContextUsageInfo } from '@/utils/contextUsage';
import type { AgentKind } from '@/types/chat.types';
import styles from './Input.module.scss';

export interface InputProps {
  message: string;
  setMessage: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onAttach?: (files: File[]) => void;
  attachedFiles?: File[] | null;
  isLoading: boolean;
  isStreaming?: boolean;
  onStopStream?: () => void;
  placeholder?: string;
  selectedModelId: string;
  onModelChange: (modelId: string) => void;
  // The provider profile picker; hidden without onProfileChange.
  selectedProfileId?: string;
  onProfileChange?: (profileId: string) => void;
  // The thread has messages, so picking another profile starts a new thread.
  profileLocked?: boolean;
  // The selected profile's provider: its models, and Claude-only controls.
  agentKind?: AgentKind;
  dropdownPosition?: 'top' | 'bottom';
  showAttachedFilesPreview?: boolean;
  contextUsage?: ContextUsageInfo;
  // The home page picks the branch above the composer.
  showBranch?: boolean;
  // Off where the page shows the plan usage itself.
  showUsage?: boolean;
  compact?: boolean;
  chatId?: string;
  showLoadingSpinner?: boolean;
  disabled?: boolean;
}

export const Input = memo(function Input(props: InputProps) {
  return (
    <InputProvider {...props}>
      <InputLayout />
    </InputProvider>
  );
});

function InputLayout() {
  const { state, actions, meta } = useInputContext();
  const isMobile = useIsMobile();

  // Stop has its own button, so send only ever sends (or queues while streaming).
  const sendStatus: SendButtonStatus = state.isStreaming
    ? state.hasContent
      ? 'ready'
      : 'idle'
    : state.isLoading && state.showLoadingSpinner
      ? 'loading'
      : state.hasContent && !state.isLoading
        ? 'ready'
        : 'idle';

  const contextRing = state.contextUsage && <ComposerUsage contextUsage={state.contextUsage} />;

  return (
    <ComposerField
      ref={meta.formRef}
      onSubmit={actions.handleSubmit}
      isDragging={state.isDragging}
      dragHandlers={meta.dragHandlers}
      // Phones: every control is a chip in the swipeable row under the field, and
      // the context ring sits in the field's corner. Desktop has room for what
      // shapes the message in the field, and where it runs under it.
      corner={isMobile && contextRing}
      footer={
        <div className={styles.footer}>
          <ComposerAccount />
          {isMobile && <InputControls />}
          <ComposerBranch />
          {!isMobile && contextRing}
        </div>
      }
      attachments={
        <>
          <ComposerAttachmentSlots
            isDragging={state.isDragging}
            files={state.showPreview && state.attachedFiles ? state.attachedFiles : []}
            previewUrls={state.previewUrls}
            onRemoveFile={actions.handleRemoveFile}
            onEditImage={actions.handleDrawClick}
            showFileUpload={state.showFileUpload}
            onCloseFileUpload={() => actions.setShowFileUpload(false)}
            onFileSelect={actions.handleFileSelect}
            editingImageIndex={state.editingImageIndex}
            showDrawingModal={state.showDrawingModal}
            onCloseDrawing={actions.closeDrawingModal}
            onSaveDrawing={actions.handleDrawingSave}
          />

          <SelectionAttachments
            selections={state.attachedSelections}
            onRemove={actions.handleRemoveSelection}
          />
        </>
      }
      textarea={
        <>
          <Textarea
            ref={meta.textareaRef}
            message={state.message}
            setMessage={actions.setMessage}
            placeholder={state.placeholder}
            isLoading={state.isLoading}
            disabled={state.isDisabled}
            onKeyDown={actions.handleKeyDown}
            onPaste={actions.handlePaste}
            onCursorPositionChange={actions.setCursorPosition}
            compact={state.compact}
          />
          <InputSuggestionsPanel />
        </>
      }
      leadingActions={
        <>
          <AttachButton
            disabled={state.isDisabled}
            onFiles={actions.handleAddFiles}
            onAttach={() => {
              actions.resetDragState();
              actions.setShowFileUpload(true);
            }}
          />
          {!isMobile && <InputControls />}
        </>
      }
      actions={
        <>
          <EnhanceButton
            onEnhance={actions.handleEnhancePrompt}
            isEnhancing={state.isEnhancing}
            disabled={state.isLoading || !state.hasMessage}
          />
          {state.canStop && <StopButton onClick={actions.handleStopClick} />}
          <SendButton
            status={sendStatus}
            disabled={
              sendStatus === 'idle' ||
              sendStatus === 'loading' ||
              state.isEnhancing ||
              state.isDisabled
            }
            onClick={actions.handleSendClick}
            type="button"
            showLoadingSpinner={state.showLoadingSpinner}
            queues={state.isStreaming}
          />
        </>
      }
    />
  );
}
