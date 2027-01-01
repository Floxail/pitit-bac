// A client that never sends its final answers (frozen backgrounded phone)
// must not block the game in ROUND_ANSWERS_FINAL.
import assert from "assert";
import { Game } from "../src/game.js";

const server = { send_message() {}, increment_statistic() {} };
const game = new Game("testslug", server);
game.FINAL_ANSWERS_TIMEOUT = 0.05;

for (const uuid of ["alice", "frozen"]) {
  game.players[uuid] = { uuid, pseudonym: uuid, online: true, connection: {} };
}
game.configuration.categories = ["Pays"];
game.state = "ROUND_ANSWERS";
game.current_round = 1;
game.current_letter = "F";
game.current_round_answers_final_received = [];
game.rounds = { 1: { letter: "F", answers: {}, votes: {} } };

game.end_round();
assert.strictEqual(game.state, "ROUND_ANSWERS_FINAL");

game.receive_answers("alice", { Pays: "France" });
assert.strictEqual(game.state, "ROUND_ANSWERS_FINAL", "must still wait for the frozen client");

setTimeout(() => {
  assert.strictEqual(game.state, "ROUND_VOTES", "vote must start after FINAL_ANSWERS_TIMEOUT");
  assert.strictEqual(game.current_timeout, null, "timeout must be cleared");
  console.log("ok: final answers timeout unblocks the round");
}, 150);
