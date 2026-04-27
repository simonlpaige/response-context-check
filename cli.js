#!/usr/bin/env node
'use strict';

/**
 * CLI wrapper for response-context-check.
 *
 * Reads a JSON object from stdin, prints a JSON result to stdout.
 * Exit code 0 = message is likely an answer. Exit code 1 = not likely.
 *
 * Input JSON shape:
 * {
 *   "assistantQuestionTs": 1714000000000,
 *   "assistantQuestionText": "Would you prefer option A or option B?",
 *   "userMessageTs": 1714000005000,
 *   "userMessageText": "A please",
 *   "recentHistory": []   // optional
 * }
 *
 * Output JSON shape:
 * {
 *   "isLikelyAnswer": true,
 *   "confidence": 0.9,
 *   "reason": "...",
 *   "recommendation": "treat-as-answer"
 * }
 */

const { checkContext } = require('./index');

let raw = '';
process.stdin.setEncoding('utf-8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw.trim());
  } catch (e) {
    const err = { error: `Could not parse input JSON: ${e.message}`, input: raw.substring(0, 200) };
    process.stdout.write(JSON.stringify(err) + '\n');
    process.exit(2);
    return;
  }

  if (!input || typeof input !== 'object') {
    process.stdout.write(JSON.stringify({ error: 'Input must be a JSON object' }) + '\n');
    process.exit(2);
    return;
  }

  const result = checkContext(input);
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exit(result.isLikelyAnswer ? 0 : 1);
});

process.stdin.on('error', err => {
  process.stdout.write(JSON.stringify({ error: err.message }) + '\n');
  process.exit(2);
});
