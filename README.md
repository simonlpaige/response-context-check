# response-context-check

A small Node module that tells you whether a user's message is likely an answer to a question your assistant just asked, or just noise that arrived while the assistant was busy.

Zero dependencies. Under 200 lines of logic. Works anywhere Node runs.

---

## The problem

Here's a sequence that bites chat assistants more often than you'd think:

1. Assistant asks: "Which payment plan would you like - monthly or annual?"
2. Assistant kicks off a slow tool call that takes 8 seconds
3. While waiting, the user types: "I'll be on Telegram"
4. The tool finishes. Assistant reads the latest user message and thinks "I'll be on Telegram" is the answer to the payment question
5. Assistant routes to Telegram, confused

This happens because most assistants just read "the latest user message" and assume it's a reply to their last question. When there's a delay - tool calls, slow generation, background processing - that assumption breaks.

This module gives you a way to check before acting.

---

## Install

```bash
npm install response-context-check
```

Or just copy `index.js` into your project. There's nothing to install beyond Node stdlib.

---

## Usage

### As a module

```javascript
const { checkContext } = require('response-context-check');

const result = checkContext({
  assistantQuestionTs: 1714000000000,   // Unix ms timestamp of your question
  assistantQuestionText: 'Which plan: A) Monthly or B) Annual?',
  userMessageTs: 1714000008000,         // Unix ms timestamp of their reply
  userMessageText: "I'll be on Telegram",
});

console.log(result);
// {
//   isLikelyAnswer: false,
//   confidence: 0.6,
//   reason: 'Message looks like a generic acknowledgment or aside, not a direct answer',
//   recommendation: 'ask-clarification'
// }
```

### As a CLI

Reads JSON from stdin, prints JSON to stdout.

```bash
echo '{
  "assistantQuestionTs": 1714000000000,
  "assistantQuestionText": "Which plan: A) Monthly or B) Annual?",
  "userMessageTs": 1714000003000,
  "userMessageText": "B please"
}' | node cli.js

# Output:
# {"isLikelyAnswer":true,"confidence":0.9,"reason":"User picked \"b\", which matches an option in the multiple-choice question","recommendation":"treat-as-answer"}
# Exit code: 0 (likely answer) or 1 (not likely)
```

---

## How the check works

Five heuristics, applied in order. The first one that fires wins.

### 1. Timestamp check

If the user's message timestamp is more than 2 seconds before your question's timestamp, the message predates your question. It cannot be an answer. Confidence: 0.95, recommendation: `ignore`.

```
userMessageTs < assistantQuestionTs - 2000  =>  ignore
```

### 2. Generic acknowledgment

Short phrases like "ok", "brb", "I'll be back in 5", "thanks", "lol", "on my way" don't answer questions. They're asides or state updates. Recommendation: `ask-clarification`.

### 3. Multiple-choice match

If your question had A/B/C options or 1/2/3 numbered options, and the user's message picks one of them - that's a real answer. Confidence: 0.9, recommendation: `treat-as-answer`.

### 4. Domain overlap

If the message shares two or more content words with your question (after stripping stop words), it's probably on-topic. Confidence: 0.65, recommendation: `treat-as-answer`.

### 5. Ambiguous fallback

None of the above matched. The message doesn't obviously relate to the question. Confidence: 0.4, recommendation: `ask-clarification`.

---

## Output shape

```json
{
  "isLikelyAnswer": true,
  "confidence": 0.9,
  "reason": "User picked 'B', which matches an option in the multiple-choice question",
  "recommendation": "treat-as-answer"
}
```

`recommendation` is always one of:
- `treat-as-answer` - message is likely a real reply to your question
- `ask-clarification` - ambiguous; better to re-ask than to assume
- `ignore` - message predates your question; treat it as prior context, not an answer

---

## Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `assistantQuestionTs` | number | no | Unix ms timestamp when the assistant asked the question |
| `assistantQuestionText` | string | no | The text of the question |
| `userMessageTs` | number | no | Unix ms timestamp of the user's message |
| `userMessageText` | string | yes | The user's message to evaluate |
| `recentHistory` | array | no | Conversation history (reserved for future use) |

Timestamps are optional. If omitted, heuristic 1 is skipped and the rest still apply.

---

## Running tests

```bash
node --test tests/
```

Tests cover all 5 heuristic branches. Built with Node's built-in test runner - no test framework needed.

---

## OpenClaw skill

`skills/response-context-check/SKILL.md` is a self-contained skill file you can drop into any OpenClaw workspace. It tells the assistant when and how to invoke this check.

---

## Why isn't this in OpenClaw or Claude Code core?

It should be. Here's the argument:

**The bug is architectural.** Both OpenClaw and Claude Code read the latest user message and assume it's a response to the last assistant message. That assumption holds in simple back-and-forth conversation. It breaks when the assistant does anything slow - tool calls, generation, background spawns.

**The fix is cheap.** A timestamp comparison and four regex patterns. Under 200 lines. No external dependencies. You don't need a model to do this - it's pre-model triage.

**The cost of getting it wrong is real.** When an assistant misreads context, it takes an action the user didn't intend. That action is often hard to undo (message sent, file deleted, order placed). Even one wrong action per hundred interactions destroys trust faster than a dozen other bugs.

**Where it belongs in the stack:**
- OpenClaw: as middleware in the turn-processing pipeline, before the agent reads the inbound message. Check the timestamp delta since the last outbound question, and if it's long enough, run the context check automatically.
- Claude Code: as a pre-turn hook, similar to how it already handles tool-call context.
- Model providers (Anthropic): as a recipe in the cookbook, since this pattern applies to any streaming assistant that does async work mid-conversation.

**Why it hasn't been built upstream yet:** Probably because it only manifests clearly in assistants that take a few seconds between receiving a message and responding. Fast assistants (sub-second) rarely see it. Slower, tool-heavy assistants see it constantly.

---

## License

MIT. Simon Paige, 2026.
