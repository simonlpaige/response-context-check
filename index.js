'use strict';

/**
 * response-context-check
 *
 * Checks whether a user message is likely an answer to a question the
 * assistant just asked, or just a coincidental message that arrived
 * while the assistant was thinking.
 *
 * The core problem: the assistant asks "which would you prefer, A or B?"
 * The user types "I'll be back in 5 minutes" during the assistant's 8-second
 * tool call. The assistant finishes, reads the latest user message, and
 * thinks "I'll be back in 5 minutes" is the answer to its question.
 *
 * This module gives the assistant a way to check before acting.
 *
 * Author: Simon Paige <simonlpaige@gmail.com>
 * License: MIT
 */

/**
 * Generic acknowledgment phrases. These are messages that don't actually
 * answer anything - they're just the user filling space or acknowledging
 * something that isn't the question.
 */
const GENERIC_ACKS = [
  /^(ok|okay|k|yep|yup|yeah|yes|no|nope|sure|fine|got it|makes sense|understood|cool|great|sounds good|nice|perfect|alright|alr|mmk|mhm|uh huh)\b/i,
  /^(thanks|thank you|thx|ty)\b/i,
  /^(brb|afk|back|be right back|one sec|one second|hold on|just a sec|sec)\b/i,
  /^(i('?ll| will) be (back|around|on|there|at))/i,
  /^(on my way|heading (out|back)|leaving now)/i,
  /^(haha|lol|lmao|heh|ha|😂|👍|👌|✅)\b/i,
  /^(np|no problem|no worries|nw|nbd)\b/i,
  /^(good|bad|not sure)\s*\.?$/i,
];

/**
 * Extract content words (nouns, verbs, meaningful terms) from a string.
 * Strips common stop words to reduce noise.
 *
 * This is intentionally simple. We're doing overlap scoring, not NLP.
 */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'as', 'is', 'it', 'its', 'was', 'are',
  'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'could', 'should', 'may', 'might', 'shall', 'can',
  'i', 'you', 'we', 'they', 'he', 'she', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'when', 'where', 'how', 'why', 'my', 'your',
  'our', 'their', 'not', 'no', 'so', 'if', 'then', 'than', 'just',
  'also', 'more', 'very', 'really', 'like', 'about', 'up', 'out',
  'there', 'here', 'all', 'any', 'some', 'one', 'two', 'three',
]);

function extractContentWords(text) {
  if (!text || typeof text !== 'string') return new Set();
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP_WORDS.has(w))
  );
}

/**
 * Extract multiple-choice option keys from a question.
 * Handles: "A) ...", "1. ...", "option A", "choice 1", etc.
 */
function extractMultipleChoiceOptions(questionText) {
  if (!questionText) return [];

  const options = [];

  // Letter options: A) B) C) or A. B. C. or (A) (B) (C)
  const letterPattern = /\b([A-E])[).:\s]/g;
  let m;
  while ((m = letterPattern.exec(questionText)) !== null) {
    options.push(m[1].toLowerCase());
  }

  // Number options: 1) 2) 3) or 1. 2. 3.
  const numberPattern = /\b([1-9])[).:\s]/g;
  while ((m = numberPattern.exec(questionText)) !== null) {
    options.push(m[1]);
  }

  // Option text after the key: "A) yes" -> add "yes" too
  const optionTextPattern = /\b[A-E1-9][).:\s]+(\w+)/gi;
  while ((m = optionTextPattern.exec(questionText)) !== null) {
    const word = m[1].toLowerCase();
    if (word.length > 1 && !STOP_WORDS.has(word)) {
      options.push(word);
    }
  }

  return [...new Set(options)];
}

/**
 * Check whether a user message is likely an answer to an assistant question.
 *
 * @param {object} params
 * @param {number} params.assistantQuestionTs   - Unix timestamp (ms) when the assistant asked
 * @param {string} params.assistantQuestionText - The text of the assistant's question
 * @param {number} params.userMessageTs         - Unix timestamp (ms) of the user message
 * @param {string} params.userMessageText       - The user message to evaluate
 * @param {Array}  [params.recentHistory]       - Optional recent message history (unused currently, reserved for future heuristics)
 *
 * @returns {{
 *   isLikelyAnswer: boolean,
 *   confidence: number,  // 0..1
 *   reason: string,
 *   recommendation: 'treat-as-answer' | 'ask-clarification' | 'ignore'
 * }}
 */
function checkContext({ assistantQuestionTs, assistantQuestionText, userMessageTs, userMessageText, recentHistory }) {
  // Validate inputs
  if (typeof userMessageText !== 'string') {
    return {
      isLikelyAnswer: false,
      confidence: 1.0,
      reason: 'userMessageText is not a string',
      recommendation: 'ignore',
    };
  }

  const trimmedMsg = userMessageText.trim();

  // ===== Heuristic 1: Timestamp check =====
  // If the user message was sent MORE than 2 seconds before the assistant asked,
  // it cannot be an answer to that question.
  if (
    typeof assistantQuestionTs === 'number' &&
    typeof userMessageTs === 'number' &&
    userMessageTs < assistantQuestionTs - 2000
  ) {
    return {
      isLikelyAnswer: false,
      confidence: 0.95,
      reason: `User message (${new Date(userMessageTs).toISOString()}) predates the question by ${Math.round((assistantQuestionTs - userMessageTs) / 1000)}s`,
      recommendation: 'ignore',
    };
  }

  // ===== Heuristic 2: Generic acknowledgment =====
  // Short, generic messages that don't address any question content.
  const isGenericAck = GENERIC_ACKS.some(pattern => pattern.test(trimmedMsg));
  if (isGenericAck) {
    // If there's a time gap (user sent this while assistant was processing),
    // it's almost certainly NOT an answer to the question.
    const hasTimingGap = (
      typeof assistantQuestionTs === 'number' &&
      typeof userMessageTs === 'number' &&
      userMessageTs < assistantQuestionTs + 500  // message arrived before question was sent or within 500ms
    );

    return {
      isLikelyAnswer: false,
      confidence: hasTimingGap ? 0.85 : 0.6,
      reason: `Message looks like a generic acknowledgment or aside, not a direct answer`,
      recommendation: 'ask-clarification',
    };
  }

  // ===== Heuristic 3: Multiple-choice match =====
  // If the question had A/B/C or 1/2/3 options, check if the user's message picks one.
  const options = extractMultipleChoiceOptions(assistantQuestionText || '');
  if (options.length >= 2) {
    const msgLower = trimmedMsg.toLowerCase();
    const matchedOption = options.find(opt => {
      // Whole word / start-of-message match
      const re = new RegExp(`(^|\\b)${escapeRegex(opt)}(\\b|$)`, 'i');
      return re.test(msgLower);
    });

    if (matchedOption) {
      return {
        isLikelyAnswer: true,
        confidence: 0.9,
        reason: `User picked "${matchedOption}", which matches an option in the multiple-choice question`,
        recommendation: 'treat-as-answer',
      };
    }
  }

  // ===== Heuristic 4: Domain overlap =====
  // If the user message shares 2+ meaningful words with the question, it's probably on-topic.
  const questionWords = extractContentWords(assistantQuestionText || '');
  const messageWords = extractContentWords(trimmedMsg);

  let overlap = 0;
  for (const word of messageWords) {
    if (questionWords.has(word)) overlap++;
  }

  if (overlap >= 2) {
    return {
      isLikelyAnswer: true,
      confidence: 0.65,
      reason: `Message shares ${overlap} content words with the question (${[...messageWords].filter(w => questionWords.has(w)).join(', ')})`,
      recommendation: 'treat-as-answer',
    };
  }

  if (overlap === 1) {
    return {
      isLikelyAnswer: false,
      confidence: 0.45,
      reason: 'Message shares only one content word with the question - not enough to be sure',
      recommendation: 'ask-clarification',
    };
  }

  // ===== Heuristic 5: Ambiguous fallback =====
  return {
    isLikelyAnswer: false,
    confidence: 0.4,
    reason: 'Message does not obviously match the question. Consider asking the user to clarify.',
    recommendation: 'ask-clarification',
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { checkContext, extractContentWords, extractMultipleChoiceOptions, GENERIC_ACKS };
