import { createContext } from 'react';

// Inside this context a finished reply shows its work unfolded. A subagent's
// view sets it: its work is what one opens it for.
export const TraceOpenContext = createContext(false);
