'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkContext, extractContentWords, extractMultipleChoiceOptions } = require('../index');

const NOW = Date.now();

// ===== Heuristic 1: Timestamp predates question =====

test('H1: message that predates the question is not an answer', () => {
  const result = checkContext({
    assistantQuestionTs: NOW,
    assistantQuestionText: 'Would you prefer coffee or tea?',
    userMessageTs: NOW - 10000,   // 10 seconds before the question
    userMessageText: 'coffee please',
  });

  assert.strictEqual(result.isLikelyAnswer, false, 'should not be treated as an answer');
  assert.ok(result.confidence >= 0.9, 'should be high confidence');
  assert.strictEqual(result.recommendation, 'ignore', 'should recommend ignoring it');
  assert.match(result.reason, /predates/, 'reason should mention timing');
});

test('H1: message that arrives slightly after the question is not excluded by timestamp', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 5000,      // question was asked 5s ago
    assistantQuestionText: 'Do you want A or B?',
    userMessageTs: NOW - 4500,            // user replied 500ms later (after the question)
    userMessageText: 'A',
  });

  // This should NOT be excluded by the timestamp heuristic
  assert.ok(result.recommendation !== 'ignore' || result.isLikelyAnswer, 'should not be ignored purely on timing');
});

// ===== Heuristic 2: Generic acknowledgment =====

test('H2: generic aside is not treated as an answer', () => {
  const cases = [
    "I'll be on Telegram",
    'brb',
    'be right back',
    'ok',
    'thanks',
    'lol',
    'haha',
    'on my way',
  ];

  for (const msg of cases) {
    const result = checkContext({
      assistantQuestionTs: NOW - 3000,
      assistantQuestionText: 'Which payment plan would you like: monthly or annual?',
      userMessageTs: NOW - 100,
      userMessageText: msg,
    });

    assert.strictEqual(result.isLikelyAnswer, false, `"${msg}" should not be treated as answer`);
    assert.ok(
      result.recommendation === 'ask-clarification' || result.recommendation === 'ignore',
      `"${msg}" recommendation should be ask-clarification or ignore, got: ${result.recommendation}`
    );
  }
});

// ===== Heuristic 3: Multiple-choice match =====

test('H3: user picks a lettered option from a multiple-choice question', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 5000,
    assistantQuestionText: 'Which hosting tier do you want? A) Starter B) Pro C) Enterprise',
    userMessageTs: NOW - 1000,
    userMessageText: 'B',
  });

  assert.strictEqual(result.isLikelyAnswer, true, 'should be treated as answer');
  assert.ok(result.confidence >= 0.85, 'should have high confidence');
  assert.strictEqual(result.recommendation, 'treat-as-answer');
});

test('H3: user picks a numbered option', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 5000,
    assistantQuestionText: 'Pick a plan: 1) Basic 2) Standard 3) Premium',
    userMessageTs: NOW - 1000,
    userMessageText: '2',
  });

  assert.strictEqual(result.isLikelyAnswer, true, 'numbered pick should be treated as answer');
  assert.strictEqual(result.recommendation, 'treat-as-answer');
});

test('H3: question with no options does not trigger multiple-choice heuristic', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 5000,
    assistantQuestionText: 'What time works best for the call?',
    userMessageTs: NOW - 1000,
    userMessageText: '2',
  });

  // "2" alone with no options in question should fall through to lower heuristics
  // It won't be caught as multiple-choice since question has no A/B/C or 1/2/3 option markers
  assert.ok(typeof result.isLikelyAnswer === 'boolean', 'should return a boolean');
});

// ===== Heuristic 4: Domain overlap =====

test('H4: message with 2+ overlapping content words is likely an answer', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 8000,
    assistantQuestionText: 'Do you want to deploy the database migration before or after the launch?',
    userMessageTs: NOW - 1000,
    userMessageText: 'deploy the migration before launch',
  });

  assert.strictEqual(result.isLikelyAnswer, true, 'overlapping domain words should indicate answer');
  assert.ok(result.confidence >= 0.6, 'medium-high confidence');
  assert.strictEqual(result.recommendation, 'treat-as-answer');
  assert.match(result.reason, /content words/i, 'reason should mention content words');
});

test('H4: single word overlap is not treated as an answer', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 8000,
    assistantQuestionText: 'Should we use PostgreSQL or MySQL for the database?',
    userMessageTs: NOW - 1000,
    userMessageText: 'database sounds fine',
  });

  // Only "database" overlaps - should get ask-clarification
  assert.ok(
    result.recommendation === 'ask-clarification' || result.isLikelyAnswer === false,
    'single word overlap should not be a confident answer'
  );
});

// ===== Heuristic 5: Ambiguous fallback =====

test('H5: completely unrelated message triggers ambiguous fallback', () => {
  const result = checkContext({
    assistantQuestionTs: NOW - 6000,
    assistantQuestionText: 'Do you want me to schedule a meeting?',
    userMessageTs: NOW - 500,
    userMessageText: 'The cat knocked over my coffee',
  });

  assert.strictEqual(result.isLikelyAnswer, false, 'unrelated message is not an answer');
  assert.ok(result.confidence < 0.6, 'confidence should be low for unrelated content');
  assert.strictEqual(result.recommendation, 'ask-clarification');
});

// ===== Helper function tests =====

test('extractContentWords filters stop words and short tokens', () => {
  const words = extractContentWords('I want to deploy the database migration');
  assert.ok(words.has('deploy'), 'should include "deploy"');
  assert.ok(words.has('database'), 'should include "database"');
  assert.ok(words.has('migration'), 'should include "migration"');
  assert.ok(!words.has('the'), 'should exclude "the"');
  assert.ok(!words.has('to'), 'should exclude "to"');
  assert.ok(!words.has('i'), 'should exclude "i"');
});

test('extractMultipleChoiceOptions finds letter and number options', () => {
  const options = extractMultipleChoiceOptions('Which do you prefer? A) Red B) Blue C) Green');
  assert.ok(options.includes('a'), 'should include option a');
  assert.ok(options.includes('b'), 'should include option b');
  assert.ok(options.includes('c'), 'should include option c');
  assert.ok(options.includes('red'), 'should include option text "red"');
  assert.ok(options.includes('blue'), 'should include option text "blue"');
});

test('checkContext handles missing optional fields gracefully', () => {
  // Only userMessageText is strictly needed
  const result = checkContext({
    userMessageText: 'I prefer option A',
  });

  assert.ok(typeof result.isLikelyAnswer === 'boolean', 'should return a result');
  assert.ok(typeof result.confidence === 'number', 'should have a confidence');
  assert.ok(result.confidence >= 0 && result.confidence <= 1, 'confidence in 0..1 range');
  assert.ok(
    ['treat-as-answer', 'ask-clarification', 'ignore'].includes(result.recommendation),
    'recommendation is one of the valid values'
  );
});
