# Browser controls and privacy

[Back to pairing](../README.md#pair).

## Browser controls

Select a session and type `/` for loaded extension commands, skills, and prompt templates. The list
loads in bounded pages rather than stopping after 128 entries. Insert a suggestion, add arguments,
then send. Steering and follow-ups require an explicit choice; uncertain writes are never retried.

Each agent keeps its own text draft as you switch conversations or reconnect. The browser tab keeps
up to 32 drafts in memory, dropping the least recently edited when full. Drafts are not saved across
reloads and are cleared on logout. Photos are not part of drafts. An uncertain send keeps the text;
check the conversation before sending again.

**Recent** is the default. It shows all live agents that worked in the last hour, whether you used
Pi from the terminal or the app. If none qualify, it shows just the most recently active live
agent, or the first live agent if none have recorded activity. Opening a conversation doesn't
count as work. **Idle** and **Working** show all agents in that state, regardless of recency. Agents
with unknown live status don't appear in those two tabs. Changing filters doesn't close the
conversation. Captain sessions remain first within each filtered list.

Extension commands execute immediately, not as steering or follow-ups, and accept text arguments
only.
“Submitted” acknowledges dispatch, not completion or success. Dialogs, notifications, and command
errors
remain in Pi's terminal; the browser shows when terminal interaction is required. Arbitrary custom
terminal screens and built-in interactive commands such as `/model` are not browser interfaces.
Command names must contain no whitespace or control characters and fit the 16,000-character input
limit. Unsupported catalog entries do not hide other commands; invoking one is rejected, not sent to
the model as ordinary text.

A **Captain** badge marks sessions with the live [Captain](https://github.com/jlodenius/paj-captain)
capability. It follows the existing registry
poll (normally every five seconds), not names or historic mode entries. Missing, malformed, or stale
capabilities show no badge; badges are hidden while reconnecting or awaiting a fresh session list.
This is an advisory capability indicator, not authorization or an instantaneous runtime-mode
guarantee.

## Images from the agent

Ask the agent to attach a particular screenshot or image. The `paj_rc_send_image` tool accepts PNG,
JPEG, or WebP up to 1 MiB by project-relative path or by absolute path under `/tmp`. Temporary
images must be regular files owned by the current user, not symlinks or hard links. No Git
repository or copying is required. The image appears in the conversation where it was shared;
tap it to enlarge it without leaving the app. Pi's terminal shows the path, not an inline image.

A paired browser can revisit attachments while that RC connection remains live. Attachments are
kept in memory only, up to eight per session. They aren't saved in Pi history or retained when
the session disconnects or Paj RC restarts. An attachment confirmation isn't a read receipt.

## Privacy

Only the public app shell is cached, never credentials, conversations, photos, or writes. Photos
stay
in browser memory until submitted; Pi and its provider then handle them as normal input. In RC, tap
a sent photo in its message to see it again while that message and image are still available in the
connected Pi session’s history. RC does not keep a separate copy or cache photos for offline use.
Closing the browser does not stop work. Context counts are estimates, not billing totals.
