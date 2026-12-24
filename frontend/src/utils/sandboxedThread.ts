// The picker's choice for a sandboxed thread: it gets a box of its own,
// created with the thread, so there's no workspace id to pick.
export const SANDBOXED_SELECTION = 'sandboxed';

export interface SandboxedRepo {
  gitUrl: string;
  gitToken: string;
}
