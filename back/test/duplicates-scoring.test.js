// A duplicate only counts against answers that are valid and accepted by the
// vote: a refused or invalid copy must not cost a valid answer any points.
import assert from "assert";
import { Game } from "../src/game.js";

const server = { send_message() {}, increment_statistic() {} };

function score(votes) {
  const game = new Game("testslug", server);
  for (const uuid of Object.keys(votes)) {
    game.players[uuid] = { uuid, pseudonym: uuid, online: true, connection: {} };
  }
  game.configuration.categories = ["Ville"];
  game.current_round = 1;
  game.rounds = { 1: { letter: "P", answers: {}, votes: { Ville: votes } } };
  game.state = "ROUND_VOTES";
  game.end_game();
  return Object.fromEntries(game.final_scores.map(s => [s.uuid, s.score]));
}

const yes = { a: true, b: true, c: true };
const no = { a: false, b: false, c: false };
const { valid, duplicate } = new Game("x", server).configuration.scores;

// Both accepted: duplicate for both.
let s = score({
  a: { answer: "Paris", valid: true, votes: yes },
  b: { answer: "Paris", valid: true, votes: yes },
});
assert.strictEqual(s.a, duplicate);
assert.strictEqual(s.b, duplicate);

// Copy refused by the vote: the accepted answer stays unique.
s = score({
  a: { answer: "Paris", valid: true, votes: yes },
  b: { answer: "Paris", valid: true, votes: no },
});
assert.strictEqual(s.a, valid, "a refused copy must not make a duplicate");

// Copy invalid: same.
s = score({
  a: { answer: "Paris", valid: true, votes: yes },
  c: { answer: "Paris", valid: false, votes: yes },
});
assert.strictEqual(s.a, valid, "an invalid copy must not make a duplicate");

console.log("ok: duplicates only count valid and accepted answers");
