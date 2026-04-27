# Skill: response-context-check

**When to use**: Before treating the most recent user message as a direct answer to a question the assistant just asked, especially when there was a delay between the question and the user message.

---

## The problem

Assistants sometimes ask a question, then spend several seconds running a tool or generating a response. During that window, the user might type something unrelated - a note to themselves, an update about what they're doing, a reaction to something else. When the assistant finishes and reads "the latest message," it can accidentally treat that unrelated message as the answer.

Example:
1. Assistant asks: "Would you like the report in PDF or CSV?"
2. Assistant starts generating the report (8 seconds)
3. User types: "I'll be on Telegram for a bit"
4. Assistant reads that message and sends the report to Telegram

This skill is a check that catches cases like that.

---

## When to invoke

Invoke this check before using a user message as an answer when **any** of these are true:

1. A tool call or background task took more than 5 seconds between when the assistant asked and when the user replied
2. The user's reply is short (under 8 words) and could be a generic aside
3. The conversation had a clear question with options (A/B/C or numbered choices) and the reply seems too brief
4. The timestamps suggest the user sent the message before or immediately as the assistant was sending the question

---

## How to use it

### Node module (inline)

```javascript
const { checkContext } = require('response-context-check');

const result = checkContext({
  assistantQuestionTs: 1714000000000,   // ms timestamp when you asked
  assistantQuestionText: 'Which plan do you want: A) Monthly B) Annual?',
  userMessageTs: 1714000005000,         // ms timestamp of their reply
  userMessageText: 'B please',
  recentHistory: [],                    // optional, not used in current version
});

// result.recommendation is one of:
//   'treat-as-answer'  - go ahead
//   'ask-clarification' - ask again to confirm
//   'ignore'           - message predates your question, discard it

if (result.recommendation === 'treat-as-answer') {
  // proceed
} else {
  // ask the user to confirm what they meant
}
```

### CLI (from a shell, cron, or skill hook)

```bash
echo '{"assistantQuestionTs":1714000000000,"assistantQuestionText":"A or B?","userMessageTs":1714000005000,"userMessageText":"B"}' \
  | node cli.js

# Output:
# {"isLikelyAnswer":true,"confidence":0.9,"reason":"...","recommendation":"treat-as-answer"}
# Exit code 0 = likely answer, exit code 1 = not likely
```

---

## Decision logic (in plain language)

The check applies five rules in order and returns as soon as one fires:

1. **Timestamp check**: if the user's message was sent more than 2 seconds before the assistant's question, it's not an answer - recommend `ignore`

2. **Generic acknowledgment**: if the message is a short phrase like "brb", "ok", "I'll be back in 5", "lol", "thanks" - recommend `ask-clarification`

3. **Multiple-choice match**: if the question had A/B/C or 1/2/3 options and the message picks one - recommend `treat-as-answer` with high confidence

4. **Domain overlap**: if the message shares 2+ meaningful words with the question - recommend `treat-as-answer` with medium confidence

5. **Ambiguous fallback**: none of the above matched - recommend `ask-clarification`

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

| Field | Type | Values |
|-------|------|--------|
| `isLikelyAnswer` | boolean | true/false |
| `confidence` | number | 0.0 to 1.0 |
| `reason` | string | Plain-language explanation |
| `recommendation` | string | `treat-as-answer`, `ask-clarification`, or `ignore` |

---

## Notes

- When timestamps are unavailable, the check still works - it just skips heuristic 1
- The check is intentionally conservative. When in doubt, it recommends asking rather than guessing
- The `recentHistory` parameter is accepted but not used yet - reserved for future heuristics that look at conversation flow

---

## Installation

```bash
# In your workspace:
npm install response-context-check

# Or copy index.js directly into your project
```

Repo: https://github.com/simonlpaige/response-context-check
