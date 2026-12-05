import { useCallback, type RefObject } from 'react';
import { useEnhancePromptMutation } from '@/hooks/queries/useChatQueries';

interface UseInputEnhanceOptions {
  setMessage: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  messageRef: RefObject<string>;
  hasMessage: boolean;
}

export function useInputEnhance({
  setMessage,
  textareaRef,
  messageRef,
  hasMessage,
}: UseInputEnhanceOptions) {
  const focusTextarea = useCallback(
    (text: string) => {
      const textarea = textareaRef.current;
      if (textarea) {
        setTimeout(() => {
          textarea.focus();
          const length = text.length;
          textarea.setSelectionRange(length, length);
        }, 0);
      }
    },
    [textareaRef],
  );

  const enhancePromptMutation = useEnhancePromptMutation({
    onSuccess: (enhancedPrompt) => {
      setMessage(enhancedPrompt);
      focusTextarea(enhancedPrompt);
    },
  });

  const isEnhancing = enhancePromptMutation.isPending;

  const handleEnhancePrompt = useCallback(() => {
    if (!hasMessage || isEnhancing) return;
    enhancePromptMutation.mutate(messageRef.current.trim());
  }, [hasMessage, isEnhancing, enhancePromptMutation, messageRef]);

  return {
    isEnhancing,
    handleEnhancePrompt,
  };
}
