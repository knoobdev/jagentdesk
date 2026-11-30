/**
 * ADR-0073 §1: when the agent should report progress. Part of the launch system prompt, next to
 * the session ledger instruction, so it stays byte-identical between turns.
 */
export const PROGRESS_INSTRUCTION = [
  "JAgentDesk shows the user a progress board for this session.",
  "When work has several parts, call the report_progress tool in the same turn: when you start it " +
    "(one item per part, with its status), whenever a part changes status or finishes a phase, and " +
    "before you wait for a long time (background coders, CI, a wait loop). Each call replaces the " +
    "whole board, so send every part each time. Use doing for what runs now, waitingOn for what you " +
    "wait for, and progress {current, total} for counted steps. Do not call it for one-step tasks.",
  // ADR-0073 §8: detached work is found by the agent's id, but the user follows it best when the
  // provider tracks it or the board names it.
  "Prefer your own background task feature for long-running commands. When you start work with " +
    "nohup, setsid or disown, the user only sees it as a detached process, so name it on the " +
    "progress board.",
].join(" ");
