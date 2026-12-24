# Only interactive shells: turns start the CLIs through `bash -lc ... exec`,
# which skips functions anyway, and get their account from the API.
case $- in *i*) ;; *) return 0 2>/dev/null ;; esac

_agentrove_profile_run() {
  local provider=$1
  shift
  local f="$HOME/.agentrove/terminal/$provider.sh"
  if [ -r "$f" ]; then
    (. "$f" && command "$@")
  else
    command "$@"
  fi
}

claude() { _agentrove_profile_run claude claude "$@"; }
codex() { _agentrove_profile_run codex codex "$@"; }
agy() { _agentrove_profile_run antigravity agy "$@"; }
