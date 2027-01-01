const slugify = require("slugify");

/**
 * Checks if an answer is valid, according to the required first letter.
 * Accents and such will be normalized.
 *
 * @param {string} letter The required first letter.
 * @param {string} answer The user's answer.
 *
 * @return true if the answer is valid.
 */
exports.is_answer_valid = function(letter, answer) {
  try {
    return slugify(answer, {lower: true})[0] === slugify(letter, {lower: true})[0];
  }
  catch (e) {
    throw new Error("is_answer_valid: string arguments expected");
  }
}

/**
 * From a given set of votes, checks if it is accepted by the majority.
 *
 * @param {object} votes The votes, as an object uuid => vote (boolean).
 * @return true if the answer is accepted by the majority.
 */
exports.is_answer_accepted = function(votes) {
  let bools_votes = Object.values(votes);
  return (bools_votes.filter(vote => vote).length / bools_votes.length) > .5;
}

/**
 * Lowercase, no accents, letters and digits only ("Saint-Étienne" → "saintetienne").
 * slugify keeps existing hyphens even with an empty replacement, hence the replace.
 */
function normalize_answer(answer) {
  return answer ? slugify(answer, {lower: true, strict: true}).replace(/-/g, "") : "";
}

function levenshtein(a, b) {
  let previous = Array.from({length: b.length + 1}, (_, j) => j);

  for (let i = 1; i <= a.length; i++) {
    let current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }

  return previous[b.length];
}

/**
 * Two answers are the same (duplicate) if they only differ by case, accents,
 * spaces or punctuation, or by a typo: one from 7 characters, two from 10
 * (length of the shorter normalized answer). Shorter answers must match
 * exactly ("Canard" ≠ "Canari").
 */
exports.compare_answers = function(answer1, answer2) {
  let a = normalize_answer(answer1);
  let b = normalize_answer(answer2);
  if (!a || !b) return false;

  let shortest = Math.min(a.length, b.length);
  let tolerance = shortest >= 10 ? 2 : shortest >= 7 ? 1 : 0;

  return levenshtein(a, b) <= tolerance;
}
