// Only the game master can end a vote without waiting for everyone.
import assert from "assert";
import { Game } from "../src/game.js";

const server = { send_message() {}, increment_statistic() {} };
const game = new Game("testslug", server);
game.ROUND_COUNTDOWN = 0;

for (const uuid of ["master", "alice", "frozen"]) {
  game.players[uuid] = { uuid, pseudonym: uuid, online: true, connection: {} };
}
game.master_player_uuid = "master";
game.configuration.turns = 2;
game.current_round = 1;
game.rounds = { 1: { letter: "F", answers: {}, votes: {} } };
game.state = "ROUND_VOTES";

game.receive_vote_ready("alice");
assert.strictEqual(game.state, "ROUND_VOTES", "must wait for everyone");

game.force_vote_end("alice");
assert.strictEqual(game.state, "ROUND_VOTES", "a non-master cannot force the vote end");

game.force_vote_end("master");
assert.strictEqual(game.state, "ROUND_ANSWERS_COUNTDOWN", "master forces the next round");

game.force_vote_end("master");
assert.strictEqual(game.state, "ROUND_ANSWERS_COUNTDOWN", "no-op outside of the vote");

// Last round: forcing ends the game.
setTimeout(() => {
  game.clear_round_timeout();
  game.state = "ROUND_VOTES";
  game.current_round = 2;
  game.force_vote_end("master");
  assert.strictEqual(game.state, "END", "forcing the last vote ends the game");
  console.log("ok: game master can force the vote end");
}, 20);
